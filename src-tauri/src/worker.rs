//! Admin-only jobs run in a separate elevated copy of SysHub (`syshub --job ...`), launched with UAC:
//!   surface scan  — reads every part of a disk (read-only) and times it, like HD Tune / Victoria.
//!   USB writer    — makes a bootable USB from an ISO, like Rufus.
//! The elevated process can't talk back over a pipe, so it writes its progress as JSON to a file
//! the app polls (`status`), and stops when the app creates `<file>.cancel`.
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

pub const BLOCKS: usize = 1000; // cells in the surface map
const CHUNK: usize = 1 << 20; // 1 MiB per read/write
const ALIGN: usize = 4096; // unbuffered disk IO needs sector-aligned buffers, offsets and lengths

/// Surface-map cell for one timed read: ms per MiB. Thresholds follow HD Tune/Victoria's spirit.
/// '0' fast · '1' ok · '2' slow · '3' very slow (weak spot) · 'x' read error. '.' = not scanned yet.
pub fn grade_ms(ms: f64) -> u8 {
    match ms {
        m if m < 25.0 => b'0',
        m if m < 80.0 => b'1',
        m if m < 250.0 => b'2',
        _ => b'3',
    }
}
fn worse(a: u8, b: u8) -> u8 {
    let rank = |c: u8| match c { b'.' => 0, b'x' => 9, c => c - b'0' + 1 };
    if rank(b) > rank(a) { b } else { a }
}

/// Hybrid ISOs (almost every Linux ISO) carry an MBR boot signature and are copied byte-for-byte.
/// Windows ISOs don't, and need their files copied onto a FAT32 + NTFS stick instead.
pub fn is_hybrid(first_sector: &[u8]) -> bool {
    first_sector.len() >= 512 && first_sector[510] == 0x55 && first_sector[511] == 0xAA
}

fn arg(args: &[String], name: &str) -> Option<String> {
    args.iter().position(|a| a == name).and_then(|i| args.get(i + 1)).cloned()
}

struct Report {
    path: PathBuf,
    v: Value,
    last: Instant,
}
impl Report {
    fn new(path: PathBuf, kind: &str) -> Self {
        let mut r = Report { path, v: json!({ "kind": kind, "state": "running", "done": 0, "total": 0 }), last: Instant::now() };
        r.flush();
        r
    }
    fn flush(&mut self) {
        let _ = crate::util::write_atomic(&self.path, self.v.to_string().as_bytes());
        self.last = Instant::now();
    }
    /// Write at most ~3 times a second.
    fn tick(&mut self) {
        if self.last.elapsed() > Duration::from_millis(300) {
            self.flush();
        }
    }
    fn cancelled(&self) -> bool {
        self.path.with_extension("cancel").exists()
    }
}

/// Entry point for `syshub --job <scan|usb> ...`. Returns false when not asked for.
pub fn entry() -> bool {
    let args: Vec<String> = std::env::args().collect();
    let Some(kind) = arg(&args, "--job") else { return false };
    let Some(out) = arg(&args, "--out").map(PathBuf::from) else { return true };
    let mut rep = Report::new(out, &kind);
    let result = match kind.as_str() {
        "scan" => surface_scan(&args, &mut rep),
        "usb" => write_usb(&args, &mut rep),
        _ => Err("Unknown job".into()),
    };
    rep.v["state"] = json!(match &result {
        Ok(()) if rep.cancelled() => "cancelled",
        Ok(()) => "done",
        Err(_) => "error",
    });
    if let Err(e) = result {
        rep.v["error"] = json!(e);
    }
    rep.flush();
    true
}

// ---- aligned buffer for unbuffered IO -----------------------------------------------------

struct Aligned {
    raw: Vec<u8>,
    off: usize,
}
impl Aligned {
    fn new(len: usize) -> Self {
        let raw = vec![0u8; len + ALIGN];
        let off = raw.as_ptr().align_offset(ALIGN);
        Aligned { raw, off }
    }
    fn buf(&mut self, len: usize) -> &mut [u8] {
        &mut self.raw[self.off..self.off + len]
    }
}

#[cfg(windows)]
fn open_disk(number: u32, write: bool) -> Result<std::fs::File, String> {
    use std::os::windows::fs::OpenOptionsExt;
    const FILE_FLAG_NO_BUFFERING: u32 = 0x2000_0000; // real disk reads, not the cache
    const FILE_FLAG_WRITE_THROUGH: u32 = 0x8000_0000;
    std::fs::OpenOptions::new()
        .read(true)
        .write(write)
        .share_mode(3) // FILE_SHARE_READ | FILE_SHARE_WRITE
        .custom_flags(FILE_FLAG_NO_BUFFERING | if write { FILE_FLAG_WRITE_THROUGH } else { 0 })
        .open(format!(r"\\.\PhysicalDrive{number}"))
        .map_err(|e| format!("Couldn’t open disk {number}: {e}"))
}

fn parse_disk(args: &[String]) -> Result<u32, String> {
    let n = arg(args, "--disk").ok_or("No disk given")?;
    crate::disks::check_disk_number(&n)
}

// ---- surface scan (read-only) -------------------------------------------------------------

/// `--job scan --disk N --size BYTES --mode quick|full --out FILE`
/// quick: one 1 MiB sample per cell (a minute or two). full: every byte (hours on big HDDs).
fn surface_scan(args: &[String], rep: &mut Report) -> Result<(), String> {
    let disk = parse_disk(args)?;
    let size: u64 = arg(args, "--size").and_then(|s| s.parse().ok()).filter(|&s| s >= ALIGN as u64).ok_or("Bad disk size")?;
    let full = arg(args, "--mode").as_deref() == Some("full");
    let mut map = vec![b'.'; BLOCKS];
    let block_len = size / BLOCKS as u64;
    let aligned_size = size / ALIGN as u64 * ALIGN as u64;
    let total = if full { aligned_size } else { aligned_size.min(BLOCKS as u64 * CHUNK as u64) };
    rep.v["disk"] = json!(disk);
    rep.v["mode"] = json!(if full { "full" } else { "quick" });
    rep.v["total"] = json!(total);
    rep.v["blockBytes"] = json!(block_len);
    scan_blocks(disk, size, full, &mut map, rep)
}

#[cfg(not(windows))]
fn scan_blocks(_: u32, _: u64, _: bool, _: &mut [u8], _: &mut Report) -> Result<(), String> {
    Err("The surface scan is Windows-only for now.".into())
}

#[cfg(windows)]
fn scan_blocks(disk: u32, size: u64, full: bool, map: &mut [u8], rep: &mut Report) -> Result<(), String> {
    use std::os::windows::fs::FileExt;
    let file = open_disk(disk, false)?;
    let mut buf = Aligned::new(CHUNK);
    let align_down = |x: u64| x / ALIGN as u64 * ALIGN as u64;
    let (mut done, mut errors, mut bad): (u64, u64, Vec<Value>) = (0, 0, vec![]);
    let started = Instant::now();
    for i in 0..BLOCKS {
        let start = align_down(size * i as u64 / BLOCKS as u64);
        let end = align_down(size * (i as u64 + 1) / BLOCKS as u64);
        let mut pos = start;
        let mut cell = b'0';
        loop {
            let len = (end - pos).min(CHUNK as u64) as usize;
            if len == 0 {
                break;
            }
            let t = Instant::now();
            match file.seek_read(buf.buf(len), pos) {
                Ok(n) if n == len => cell = worse(cell, grade_ms(t.elapsed().as_secs_f64() * 1000.0 * CHUNK as f64 / len as f64)),
                _ => {
                    cell = b'x';
                    errors += 1;
                    if bad.len() < 200 {
                        bad.push(json!({ "block": i, "offset": pos }));
                    }
                }
            }
            done += len as u64;
            pos += len as u64;
            if !full || rep.cancelled() {
                break; // quick mode: one sample per cell
            }
            rep.tick();
        }
        map[i] = cell;
        rep.v["done"] = json!(done);
        rep.v["errors"] = json!(errors);
        rep.v["bad"] = json!(bad);
        rep.v["map"] = json!(String::from_utf8_lossy(map));
        rep.v["mbps"] = json!(done as f64 / 1e6 / started.elapsed().as_secs_f64().max(0.001));
        if rep.cancelled() {
            return Ok(());
        }
        rep.tick();
    }
    Ok(())
}

// ---- bootable USB writer ------------------------------------------------------------------

/// `--job usb --disk N --iso PATH --out FILE`. Erases disk N (re-checked here: USB/SD only, not
/// the Windows disk, big enough), then either copies the ISO byte-for-byte (Linux) or lays out
/// a FAT32 BOOT + NTFS INSTALL stick (Windows; Microsoft's layout for install.wim over 4 GB).
fn write_usb(args: &[String], rep: &mut Report) -> Result<(), String> {
    let disk = parse_disk(args)?;
    let iso = PathBuf::from(arg(args, "--iso").ok_or("No ISO given")?);
    let iso_len = check_iso(&iso)?;
    rep.v["phase"] = json!("Checking the USB drive");
    rep.flush();
    ps(&format!(
        "$d = Get-Disk -Number {disk}; if (-not $d) {{ throw 'The USB drive was unplugged.' }}; \
         if ($d.IsBoot -or $d.IsSystem) {{ throw 'That is the Windows disk. Nothing was changed.' }}; \
         if (\"$($d.BusType)\" -notin 'USB','SD','MMC') {{ throw 'Only USB and SD drives can be written. Nothing was changed.' }}; \
         if ($d.Size -lt {iso_len}) {{ throw 'This USB drive is too small for that ISO.' }}"
    ))?;
    let mut first = [0u8; 512];
    {
        use std::io::Read;
        std::fs::File::open(&iso).and_then(|mut f| f.read_exact(&mut first)).map_err(|e| e.to_string())?;
    }
    if is_hybrid(&first) {
        rep.v["mode"] = json!("image");
        write_image(disk, &iso, iso_len, rep)
    } else {
        rep.v["mode"] = json!("windows");
        write_windows(disk, &iso, rep)
    }
}

fn check_iso(iso: &Path) -> Result<u64, String> {
    let ok_ext = iso.extension().is_some_and(|e| e.eq_ignore_ascii_case("iso"));
    let meta = std::fs::metadata(iso).map_err(|_| "ISO file not found.".to_string())?;
    if !ok_ext || !meta.is_file() || meta.len() < 1_000_000 {
        return Err("That isn’t an ISO file.".into());
    }
    Ok(meta.len())
}

/// PowerShell, synchronously (the job runs before any async runtime exists).
fn ps(script: &str) -> Result<String, String> {
    let mut c = std::process::Command::new("powershell");
    c.args(["-NoProfile", "-NonInteractive", "-Command", &format!("$ErrorActionPreference = 'Stop'; {script}")]);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let out = c.output().map_err(|e| e.to_string())?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
    } else {
        let err = String::from_utf8_lossy(&out.stderr);
        Err(err.lines().find(|l| !l.trim().is_empty()).unwrap_or("PowerShell failed").trim().to_string())
    }
}

/// Wipe the partition table. A blank (RAW) stick has none, and Clear-Disk refuses those.
fn clear(disk: u32) -> String {
    format!("if (\"$((Get-Disk -Number {disk}).PartitionStyle)\" -ne 'RAW') {{ Clear-Disk -Number {disk} -RemoveData -RemoveOEM -Confirm:$false }}")
}

fn ps_quote(p: &Path) -> String {
    format!("'{}'", p.display().to_string().replace('\'', "''"))
}

#[cfg(not(windows))]
fn write_image(_: u32, _: &Path, _: u64, _: &mut Report) -> Result<(), String> {
    Err("The USB writer is Windows-only for now.".into())
}

#[cfg(windows)]
fn write_image(disk: u32, iso: &Path, len: u64, rep: &mut Report) -> Result<(), String> {
    use std::io::Read;
    use std::os::windows::fs::FileExt;
    rep.v["phase"] = json!("Erasing the USB drive");
    rep.flush();
    ps(&format!("{}; Update-HostStorageCache", clear(disk)))?;
    rep.v["phase"] = json!("Writing");
    rep.v["total"] = json!(len);
    let dev = open_disk(disk, true)?;
    let mut src = std::fs::File::open(iso).map_err(|e| e.to_string())?;
    let mut buf = Aligned::new(CHUNK);
    let mut head: Option<Vec<u8>> = None;
    let mut pos = 0u64;
    while pos < len {
        let n = (len - pos).min(CHUNK as u64) as usize;
        let b = buf.buf(CHUNK);
        src.read_exact(&mut b[..n]).map_err(|e| format!("Reading the ISO failed: {e}"))?;
        let padded = n.div_ceil(ALIGN) * ALIGN; // the last piece is padded with zeros to a whole sector
        b[n..padded].fill(0);
        if pos == 0 {
            // The partition table goes last, so Windows doesn't mount the half-written stick and block us.
            head = Some(b[..padded].to_vec());
        } else {
            complete_write(dev.seek_write(&b[..padded], pos), padded)?;
        }
        pos += n as u64;
        rep.v["done"] = json!(pos);
        if rep.cancelled() {
            return Ok(());
        }
        rep.tick();
    }
    let head = head.unwrap_or_default();
    let mut first = Aligned::new(head.len());
    first.buf(head.len()).copy_from_slice(&head);
    complete_write(dev.seek_write(first.buf(head.len()), 0), head.len())?;
    dev.sync_all().map_err(|e| e.to_string())?;
    drop(dev);
    rep.v["phase"] = json!("Finishing");
    rep.flush();
    let _ = ps("Update-HostStorageCache");
    Ok(())
}

#[cfg(not(windows))]
fn write_windows(_: u32, _: &Path, _: &mut Report) -> Result<(), String> {
    Err("The USB writer is Windows-only for now.".into())
}

#[cfg(any(windows, test))]
fn complete_write(result: std::io::Result<usize>, expected: usize) -> Result<(), String> {
    let written = result.map_err(|e| format!("Writing to the USB drive failed: {e}"))?;
    if written != expected {
        return Err(format!("Incomplete USB write: wrote {written} of {expected} bytes."));
    }
    Ok(())
}

#[cfg(windows)]
fn write_windows(disk: u32, iso: &Path, rep: &mut Report) -> Result<(), String> {
    rep.v["phase"] = json!("Opening the ISO");
    rep.flush();
    let q = ps_quote(iso);
    let letter = ps(&format!("$i = Mount-DiskImage -ImagePath {q} -PassThru; ($i | Get-Volume).DriveLetter"))?;
    let result = (|| {
        let src = PathBuf::from(format!("{}:\\", letter.trim()));
        let sources = src.join("sources");
        if !sources.join("boot.wim").exists() || !(sources.join("install.wim").exists() || sources.join("install.esd").exists() || sources.join("install.swm").exists()) {
            return Err("This ISO isn’t a Windows installer and can’t be booted from USB. Try a different ISO.".to_string());
        }
        rep.v["phase"] = json!("Erasing and formatting the USB drive");
        rep.flush();
        let letters = ps(&format!(
            "{}; \
             Initialize-Disk -Number {disk} -PartitionStyle GPT; \
             $b = New-Partition -DiskNumber {disk} -Size 2GB -AssignDriveLetter | Format-Volume -FileSystem FAT32 -NewFileSystemLabel 'BOOT' -Confirm:$false; \
             $n = New-Partition -DiskNumber {disk} -UseMaximumSize -AssignDriveLetter | Format-Volume -FileSystem NTFS -NewFileSystemLabel 'INSTALL' -Confirm:$false; \
             \"$($b.DriveLetter)$($n.DriveLetter)\"",
            clear(disk)
        ))?;
        let l: Vec<char> = letters.trim().chars().collect();
        if l.len() != 2 {
            return Err("Formatting the USB drive failed.".into());
        }
        let (boot, install) = (PathBuf::from(format!("{}:\\", l[0])), PathBuf::from(format!("{}:\\", l[1])));
        // BOOT (FAT32, what UEFI starts from): everything except sources\, plus sources\boot.wim.
        // INSTALL (NTFS, no 4 GB file limit): everything. Windows Setup finds install.wim there.
        let mut files = vec![];
        list_files(&src, &mut files);
        let boot_files: Vec<&PathBuf> = files.iter().filter(|f| !f.starts_with(&sources) || *f == &sources.join("boot.wim")).collect();
        let size = |fs: &[&PathBuf]| fs.iter().map(|f| f.metadata().map(|m| m.len()).unwrap_or(0)).sum::<u64>();
        let all: Vec<&PathBuf> = files.iter().collect();
        rep.v["total"] = json!(size(&boot_files) + size(&all));
        rep.v["phase"] = json!("Copying Windows files");
        let mut done = 0u64;
        for (dest, list) in [(&boot, &boot_files), (&install, &all)] {
            for f in list.iter() {
                let to = dest.join(f.strip_prefix(&src).unwrap());
                if let Some(dir) = to.parent() {
                    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
                }
                done += copy_file(f, &to, done, rep)?;
                if rep.cancelled() {
                    return Ok(());
                }
            }
        }
        Ok(())
    })();
    let _ = ps(&format!("Dismount-DiskImage -ImagePath {q} | Out-Null"));
    result
}

#[cfg(windows)]
fn list_files(dir: &Path, out: &mut Vec<PathBuf>) {
    for e in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let p = e.path();
        if p.is_dir() { list_files(&p, out) } else { out.push(p) }
    }
}

#[cfg(windows)]
fn copy_file(from: &Path, to: &Path, before: u64, rep: &mut Report) -> Result<u64, String> {
    use std::io::{Read, Write};
    let mut src = std::fs::File::open(from).map_err(|e| e.to_string())?;
    let mut dst = std::fs::File::create(to).map_err(|e| format!("Copying {} failed: {e}", from.display()))?;
    let mut buf = vec![0u8; 4 * CHUNK];
    let mut n_total = 0u64;
    loop {
        let n = src.read(&mut buf).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        dst.write_all(&buf[..n]).map_err(|e| format!("Writing to the USB drive failed: {e}"))?;
        n_total += n as u64;
        rep.v["done"] = json!(before + n_total);
        if rep.cancelled() {
            break;
        }
        rep.tick();
    }
    dst.sync_all().map_err(|e| e.to_string())?;
    Ok(n_total)
}

// ---- the app side: launch elevated, poll, cancel -------------------------------------------

/// Start a job elevated (UAC). Returns the progress file to poll.
pub async fn launch(job_args: &[String]) -> Result<PathBuf, String> {
    if !cfg!(windows) {
        return Err("This needs Windows for now.".into());
    }
    let out = std::env::temp_dir().join(format!("syshub-job-{}.json", crate::util::random_hex(12)));
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let mut all = job_args.to_vec();
    all.extend(["--out".to_string(), out.display().to_string()]);
    // Each argument double-quoted for the child's command line, then single-quoted for PowerShell.
    let list = all.iter().map(|a| format!("'\"{}\"'", a.replace('\'', "''").replace('"', ""))).collect::<Vec<_>>().join(",");
    let script = format!("Start-Process -FilePath {} -Verb RunAs -WindowStyle Hidden -ArgumentList {list}", ps_quote(&exe));
    crate::util::powershell(&script, Duration::from_secs(120)).await.map_err(|e| {
        if e.to_lowercase().contains("cancel") { "Cancelled: admin permission was not given.".to_string() } else { e }
    })?;
    Ok(out)
}

pub fn status(out: &Path) -> Value {
    std::fs::read_to_string(out)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_else(|| json!({ "state": "starting" }))
}

pub fn cancel(out: &Path) {
    let _ = std::fs::write(out.with_extension("cancel"), b"1");
}

pub fn cleanup(out: &Path) {
    let _ = std::fs::remove_file(out);
    let _ = std::fs::remove_file(out.with_extension("cancel"));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn short_usb_writes_are_errors() {
        assert!(complete_write(Ok(0), ALIGN).is_err());
        assert!(complete_write(Ok(512), ALIGN).is_err());
        assert!(complete_write(Ok(ALIGN), ALIGN).is_ok());
    }

    #[test]
    fn grading_and_worst_cell() {
        assert_eq!(grade_ms(3.0), b'0');
        assert_eq!(grade_ms(50.0), b'1');
        assert_eq!(grade_ms(100.0), b'2');
        assert_eq!(grade_ms(900.0), b'3');
        assert_eq!(worse(b'0', b'2'), b'2');
        assert_eq!(worse(b'x', b'3'), b'x');
        assert_eq!(worse(b'.', b'0'), b'0');
    }

    #[test]
    fn hybrid_detection() {
        let mut s = [0u8; 512];
        assert!(!is_hybrid(&s));
        s[510] = 0x55;
        s[511] = 0xAA;
        assert!(is_hybrid(&s));
        assert!(!is_hybrid(&s[..100]));
    }

    #[test]
    fn iso_checks() {
        assert!(check_iso(Path::new("C:/definitely/missing.iso")).is_err());
        let dir = std::env::temp_dir().join(format!("syshub-test-{}", crate::util::random_hex(4)));
        std::fs::create_dir_all(&dir).unwrap();
        let small = dir.join("tiny.iso");
        std::fs::write(&small, b"x").unwrap();
        assert!(check_iso(&small).unwrap_err().contains("isn’t an ISO"));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn report_roundtrip_and_cancel() {
        let out = std::env::temp_dir().join(format!("syshub-job-test-{}.json", crate::util::random_hex(4)));
        let mut r = Report::new(out.clone(), "scan");
        assert_eq!(status(&out)["state"], "running");
        assert!(!r.cancelled());
        cancel(&out);
        assert!(r.cancelled());
        r.v["state"] = json!("done");
        r.flush();
        assert_eq!(status(&out)["state"], "done");
        cleanup(&out);
        assert_eq!(status(&out)["state"], "starting");
    }

    /// Real read-only quick scan of disk 0 — needs admin, so opt-in: SYSHUB_SCAN_TEST=1.
    #[cfg(windows)]
    #[test]
    fn quick_scan_disk0_when_admin() {
        if std::env::var("SYSHUB_SCAN_TEST").is_err() {
            return;
        }
        let out = std::env::temp_dir().join("syshub-scan-test.json");
        let mut r = Report::new(out.clone(), "scan");
        let mut map = vec![b'.'; BLOCKS];
        scan_blocks(0, 64 * 1024 * 1024 * 1024, false, &mut map, &mut r).unwrap();
        assert!(!map.contains(&b'.'));
        cleanup(&out);
    }
}
