// No console window on Windows in release builds (agent mode re-attaches one, see below).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    #[cfg(windows)]
    attach_console();
    if syshub_lib::job_entry() || syshub_lib::agent_entry() {
        return;
    }
    syshub_lib::main_entry();
}

/// Release builds have no console; when started from a terminal (e.g. `syshub --agent`), print there.
#[cfg(windows)]
fn attach_console() {
    if std::env::args().any(|a| a == "--agent") {
        extern "system" {
            fn AttachConsole(pid: u32) -> i32;
        }
        unsafe {
            AttachConsole(u32::MAX); // ATTACH_PARENT_PROCESS
        }
    }
}
