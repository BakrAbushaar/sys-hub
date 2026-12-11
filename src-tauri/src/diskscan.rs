//! "What's using space": sum folder sizes under a starting folder, for the disk treemap.
//! Read-only. Counts space actually used on disk (sparse / compressed files at their allocated
//! size, cloud-only placeholders as 0, hard links once), never follows symlinks / junctions,
//! stays on one drive on macOS/Linux, skips folders it may not read, runs on all cores,
//! reports progress and can be cancelled.
use rayon::prelude::*;
use std::collections::HashSet;
use std::sync::Mutex;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::Duration;

pub const KEEP_DEPTH: usize = 3; // levels kept for instant drill-down; deeper folders are rescanned
const KEEP_CHILDREN: usize = 40; // per folder; the rest fold into "Other"

pub struct Progress {
    pub files: AtomicU64,
    pub bytes: AtomicU64,
    pub skipped: AtomicU64,
    pub cancel: AtomicBool,
}

impl Progress {
    pub fn new() -> Self {
        Self { files: AtomicU64::new(0), bytes: AtomicU64::new(0), skipped: AtomicU64::new(0), cancel: AtomicBool::new(false) }
    }
}

#[derive(Debug, Clone)]
pub struct Node {
    pub name: String,
    pub path: PathBuf,
    pub size: u64,
    pub files: u64,
    pub is_dir: bool,
    pub children: Vec<Node>,
}

/// Space a file really takes on disk.
#[cfg(windows)]
fn on_disk(path: &Path, m: &std::fs::Metadata, _seen: &Mutex<HashSet<(u64, u64)>>) -> u64 {
    use std::os::windows::fs::MetadataExt;
    const OFFLINE: u32 = 0x1000;
    const RECALL_ON_OPEN: u32 = 0x0004_0000;
    const RECALL_ON_DATA_ACCESS: u32 = 0x0040_0000; // OneDrive "online-only"
    const SPARSE: u32 = 0x200;
    const COMPRESSED: u32 = 0x800;
    let a = m.file_attributes();
    if a & (OFFLINE | RECALL_ON_OPEN | RECALL_ON_DATA_ACCESS) != 0 {
        return 0; // lives in the cloud, not on this disk
    }
    if a & (SPARSE | COMPRESSED) != 0 {
        // e.g. a 512 GB virtual-disk image that only uses 20 GB
        use std::os::windows::ffi::OsStrExt;
        let wide: Vec<u16> = path.as_os_str().encode_wide().chain(std::iter::once(0)).collect();
        let mut high: u32 = 0;
        let low = unsafe { windows_sys::Win32::Storage::FileSystem::GetCompressedFileSizeW(wide.as_ptr(), &mut high) };
        if low != u32::MAX || unsafe { windows_sys::Win32::Foundation::GetLastError() } == 0 {
            return ((high as u64) << 32) | low as u64;
        }
    }
    m.len()
}

#[cfg(unix)]
fn on_disk(_path: &Path, m: &std::fs::Metadata, seen: &Mutex<HashSet<(u64, u64)>>) -> u64 {
    use std::os::unix::fs::MetadataExt;
    if m.nlink() > 1 && !seen.lock().unwrap().insert((m.dev(), m.ino())) {
        return 0; // another hard link to a file already counted
    }
    m.blocks() * 512 // allocated blocks: right for sparse files too
}

#[cfg(not(any(unix, windows)))]
fn on_disk(_path: &Path, m: &std::fs::Metadata, _seen: &Mutex<HashSet<(u64, u64)>>) -> u64 {
    m.len()
}

#[cfg(unix)]
fn device(m: &std::fs::Metadata) -> Option<u64> {
    use std::os::unix::fs::MetadataExt;
    Some(m.dev())
}
#[cfg(not(unix))]
fn device(_: &std::fs::Metadata) -> Option<u64> {
    None
}

/// Walk one folder (subfolders in parallel). `depth` = how many more levels to keep as named children.
fn walk(path: &Path, depth: usize, root_dev: Option<u64>, p: &Progress, seen: &Mutex<HashSet<(u64, u64)>>) -> Node {
    let name = path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| path.display().to_string());
    let mut node = Node { name, path: path.to_path_buf(), size: 0, files: 0, is_dir: true, children: vec![] };
    let Ok(rd) = std::fs::read_dir(path) else {
        p.skipped.fetch_add(1, Ordering::Relaxed);
        return node;
    };
    let mut loose_files = Node { name: "Files here".into(), path: path.to_path_buf(), size: 0, files: 0, is_dir: false, children: vec![] };
    let mut subdirs = vec![];
    for entry in rd.flatten() {
        if p.cancel.load(Ordering::Relaxed) {
            break;
        }
        let Ok(ft) = entry.file_type() else { continue }; // does not follow links
        if ft.is_symlink() {
            continue; // includes Windows junctions: they point at folders counted elsewhere
        }
        if ft.is_dir() {
            if let (Some(root), Ok(m)) = (root_dev, entry.metadata()) {
                if device(&m) != Some(root) {
                    continue; // another drive / /proc / network mount
                }
            }
            subdirs.push(entry.path());
        } else if let Ok(m) = entry.metadata() {
            let len = on_disk(&entry.path(), &m, seen);
            loose_files.size += len;
            loose_files.files += 1;
            p.files.fetch_add(1, Ordering::Relaxed);
            p.bytes.fetch_add(len, Ordering::Relaxed);
        }
    }
    let children: Vec<Node> = subdirs.par_iter().map(|d| walk(d, depth.saturating_sub(1), root_dev, p, seen)).collect();
    node.size = loose_files.size + children.iter().map(|c| c.size).sum::<u64>();
    node.files = loose_files.files + children.iter().map(|c| c.files).sum::<u64>();
    if depth > 0 {
        node.children = children;
        if loose_files.size > 0 {
            node.children.push(loose_files);
        }
    }
    trim(&mut node);
    node
}

/// Biggest first; keep the top folders, fold the long tail into "Other".
fn trim(node: &mut Node) {
    node.children.sort_by(|a, b| b.size.cmp(&a.size));
    if node.children.len() > KEEP_CHILDREN {
        let rest: Vec<Node> = node.children.split_off(KEEP_CHILDREN - 1);
        node.children.push(Node {
            name: format!("Other ({} more)", rest.len()),
            path: node.path.clone(),
            size: rest.iter().map(|n| n.size).sum(),
            files: rest.iter().map(|n| n.files).sum(),
            is_dir: false,
            children: vec![],
        });
    }
}

/// Scan `root` on all cores. Calls `tick` about every 400 ms while running.
pub fn scan(root: &Path, p: &Progress, tick: impl Fn(&Progress) + Sync) -> Result<Node, String> {
    let meta = std::fs::metadata(root).map_err(|e| format!("Can't open {}: {e}", root.display()))?;
    if !meta.is_dir() {
        return Err("Pick a folder or drive.".into());
    }
    let root_dev = device(&meta);
    let seen = Mutex::new(HashSet::new());
    let done = AtomicBool::new(false);
    let mut node = std::thread::scope(|s| {
        s.spawn(|| {
            while !done.load(Ordering::Relaxed) {
                std::thread::sleep(Duration::from_millis(400));
                tick(p);
            }
        });
        let n = walk(root, KEEP_DEPTH, root_dev, p, &seen);
        done.store(true, Ordering::Relaxed);
        n
    });
    if p.cancel.load(Ordering::Relaxed) {
        return Err("Scan cancelled.".into());
    }
    node.name = root.display().to_string();
    Ok(node)
}

pub fn to_json(n: &Node) -> Value {
    json!({
        "name": n.name,
        "path": n.path.display().to_string(),
        "size": n.size,
        "files": n.files,
        "isDir": n.is_dir,
        "children": n.children.iter().map(to_json).collect::<Vec<_>>(),
    })
}

/// Where the user can start: each drive / volume, plus the home folder.
pub fn starting_points() -> Vec<Value> {
    let mut out = vec![];
    let disks = sysinfo::Disks::new_with_refreshed_list();
    for d in disks.list() {
        let mount = d.mount_point().to_string_lossy().to_string();
        if d.total_space() < 1_000_000_000 || mount.starts_with("/System/Volumes/") && mount != "/System/Volumes/Data" || mount.starts_with("/boot") || mount.starts_with("/snap") {
            continue;
        }
        let label = if mount == "/System/Volumes/Data" { "Macintosh HD".to_string() } else { mount.trim_end_matches('\\').to_string() };
        out.push(json!({ "label": label, "path": mount, "kind": "drive", "used": d.total_space().saturating_sub(d.available_space()), "total": d.total_space() }));
    }
    let home = std::env::var("USERPROFILE").or_else(|_| std::env::var("HOME")).unwrap_or_default();
    if !home.is_empty() {
        out.push(json!({ "label": "My files", "path": home, "kind": "home" }));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sizes_add_up_and_tail_folds() {
        let root = std::env::temp_dir().join(format!("syshub-scan-{}", crate::util::random_hex(6)));
        std::fs::create_dir_all(root.join("big/inner")).unwrap();
        std::fs::create_dir_all(root.join("small")).unwrap();
        std::fs::write(root.join("big/inner/a.bin"), vec![0u8; 5000]).unwrap();
        std::fs::write(root.join("big/b.bin"), vec![0u8; 3000]).unwrap();
        std::fs::write(root.join("small/c.bin"), vec![0u8; 100]).unwrap();
        std::fs::write(root.join("loose.txt"), vec![0u8; 50]).unwrap();
        for i in 0..45 {
            std::fs::create_dir_all(root.join(format!("many/d{i:02}"))).unwrap();
            std::fs::write(root.join(format!("many/d{i:02}/f")), vec![0u8; 10 + i]).unwrap();
        }
        let p = Progress::new();
        let n = scan(&root, &p, |_| {}).unwrap();
        let seen = Mutex::new(HashSet::new());
        let size = |rel: &str| { let f = root.join(rel); on_disk(&f, &std::fs::metadata(&f).unwrap(), &seen) };
        let many_total: u64 = (0..45).map(|i| size(&format!("many/d{i:02}/f"))).sum();
        assert_eq!(n.size, size("big/inner/a.bin") + size("big/b.bin") + size("small/c.bin") + size("loose.txt") + many_total);
        // Allocation units vary by filesystem. Many tiny files can outweigh "big".
        assert!(n.children.windows(2).all(|pair| pair[0].size >= pair[1].size));
        let big = n.children.iter().find(|c| c.name == "big").unwrap();
        assert_eq!(big.size, size("big/inner/a.bin") + size("big/b.bin"));
        assert!(big.children.iter().any(|c| c.name == "inner" && c.size == size("big/inner/a.bin")));
        assert!(n.children.iter().any(|c| c.name == "Files here" && c.files == 1));
        let many = n.children.iter().find(|c| c.name == "many").unwrap();
        assert_eq!(many.children.len(), KEEP_CHILDREN); // 39 + "Other (6 more)"
        assert!(many.children.last().unwrap().name.starts_with("Other (6 more)"));
        assert_eq!(many.children.iter().map(|c| c.size).sum::<u64>(), many_total);
        std::fs::remove_dir_all(root).ok();
    }

    #[test]
    fn cancel_and_bad_paths() {
        let p = Progress::new();
        p.cancel.store(true, Ordering::Relaxed);
        assert!(scan(&std::env::temp_dir(), &p, |_| {}).unwrap_err().contains("cancelled"));
        assert!(scan(Path::new("Z:/definitely/not/here/123"), &Progress::new(), |_| {}).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn never_follows_symlinks() {
        let root = std::env::temp_dir().join(format!("syshub-link-{}", crate::util::random_hex(6)));
        std::fs::create_dir_all(root.join("real")).unwrap();
        std::fs::write(root.join("real/f"), vec![0u8; 1000]).unwrap();
        std::os::unix::fs::symlink(root.join("real"), root.join("link")).unwrap();
        let n = scan(&root, &Progress::new(), |_| {}).unwrap();
        let f = root.join("real/f");
        assert_eq!(n.size, on_disk(&f, &std::fs::metadata(&f).unwrap(), &Mutex::new(HashSet::new())));
        assert_eq!(n.children.len(), 1); // only "real"; the link is not followed
        std::fs::remove_dir_all(root).ok();
    }
}
