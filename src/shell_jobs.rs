//! What a shell started and hasn't ended: jobs in the background and stopped
//! ones (`sleep 100 &`, an editor under Ctrl+Z). The core tells only what has
//! the foreground, so a close would end these without a word. Read off the UI
//! thread; only for shells of this computer.

/// A child of a shell.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Job {
    /// Its command line, as far as the system tells it.
    pub argv: Vec<String>,
    /// Not in the terminal's foreground. Always true where that can't be told.
    pub behind: bool,
}

/// The children of `pid` that still run or are stopped; None where that can't be
/// read, so nobody takes it for "none".
#[cfg(target_os = "linux")]
pub fn read(pid: u64) -> Option<Vec<Job>> {
    // The whole table: kernels can be built without `/proc/<pid>/task/*/children`.
    let shell = stat(pid)?;
    let mut jobs = Vec::new();
    for entry in std::fs::read_dir("/proc").ok()?.flatten() {
        let Some(child) = entry.file_name().to_str().and_then(|name| name.parse::<u64>().ok()) else { continue };
        // One that went meanwhile is no job.
        let Some(at) = stat(child).filter(|at| at.parent == pid && !matches!(at.state, 'Z' | 'X')) else { continue };
        let line = std::fs::read(format!("/proc/{child}/cmdline")).unwrap_or_default();
        let mut argv: Vec<String> = line.split(|b| *b == 0).map(|word| String::from_utf8_lossy(word).into_owned()).collect();
        while argv.last().is_some_and(String::is_empty) { argv.pop(); }
        if argv.is_empty() { argv.push(at.name); }
        jobs.push((child, Job { argv, behind: at.group != shell.front }));
    }
    jobs.sort_by_key(|(child, _)| *child);
    Some(jobs.into_iter().map(|(_, job)| job).collect())
}

#[cfg(target_os = "linux")]
struct Stat {
    name: String,
    state: char,
    parent: u64,
    group: i64,
    /// The process group in the foreground of its terminal.
    front: i64,
}

#[cfg(target_os = "linux")]
fn stat(pid: u64) -> Option<Stat> {
    let line = std::fs::read(format!("/proc/{pid}/stat")).ok()?;
    let line = String::from_utf8_lossy(&line);
    // The name is in brackets and may hold any character, brackets too.
    let (name, rest) = line.split_once('(')?.1.rsplit_once(')')?;
    let mut rest = rest.split_whitespace();
    let (state, parent, group) = (rest.next()?.chars().next()?, rest.next()?.parse().ok()?, rest.next()?.parse().ok()?);
    // After the session and the terminal's number.
    let front = rest.nth(2)?.parse().ok()?;
    Some(Stat { name: name.to_owned(), state, parent, group, front })
}

#[cfg(target_os = "macos")]
pub fn read(pid: u64) -> Option<Vec<Job>> {
    let pid = i32::try_from(pid).ok().filter(|pid| *pid > 0)?;
    let shell = info(pid)?;
    let mut room = 64;
    let children = loop {
        let mut pids = vec![0 as libc::pid_t; room];
        // The kernel fills whole pids and says how many.
        let count = unsafe { libc::proc_listchildpids(pid, pids.as_mut_ptr().cast(), (room * std::mem::size_of::<libc::pid_t>()) as i32) };
        let count = usize::try_from(count).ok()?;
        if count < room {
            pids.truncate(count);
            break pids;
        }
        room *= 4;
    };
    Some(children.into_iter().filter_map(info).filter(|at| at.pbi_status != libc::SZOMB).map(|at| {
        let words = |bytes: &[libc::c_char]| String::from_utf8_lossy(&bytes.iter().take_while(|b| **b != 0).map(|b| *b as u8).collect::<Vec<u8>>()).into_owned();
        let name = Some(words(&at.pbi_name)).filter(|name| !name.is_empty()).unwrap_or_else(|| words(&at.pbi_comm));
        Job { argv: vec![name], behind: at.pbi_pgid != shell.e_tpgid }
    }).collect())
}

#[cfg(target_os = "macos")]
fn info(pid: i32) -> Option<libc::proc_bsdinfo> {
    let mut info = std::mem::MaybeUninit::<libc::proc_bsdinfo>::zeroed();
    let size = std::mem::size_of::<libc::proc_bsdinfo>() as i32;
    // The kernel writes a fixed-size record; reject failed or partial reads.
    let read = unsafe { libc::proc_pidinfo(pid, libc::PROC_PIDTBSDINFO, 0, info.as_mut_ptr().cast(), size) };
    (read == size).then(|| unsafe { info.assume_init() })
}

#[cfg(windows)]
pub fn read(pid: u64) -> Option<Vec<Job>> {
    use windows_sys::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW, TH32CS_SNAPPROCESS};

    let pid = u32::try_from(pid).ok()?;
    let table = unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) };
    if table == INVALID_HANDLE_VALUE { return None; }
    let mut entry: PROCESSENTRY32W = unsafe { std::mem::zeroed() };
    entry.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
    let (mut jobs, mut found) = (Vec::new(), false);
    let mut more = unsafe { Process32FirstW(table, &mut entry) } != 0;
    while more {
        found |= entry.th32ProcessID == pid;
        if entry.th32ParentProcessID == pid && entry.th32ProcessID != pid {
            let name = String::from_utf16_lossy(entry.szExeFile.split(|c| *c == 0).next().unwrap_or_default());
            // A console's own host isn't something the shell runs.
            if !name.eq_ignore_ascii_case("conhost.exe") { jobs.push(Job { argv: vec![name], behind: true }); }
        }
        more = unsafe { Process32NextW(table, &mut entry) } != 0;
    }
    unsafe { CloseHandle(table) };
    found.then_some(jobs)
}

#[cfg(not(any(target_os = "linux", target_os = "macos", windows)))]
pub fn read(_pid: u64) -> Option<Vec<Job>> {
    None
}

#[cfg(all(test, unix))]
mod tests {
    use super::read;
    use std::io::{BufRead, BufReader};
    use std::process::{Command, Stdio};

    #[test]
    fn a_shell_with_a_job_behind_it_or_a_stopped_one_is_not_idle() {
        // The second stops itself, as Ctrl+Z does to an editor.
        let mut shell = Command::new("/bin/sh")
            .args(["-c", "sleep 1000 & a=$!; sh -c 'kill -STOP $$; :' & b=$!; echo $a $b; wait $a"])
            .stdout(Stdio::piped()).spawn().unwrap();
        let mut line = String::new();
        BufReader::new(shell.stdout.take().unwrap()).read_line(&mut line).unwrap();
        let mut jobs = Vec::new();
        for _ in 0..100 {
            jobs = read(shell.id().into()).unwrap();
            // Until both are the programs they became.
            if jobs.len() == 2 && jobs[0].argv[0].ends_with("sleep") { break; }
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        for pid in line.split_whitespace().map(|pid| pid.parse::<i32>().unwrap()) {
            unsafe { libc::kill(pid, libc::SIGKILL) };
        }
        shell.wait().unwrap();
        assert_eq!(jobs.len(), 2, "{jobs:?}");
        if cfg!(target_os = "linux") { assert_eq!(jobs[0].argv, ["sleep", "1000"]); }
    }

    #[test]
    fn one_that_ended_is_no_job_and_a_shell_that_is_gone_is_unknown() {
        // `true` ended and nobody waited for it yet.
        let mut shell = Command::new("/bin/sh").args(["-c", "true & exec cat"]).stdin(Stdio::piped()).stdout(Stdio::null()).spawn().unwrap();
        let mut left = None;
        for _ in 0..100 {
            left = read(shell.id().into());
            if left == Some(Vec::new()) { break; }
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        assert_eq!(left, Some(Vec::new()));
        drop(shell.stdin.take());
        shell.wait().unwrap();
        assert_eq!(read(shell.id().into()), None);
        assert_eq!(read(u64::MAX), None);
    }
}
