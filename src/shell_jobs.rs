//! What a shell started and hasn't ended: jobs in the background and stopped
//! ones (`sleep 100 &`, an editor under Ctrl+Z). The core tells only what has
//! the foreground, so a close would end these without a word. Read off the UI
//! thread; only for shells of this computer.
//!
//! A close hangs up the terminal, and a shell hangs up what it started in its own
//! session. A child with a session of its own (`setsid`, a prompt's worker) isn't
//! told and lives on, so it isn't counted. One that only ignores the hangup
//! (`nohup`) can't be told apart on every system: it is asked about.

/// What a shell of a terminal started.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Job {
    pub pid: u64,
    /// Its command line, as far as the system tells it. Empty: it is there, and
    /// nothing may be read of it (another user's, under `sudo`).
    pub argv: Vec<String>,
    /// Not a part of the program in front. Always true where that can't be told.
    pub behind: bool,
    /// The process group it is in: a program's own, or that of a pipe it is part of.
    pub group: u64,
    /// It is an agent, an editor or a pager. One that another program opened
    /// (`git commit`'s vi) is told as a job too, wherever it is.
    pub held: bool,
    /// No hangup reaches it, as its shell passes none on (dash), so it may go on after the close.
    pub stays: bool,
}

/// What was read of a terminal.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Found {
    pub jobs: Vec<Job>,
    /// What the core still names as in front has ended.
    pub over: bool,
    /// The terminal's own shell has the foreground and waits for a line: it is at its prompt.
    pub prompt: bool,
    /// Some of it can't be read, so an editor that one of them opened may be missing.
    pub blind: bool,
    /// What is in front runs in a shell that no hangup reaches: a loop there may go on.
    pub stays: bool,
}

enum Look {
    At(Process),
    /// It is there and can't be read.
    Hidden,
    Gone,
}

struct Process {
    argv: Vec<String>,
    /// Ended, and nobody has asked for its exit code yet.
    over: bool,
    /// Held by Ctrl+Z, say: the system ends it with its shell.
    stopped: bool,
    /// It waits for something. Always true where that isn't told.
    asleep: bool,
    parent: u64,
    group: u64,
    /// None where a system doesn't tell.
    session: Option<u64>,
    /// The process group in the foreground of its terminal, if it has one.
    front: Option<u64>,
}

/// The jobs of the shells in a terminal that started `pid`: that one, and each
/// shell between it and what has the foreground (a shell in a shell). `told`: what
/// the core says has the foreground; it, and what runs with it, is no job. None
/// where that can't be read, so nobody takes it for "none".
pub fn read(pid: u64, told: Option<u64>) -> Option<Found> {
    // A shell has the foreground at its prompt, but also from one command to the next, and
    // just before the prompt is drawn. Not there yet, it gets a moment; a loop never is.
    let end = std::time::Instant::now() + std::time::Duration::from_millis(200);
    let mut running = None;
    loop {
        let found = once(pid, told)?;
        if found.prompt || !found.over && told.is_some_and(|told| told != pid) { return Some(found); }
        let last = std::time::Instant::now() >= end;
        // What it was seen to run says more than the moment between two of them.
        if !found.jobs.is_empty() || running.is_none() { running = Some(found); }
        if last { return running; }
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
}

fn once(pid: u64, told: Option<u64>) -> Option<Found> {
    let Look::At(own) = system::look(pid) else { return None };
    let told = told.unwrap_or(pid);
    let all = system::Table::read();
    let (group, over) = match system::look(told) {
        Look::At(at) => (at.group, at.over),
        // The one that led its group.
        Look::Hidden => (told, false),
        Look::Gone => (told, true),
    };
    // The core tells of a change a moment later: what has the foreground by now is
    // a job like any other, but the shells above it are none.
    let mut line = above(told, pid);
    if let Some(front) = own.front {
        // The one that led its group may be gone, and the others go on: `seq 9 | less`.
        let group = std::iter::once(front).chain(all.group(front));
        line.extend(group.map(|at| above(at, pid)).find(|line| !line.is_empty()).unwrap_or_default());
    }
    line.extend([pid, told]);
    line.sort_unstable();
    line.dedup();
    // The shells here that a close hangs up: the first, those that such a one passes it on
    // to, and, where the first passes none on, what is in front (the system does that).
    let shells: Vec<(u64, u64, Vec<String>)> = line.iter().filter_map(|&pid| match system::look(pid) { Look::At(at) if is_shell(&at.argv) => Some((pid, at.group, at.argv)), _ => None }).collect();
    let passes = |shell: u64| shells.iter().any(|(pid, _, argv)| *pid == shell && hangs_up(argv));
    let reached = |shell: u64, group: u64| shell == pid || own.front == Some(group) && !passes(pid)
        || above(shell, pid).iter().filter(|at| shells.iter().any(|(pid, ..)| pid == *at)).all(|at| passes(*at));
    let stays = own.front.is_some() && shells.iter().any(|(pid, group, _)| !reached(*pid, *group));
    let mut jobs = Vec::new();
    for &shell in &line {
        // Only a shell has jobs: what a program started is its own.
        let Some((_, group_of, _)) = shells.iter().find(|(pid, ..)| *pid == shell) else { continue };
        for child in all.children(shell)? {
            if line.contains(&child) { continue; }
            match system::look(child) {
                Look::Gone => {}
                Look::Hidden => jobs.push(Job { pid: child, argv: Vec::new(), behind: true, group: child, held: false, stays: false }),
                Look::At(at) if at.over || at.session.is_some() && own.session.is_some() && at.session != own.session => {}
                Look::At(at) => {
                    let held = crate::programs::held(&at.argv);
                    let stays = if own.front == Some(at.group) { stays && !held } else { own.front.is_some() && !at.stopped && !(reached(shell, *group_of) && passes(shell)) };
                    jobs.push(Job { pid: child, behind: at.group != group, group: at.group, held, stays, argv: at.argv });
                }
            }
        }
    }
    let first = std::iter::once(pid).chain(all.group(group)).chain(own.front.into_iter().flat_map(|front| all.group(front)));
    let (held, blind) = held(first, own.session, &all);
    for (pid, at) in held {
        if pid != told { jobs.push(Job { pid, behind: at.group != group, group: at.group, held: true, stays: false, argv: at.argv }); }
    }
    jobs.sort_by_key(|job| job.pid);
    jobs.dedup_by_key(|job| job.pid);
    // Windows tells neither: there the core's word has to do.
    let prompt = if cfg!(windows) { told == pid } else {
        own.front == Some(own.group) && is_shell(&own.argv) && match system::edits(pid) {
            // `read -n1` gets single keys too, but with Enter as a line's end.
            // A key bound to a command runs it with the terminal as it is at the prompt.
            Some((true, enter)) => (enter || !matches!(name(&own.argv).as_str(), "bash" | "zsh")) && own.asleep && matches!(system::look(pid), Look::At(at) if at.asleep),
            Some(_) if has_editor(&own.argv) => false,
            _ => waits(pid),
        }
    };
    Some(Found { jobs, over, prompt, blind, stays })
}

/// Whether this shell edits the line at its prompt itself, which `edits` tells for sure.
fn has_editor(argv: &[String]) -> bool {
    const EDITS: &[&str] = &["bash", "zsh", "fish", "nu", "elvish", "xonsh", "tcsh", "ion", "pwsh", "powershell"];
    EDITS.contains(&name(argv).as_str()) && !argv.iter().any(|word| word == "--noediting")
}

/// Whether this shell passes a hangup on to its jobs. fish does only when it was given
/// no command, dash never.
fn hangs_up(argv: &[String]) -> bool {
    match name(argv).as_str() { "bash" | "zsh" => true, "fish" => !argv.get(1).is_some_and(|word| word.starts_with('-') && word.ends_with('c')), _ => false }
}

fn name(shell: &[String]) -> String {
    crate::programs::of(None, &shell[..shell.len().min(1)])["name"].as_str().unwrap_or_default().to_owned()
}

/// Whether a shell without a line editor (dash) waits for its terminal: several looks
/// find it asleep, and nothing it did or that ran for it in between.
fn waits(pid: u64) -> bool {
    let Some((sure, first)) = system::pulse(pid) else { return false };
    // Where the system doesn't tell what it waits for, it could be a child.
    if !sure && system::Table::read().children(pid).is_none_or(|children| !children.is_empty()) { return false; }
    (0..3).all(|_| {
        std::thread::sleep(std::time::Duration::from_millis(5));
        system::pulse(pid).is_some_and(|(_, now)| now == first)
    })
}

/// The agents, editors and pagers among these and all they started, but for one that
/// is a part of another (`man`'s less), and whether some of it can't be read. A shell is
/// none of them, whatever its command line names: Herdr starts `claude` in one.
fn held(first: impl Iterator<Item = u64>, session: Option<u64>, all: &system::Table) -> (Vec<(u64, Process)>, bool) {
    // Windows tells no groups, and loses what a program there started for another.
    let (mut found, mut blind, mut seen) = (Vec::new(), cfg!(windows), std::collections::HashSet::new());
    for pid in first {
        let mut next: Vec<(u64, Option<Vec<String>>)> = vec![(pid, None)];
        while let Some((pid, mut inside)) = next.pop() {
            if !seen.insert(pid) { continue; }
            match system::look(pid) {
                Look::Gone => continue,
                Look::Hidden => blind = true,
                Look::At(at) => {
                    // `sudo` runs its program on a terminal of its own, which ends with this
                    // one. What has a session and no terminal lives on, with all it started.
                    let apart = at.session.is_some() && session.is_some() && at.session != session;
                    if at.over || apart && at.front.is_none() { continue; }
                    if !is_shell(&at.argv) && crate::programs::held(&at.argv) {
                        let part = inside.as_ref().is_some_and(|outer| crate::programs::part(outer, &at.argv));
                        inside = Some(at.argv.clone());
                        if !part { found.push((pid, at)); }
                    }
                }
            }
            next.extend(all.children(pid).unwrap_or_default().into_iter().map(|child| (child, inside.clone())));
        }
    }
    (found, blind)
}

/// The processes that started `pid`, up to and with `top`; none if `top` didn't.
fn above(pid: u64, top: u64) -> Vec<u64> {
    let (mut line, mut at) = (Vec::new(), pid);
    while at != top {
        let Look::At(process) = system::look(at) else { return Vec::new() };
        at = process.parent;
        if at <= 1 || line.contains(&at) { return Vec::new(); }
        line.push(at);
    }
    line
}

fn is_shell(argv: &[String]) -> bool {
    argv.first().is_some_and(|first| crate::programs::of(None, std::slice::from_ref(first))["shell"] == true)
}

/// Why nothing could be read of `pid`: it went, or it is somebody else's.
#[cfg(unix)]
fn unseen(pid: u64) -> Look {
    let there = libc::pid_t::try_from(pid).is_ok_and(|pid| {
        pid > 0 && (unsafe { libc::kill(pid, 0) } == 0 || std::io::Error::last_os_error().raw_os_error() == Some(libc::EPERM))
    });
    if there { Look::Hidden } else { Look::Gone }
}

/// Whether this terminal gives each key as it is typed, and Enter as the key it is. A
/// shell's line editor has it so at the prompt alone: what the shell runs, also from one
/// command to the next, gets lines. None where it can't be opened.
#[cfg(unix)]
fn by_key(terminal: &str) -> Option<(bool, bool)> {
    use std::os::{fd::AsRawFd, unix::fs::OpenOptionsExt};
    let Ok(file) = std::fs::OpenOptions::new().read(true).custom_flags(libc::O_NOCTTY | libc::O_NONBLOCK).open(terminal) else { return None };
    let mut modes = std::mem::MaybeUninit::<libc::termios>::zeroed();
    let read = unsafe { libc::tcgetattr(file.as_raw_fd(), modes.as_mut_ptr()) } == 0;
    if !read { return None; }
    let modes = unsafe { modes.assume_init() };
    Some((modes.c_lflag & libc::ICANON == 0, modes.c_iflag & libc::ICRNL == 0 || modes.c_iflag & libc::INLCR != 0))
}

#[cfg(target_os = "linux")]
mod system {
    use super::{Look, Process, by_key, unseen};

    pub fn look(pid: u64) -> Look {
        stat(pid).map_or_else(|| unseen(pid), Look::At)
    }

    /// All that runs, with what started it and its group, read at once.
    pub struct Table(Vec<(u64, u64, u64)>);

    impl Table {
        // The whole table: kernels can be built without the lists of children.
        pub fn read() -> Self { Self(numbers("/proc").filter_map(|pid| { let (parent, group) = place(pid)?; Some((pid, parent, group)) }).collect()) }

        pub fn group(&self, group: u64) -> Vec<u64> { self.0.iter().filter(|at| at.2 == group).map(|at| at.0).collect() }

        /// None once it is gone, or where nothing can be read.
        pub fn children(&self, pid: u64) -> Option<Vec<u64>> {
            std::fs::read_dir(format!("/proc/{pid}/task")).ok()?;
            let mut found: Vec<u64> = self.0.iter().filter(|at| at.1 == pid).map(|at| at.0).collect();
            // Those lists also name what a `/proc` mounted with `hidepid` leaves out.
            for thread in numbers(&format!("/proc/{pid}/task")) {
                let list = std::fs::read_to_string(format!("/proc/{pid}/task/{thread}/children")).unwrap_or_default();
                found.extend(list.split_whitespace().filter_map(|child| child.parse::<u64>().ok()));
            }
            found.sort_unstable();
            found.dedup();
            Some(found)
        }
    }

    fn numbers(folder: &str) -> impl Iterator<Item = u64> + use<> {
        std::fs::read_dir(folder).into_iter().flatten().flatten().filter_map(|entry| entry.file_name().to_str()?.parse().ok())
    }

    pub fn edits(pid: u64) -> Option<(bool, bool)> { by_key(&format!("/proc/{pid}/fd/0")) }

    /// None unless it sleeps, on its terminal where the kernel tells (then true); and what
    /// it, and what ran for it, did so far: times, faults, and how often it woke.
    pub fn pulse(pid: u64) -> Option<(bool, Vec<String>)> {
        let (_, rest) = line(pid)?;
        if rest.first()? != "S" { return None; }
        let on = std::fs::read_to_string(format!("/proc/{pid}/wchan")).unwrap_or_default();
        let told = !matches!(on.as_str(), "" | "0");
        if told && (!matches!(on.as_str(), "wait_woken" | "n_tty_read") || held_up(pid)) { return None; }
        let status = std::fs::read_to_string(format!("/proc/{pid}/status")).ok()?;
        let woke = status.lines().filter(|line| line.contains("ctxt_switches")).map(str::to_owned);
        Some((told, rest.get(7..15)?.iter().cloned().chain(woke).collect()))
    }

    /// Whether it may not write to its terminal now: it is held up by Ctrl+S, or full.
    fn held_up(pid: u64) -> bool {
        use std::os::{fd::AsRawFd, unix::fs::OpenOptionsExt};
        let Ok(file) = std::fs::OpenOptions::new().read(true).custom_flags(libc::O_NOCTTY | libc::O_NONBLOCK).open(format!("/proc/{pid}/fd/0")) else { return false };
        let mut ask = libc::pollfd { fd: file.as_raw_fd(), events: libc::POLLOUT, revents: 0 };
        let ready = unsafe { libc::poll(&mut ask, 1, 0) };
        ready == 0
    }

    /// What started it, and its group. Of every process there is, so nothing else is kept.
    fn place(pid: u64) -> Option<(u64, u64)> {
        let line = std::fs::read(format!("/proc/{pid}/stat")).ok()?;
        let end = line.iter().rposition(|byte| *byte == b')')?;
        let mut rest = std::str::from_utf8(&line[end + 1..]).ok()?.split_ascii_whitespace().skip(1).map(str::parse);
        Some((rest.next()?.ok()?, rest.next()?.ok()?))
    }

    /// The name, and the fields after it.
    fn line(pid: u64) -> Option<(String, Vec<String>)> {
        let line = std::fs::read(format!("/proc/{pid}/stat")).ok()?;
        let line = String::from_utf8_lossy(&line);
        // The name is in brackets and may hold any character, brackets too.
        let (name, rest) = line.split_once('(')?.1.rsplit_once(')')?;
        Some((name.to_owned(), rest.split_whitespace().map(str::to_owned).collect()))
    }

    fn stat(pid: u64) -> Option<Process> {
        let (name, rest) = line(pid)?;
        let field = |i: usize| rest.get(i)?.parse::<i64>().ok();
        let words = std::fs::read(format!("/proc/{pid}/cmdline")).unwrap_or_default();
        let mut argv: Vec<String> = words.split(|b| *b == 0).map(|word| String::from_utf8_lossy(word).into_owned()).collect();
        while argv.last().is_some_and(String::is_empty) { argv.pop(); }
        if argv.is_empty() { argv.push(name); }
        Some(Process {
            argv,
            over: matches!(rest.first()?.as_str(), "Z" | "X"),
            stopped: matches!(rest.first()?.as_str(), "T" | "t"),
            asleep: rest.first()? == "S",
            parent: field(1)?.try_into().ok()?,
            group: field(2)?.try_into().ok()?,
            session: field(3)?.try_into().ok(),
            // After the terminal's number; -1 without one.
            front: field(5)?.try_into().ok().filter(|front| *front > 0),
        })
    }
}

#[cfg(target_os = "macos")]
mod system {
    use super::{Look, Process, by_key, unseen};

    pub fn look(pid: u64) -> Look {
        let Some(at) = i32::try_from(pid).ok().filter(|pid| *pid > 0).and_then(info) else { return unseen(pid) };
        let words = |bytes: &[libc::c_char]| String::from_utf8_lossy(&bytes.iter().take_while(|b| **b != 0).map(|b| *b as u8).collect::<Vec<u8>>()).into_owned();
        let name = Some(words(&at.pbi_name)).filter(|name| !name.is_empty()).unwrap_or_else(|| words(&at.pbi_comm));
        let session = unsafe { libc::getsid(pid as libc::pid_t) };
        Look::At(Process {
            argv: vec![name],
            over: at.pbi_status == libc::SZOMB,
            stopped: at.pbi_status == libc::SSTOP,
            asleep: true,
            parent: at.pbi_ppid.into(),
            group: at.pbi_pgid.into(),
            session: u64::try_from(session).ok(),
            front: Some(u64::from(at.e_tpgid)).filter(|front| (1..=i32::MAX as u64).contains(front)),
        })
    }

    /// `PROC_PGRP_ONLY` of `sys/proc_info.h`.
    const IN_GROUP: u32 = 2;

    /// Asked of the kernel each time, which has it at hand.
    pub struct Table;

    impl Table {
        pub fn read() -> Self { Self }
        pub fn group(&self, of: u64) -> Vec<u64> { group(of) }
        pub fn children(&self, of: u64) -> Option<Vec<u64>> { children(of) }
    }

    fn group(group: u64) -> Vec<u64> {
        let Ok(group) = u32::try_from(group) else { return Vec::new() };
        let mut pids = vec![0 as libc::pid_t; 1024];
        // This one says how many bytes it filled.
        let bytes = unsafe { libc::proc_listpids(IN_GROUP, group, pids.as_mut_ptr().cast(), std::mem::size_of_val(pids.as_slice()) as i32) };
        pids.truncate(usize::try_from(bytes).unwrap_or(0) / std::mem::size_of::<libc::pid_t>());
        pids.into_iter().filter_map(|pid| u64::try_from(pid).ok()).filter(|pid| *pid > 0).collect()
    }

    fn children(pid: u64) -> Option<Vec<u64>> {
        let pid = i32::try_from(pid).ok()?;
        let mut room = 64;
        loop {
            let mut pids = vec![0 as libc::pid_t; room];
            // The kernel fills whole pids and says how many.
            let count = unsafe { libc::proc_listchildpids(pid, pids.as_mut_ptr().cast(), (room * std::mem::size_of::<libc::pid_t>()) as i32) };
            let count = usize::try_from(count).ok()?;
            if count < room {
                return Some(pids[..count].iter().filter_map(|pid| u64::try_from(*pid).ok()).filter(|pid| *pid > 0).collect());
            }
            room *= 4;
        }
    }

    unsafe extern "C" {
        /// Of `stdlib.h`; `devname` has one buffer for every thread.
        fn devname_r(dev: libc::dev_t, kind: libc::mode_t, name: *mut libc::c_char, size: libc::c_int) -> *mut libc::c_char;
    }

    pub fn edits(pid: u64) -> Option<(bool, bool)> {
        let at = i32::try_from(pid).ok().and_then(info)?;
        let mut name = [0 as libc::c_char; 128];
        if unsafe { devname_r(at.e_tdev as libc::dev_t, libc::S_IFCHR, name.as_mut_ptr(), name.len() as libc::c_int) }.is_null() { return None; }
        by_key(&format!("/dev/{}", unsafe { std::ffi::CStr::from_ptr(name.as_ptr()) }.to_string_lossy()))
    }

    /// What it did so far: times, faults, and how often it ran. What it waits for isn't told.
    pub fn pulse(pid: u64) -> Option<(bool, Vec<String>)> {
        let pid = i32::try_from(pid).ok()?;
        let mut task = std::mem::MaybeUninit::<libc::proc_taskinfo>::zeroed();
        let size = std::mem::size_of::<libc::proc_taskinfo>() as i32;
        let read = unsafe { libc::proc_pidinfo(pid, libc::PROC_PIDTASKINFO, 0, task.as_mut_ptr().cast(), size) };
        if read != size { return None; }
        let task = unsafe { task.assume_init() };
        Some((false, vec![task.pti_total_user.to_string(), task.pti_total_system.to_string(), task.pti_faults.to_string(), task.pti_csw.to_string()]))
    }

    /// None too for a process of another user, which the kernel doesn't show.
    fn info(pid: i32) -> Option<libc::proc_bsdinfo> {
        let mut info = std::mem::MaybeUninit::<libc::proc_bsdinfo>::zeroed();
        let size = std::mem::size_of::<libc::proc_bsdinfo>() as i32;
        // The kernel writes a fixed-size record; reject failed or partial reads.
        let read = unsafe { libc::proc_pidinfo(pid, libc::PROC_PIDTBSDINFO, 0, info.as_mut_ptr().cast(), size) };
        (read == size).then(|| unsafe { info.assume_init() })
    }
}

/// No sessions or process groups there: which children are on the shell's own
/// console can't be read from outside, so each one counts.
#[cfg(windows)]
mod system {
    use super::{Look, Process};
    use windows_sys::Win32::Foundation::{CloseHandle, ERROR_NO_MORE_FILES, GetLastError, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW, TH32CS_SNAPPROCESS};

    pub fn look(pid: u64) -> Look {
        let Some(table) = table() else { return Look::Hidden };
        match table.into_iter().find(|(at, ..)| *at == pid) {
            Some((_, parent, name)) => Look::At(Process { argv: vec![name], over: false, stopped: false, asleep: true, parent, group: pid, session: None, front: None }),
            None => Look::Gone,
        }
    }

    /// All that runs, read at once.
    pub struct Table(Option<Vec<(u64, u64, String)>>);

    impl Table {
        pub fn read() -> Self { Self(table()) }
        pub fn group(&self, group: u64) -> Vec<u64> { vec![group] }
        pub fn children(&self, pid: u64) -> Option<Vec<u64>> {
            // A console's own host isn't something the shell runs.
            Some(self.0.as_ref()?.iter().filter(|(at, parent, name)| *parent == pid && *at != pid && !name.eq_ignore_ascii_case("conhost.exe")).map(|(at, ..)| *at).collect())
        }
    }

    pub fn edits(_pid: u64) -> Option<(bool, bool)> { None }
    pub fn pulse(_pid: u64) -> Option<(bool, Vec<String>)> { None }

    /// Every process, the one that started it and its name; None unless all were read.
    fn table() -> Option<Vec<(u64, u64, String)>> {
        let snapshot = unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) };
        if snapshot == INVALID_HANDLE_VALUE { return None; }
        let mut entry: PROCESSENTRY32W = unsafe { std::mem::zeroed() };
        entry.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
        let mut found = Vec::new();
        let mut more = unsafe { Process32FirstW(snapshot, &mut entry) } != 0;
        while more {
            let name = String::from_utf16_lossy(entry.szExeFile.split(|c| *c == 0).next().unwrap_or_default());
            found.push((entry.th32ProcessID.into(), entry.th32ParentProcessID.into(), name));
            more = unsafe { Process32NextW(snapshot, &mut entry) } != 0;
        }
        let whole = unsafe { GetLastError() } == ERROR_NO_MORE_FILES;
        unsafe { CloseHandle(snapshot) };
        whole.then_some(found)
    }
}

#[cfg(not(any(target_os = "linux", target_os = "macos", windows)))]
mod system {
    pub fn look(_pid: u64) -> super::Look { super::Look::Hidden }
    pub struct Table;
    impl Table {
        pub fn read() -> Self { Self }
        pub fn children(&self, _pid: u64) -> Option<Vec<u64>> { None }
        pub fn group(&self, _group: u64) -> Vec<u64> { Vec::new() }
    }
    pub fn edits(_pid: u64) -> Option<(bool, bool)> { None }
    pub fn pulse(_pid: u64) -> Option<(bool, Vec<String>)> { None }
}

#[cfg(all(test, unix))]
pub(crate) mod tests {
    use super::{Job, Look, read, system};
    use std::io::{Read as _, Write as _};
    use std::time::{Duration, Instant};

    /// An interactive shell in a terminal of its own, as the core starts one.
    pub(crate) struct Terminal {
        master: std::fs::File,
        pid: libc::pid_t,
        #[cfg_attr(not(target_os = "linux"), allow(dead_code))]
        printed: std::sync::Arc<std::sync::Mutex<Vec<u8>>>,
    }

    impl Terminal {
        pub(crate) fn new(argv: &[&str]) -> Self {
            let words: Vec<std::ffi::CString> = argv.iter().map(|word| std::ffi::CString::new(*word).unwrap()).collect();
            let mut args: Vec<*const libc::c_char> = words.iter().map(|word| word.as_ptr()).collect();
            args.push(std::ptr::null());
            let mut master = 0;
            // Only calls that are safe after a fork in the child.
            let pid = unsafe { libc::forkpty(&mut master, std::ptr::null_mut(), std::ptr::null_mut(), std::ptr::null_mut()) };
            assert!(pid >= 0);
            if pid == 0 {
                unsafe { libc::execv(args[0], args.as_ptr()); libc::_exit(127) }
            }
            let master = unsafe { <std::fs::File as std::os::fd::FromRawFd>::from_raw_fd(master) };
            // What it prints has to go somewhere.
            let (mut out, printed) = (master.try_clone().unwrap(), std::sync::Arc::new(std::sync::Mutex::new(Vec::new())));
            let all = printed.clone();
            std::thread::spawn(move || { let mut buf = [0; 4096]; while let Ok(n @ 1..) = out.read(&mut buf) { all.lock().unwrap().extend(&buf[..n]); } });
            Self { master, pid, printed }
        }

        /// What it printed since this was last asked.
        #[cfg(target_os = "linux")]
        pub(crate) fn printed(&self) -> Vec<u8> { std::mem::take(&mut self.printed.lock().unwrap()) }

        /// Its own shell is back at the prompt.
        #[cfg(target_os = "linux")]
        pub(crate) fn at_prompt(&self) -> bool { read(self.pid as u64, None).unwrap().prompt }

        pub(crate) fn shell() -> Self { Self::new(&["/bin/bash", "--norc", "--noprofile", "-i"]) }

        pub(crate) fn say(&mut self, line: &str) { self.master.write_all(format!("{line}\n").as_bytes()).unwrap(); }

        /// What has its foreground, as the core tells it: the process, its command and the shell's own.
        #[cfg(target_os = "linux")]
        pub(crate) fn front(&self) -> Option<(u64, Vec<String>, u64)> {
            let Look::At(own) = system::look(self.pid as u64) else { return None };
            let Look::At(at) = system::look(own.front?) else { return None };
            (!at.over).then_some((own.front?, at.argv, self.pid as u64))
        }

        fn read(&self, told: Option<u64>) -> Vec<Job> { read(self.pid as u64, told).unwrap().jobs }

        /// Waits until its jobs, each by its last word, are these.
        fn until(&self, told: Option<u64>, words: &[&str]) -> Vec<Job> {
            let end = Instant::now() + Duration::from_secs(20);
            loop {
                let jobs = self.read(told);
                if self.last_words(&jobs) == words { return jobs; }
                assert!(Instant::now() < end, "{jobs:?} is not {words:?}");
                std::thread::sleep(Duration::from_millis(20));
            }
        }

        /// macOS tells the name alone.
        fn last_words<'a>(&self, jobs: &'a [Job]) -> Vec<&'a str> { jobs.iter().map(|job| job.argv.last().map_or("", String::as_str)).collect() }

        /// As the core ends one: a hangup, then the terminal is gone.
        pub(crate) fn close(self) {
            unsafe { libc::kill(self.pid, libc::SIGHUP); }
            let mut status = 0;
            unsafe { libc::waitpid(self.pid, &mut status, 0); }
        }
    }

    fn children(pid: u64) -> Option<Vec<u64>> { system::Table::read().children(pid) }

    fn there(pid: u64) -> bool { matches!(system::look(pid), Look::At(at) if !at.over) }

    fn gone(pid: u64) -> bool {
        let end = Instant::now() + Duration::from_secs(10);
        while there(pid) && Instant::now() < end { std::thread::sleep(Duration::from_millis(20)); }
        !there(pid)
    }

    /// `sleep` under another number, so that each can be told on every system.
    fn word(number: &'static str) -> &'static str { if cfg!(target_os = "linux") { number } else { "sleep" } }

    #[test]
    fn a_job_and_a_stopped_program_end_with_their_shell_and_one_in_a_session_of_its_own_does_not() {
        let mut shell = Terminal::shell();
        shell.until(None, &[]);
        // What `setsid` does, which macOS doesn't have. The second of a pipe leads no
        // group, so it stays the shell's own child, as a prompt's worker is.
        shell.say(&format!("true | perl -MPOSIX -e 'POSIX::setsid() > 0 or die; open(F, \">\", $ARGV[0]); print F $$; close F; exec \"sleep\", \"1003\"' {} &", note("apart")));
        shell.say("sleep 1001 &");
        shell.say("sh -c 'kill -STOP $$; exec sleep 1002' &");
        let end = Instant::now() + Duration::from_secs(20);
        let apart: u64 = loop {
            if let Some(pid) = std::fs::read_to_string(note("apart")).ok().and_then(|pid| pid.parse().ok()) { break pid; }
            assert!(Instant::now() < end);
            std::thread::sleep(Duration::from_millis(20));
        };
        assert!(children(shell.pid as u64).unwrap().contains(&apart));
        let mut jobs = shell.read(None);
        while jobs.len() != 2 || jobs.iter().any(|job| job.pid == apart) {
            assert!(Instant::now() < end, "{jobs:?}");
            std::thread::sleep(Duration::from_millis(20));
            jobs = shell.read(None);
        }
        assert!(jobs.iter().all(|job| job.behind), "{jobs:?}");
        shell.close();
        for job in &jobs { assert!(gone(job.pid), "{job:?} was named and lives on"); }
        assert!(there(apart), "a close reaches another session after all: it has to be asked about");
        unsafe { libc::kill(apart as i32, libc::SIGKILL); }
        std::fs::remove_file(note("apart")).unwrap();
    }

    fn note(name: &str) -> String {
        std::env::temp_dir().join(format!("herdr-jobs-{name}-{}", std::process::id())).to_string_lossy().into_owned()
    }

    #[test]
    fn a_job_is_found_behind_a_program_a_shell_in_a_shell_and_a_command_that_ended() {
        // What Herdr's launcher leaves, with another shell in that one.
        let mut shell = Terminal::new(&["/bin/bash", "--norc", "-ic", "\"$@\"; exec \"$0\" --norc -i", "/bin/bash", "sleep", "0.1"]);
        let end = Instant::now() + Duration::from_secs(20);
        while shell.read(None).iter().any(|job| job.argv.contains(&"sleep".to_owned())) || !there(shell.pid as u64) {
            assert!(Instant::now() < end);
            std::thread::sleep(Duration::from_millis(20));
        }
        shell.say("sleep 1011 &");
        let outer = shell.until(None, &[word("1011")]);
        shell.say("/bin/bash --norc");
        let bash = loop {
            if let Some(job) = shell.read(None).into_iter().find(|job| job.argv[0].ends_with("bash")) { break job; }
            assert!(Instant::now() < end);
            std::thread::sleep(Duration::from_millis(20));
        };
        shell.say("sleep 1012 &");
        let both = shell.until(Some(bash.pid), &[word("1011"), word("1012")]);
        assert_eq!(both[0].pid, outer[0].pid);
        // In front: it is the program the core tells, and its shell no job.
        shell.say("sleep 1013");
        let three = shell.until(Some(bash.pid), &[word("1011"), word("1012"), word("1013")]);
        let front = three[2].pid;
        assert_eq!(shell.read(Some(front)), both, "what is in front is told apart");
        // The core still names one that ended: what is there now is found.
        let late = read(shell.pid as u64, Some(both[1].pid + 1_000_000_000)).unwrap();
        assert_eq!((late.jobs, late.over), (three.clone(), true));
        assert!(!read(shell.pid as u64, Some(front)).unwrap().over);
        shell.close();
        for job in three { unsafe { libc::kill(job.pid as i32, libc::SIGKILL); } }
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn an_editor_is_known_by_its_command_and_in_what_started_it() {
        let words = |line: &str| line.split(' ').map(str::to_owned).collect::<Vec<_>>();
        for line in ["vi notes", "/usr/bin/nvim", "sudo vim /etc/hosts", "less log", "man ls", "claude", "node /usr/bin/codex", "/usr/bin/editor x", "sudoedit x"] { assert!(crate::programs::held(&words(line)), "{line}"); }
        for line in ["sleep 1", "date", "git pull", "make", "python3 -m http.server", "-zsh", "watch -n1 date"] { assert!(!crate::programs::held(&words(line)), "{line}"); }
        let mut shell = Terminal::shell();
        shell.until(None, &[]);
        // As `git commit` has its editor: with it in front, and a job of its own.
        shell.say("bash -c '(exec -a vi perl -e \"sleep 100\"); true' -- commit");
        let end = Instant::now() + Duration::from_secs(20);
        let held = |found: super::Found| found.jobs.into_iter().filter(|job| job.held).map(|job| (job.argv[0].clone(), job.behind)).collect::<Vec<_>>();
        loop {
            let front = shell.front().filter(|(_, argv, _)| argv.last().is_some_and(|word| word == "commit"));
            if front.is_some_and(|(pid, _, own)| held(read(own, Some(pid)).unwrap()) == [("vi".to_owned(), false)]) { break; }
            assert!(Instant::now() < end, "{:?}", shell.front());
            std::thread::sleep(Duration::from_millis(20));
        }
        // Not told yet, both are the shell's jobs.
        assert_eq!(shell.read(None).iter().map(|job| (job.held, job.behind)).collect::<Vec<_>>(), [(false, true), (true, true)]);
        shell.close();
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn one_program_in_two_processes_is_told_once_and_one_apart_not_at_all() {
        let words = |line: &str| line.split(' ').map(str::to_owned).collect::<Vec<_>>();
        for (outer, inner) in [("man ls", "less"), ("sudo vim a", "vim a"), ("sudo vim -R a", "sudo vim -R a"), ("sudo vim -u x -R a", "vim -u x -R a"), ("nvim a", "nvim --embed a"), ("node /usr/bin/codex", "/opt/codex --x")] { assert!(crate::programs::part(&words(outer), &words(inner)), "{outer}"); }
        for (outer, inner) in [("vim a", "vim b"), ("sudo vim -R a", "vim -R b"), ("vim a", "less a"), ("claude", "vim a"), ("less a", "vim a"), ("visudo", "vi x")] { assert!(!crate::programs::part(&words(outer), &words(inner)), "{outer}"); }
        let mut shell = Terminal::shell();
        shell.until(None, &[]);
        // `man` and its less; an editor that an agent opened; a helper in a session without a terminal.
        shell.say("bash -c 'exec -a man perl -e \"if (!fork) { exec { q(perl) } q(less), q(-e), q(sleep 100) } sleep 100\" 1031' &");
        shell.say("bash -c 'exec -a claude perl -MPOSIX -e \"if (!fork) { exec { q(perl) } q(vi), q(-e), q(sleep 100) } if (!fork) { POSIX::setsid(); exec { q(perl) } q(nano), q(-e), q(sleep 100) } sleep 100\" 1032' &");
        let end = Instant::now() + Duration::from_secs(20);
        let all = |shell: &Terminal| children(shell.pid as u64).unwrap().into_iter().map(|pid| children(pid).unwrap().len()).sum::<usize>();
        let told = |shell: &Terminal| { let mut names: Vec<_> = shell.read(None).into_iter().map(|job| job.argv[0].clone()).collect(); names.sort(); names };
        while all(&shell) != 3 || told(&shell) != ["claude", "man", "vi"] {
            assert!(Instant::now() < end, "{:?}", told(&shell));
            std::thread::sleep(Duration::from_millis(20));
        }
        let children: Vec<u64> = children(shell.pid as u64).unwrap().into_iter().flat_map(|pid| children(pid).unwrap()).collect();
        shell.close();
        for pid in children { unsafe { libc::kill(pid as i32, libc::SIGKILL); } }
    }

    /// The shells this computer has, one of them told to edit no line.
    #[cfg(target_os = "linux")]
    pub(crate) fn shells() -> Vec<Vec<&'static str>> {
        [&["/bin/bash", "--norc", "--noprofile", "-i"][..], &["/bin/bash", "--norc", "--noprofile", "--noediting", "-i"], &["/bin/dash", "-i"], &["/usr/bin/zsh", "-f", "-i"], &["/usr/bin/fish", "--no-config", "-i"]]
            .into_iter().filter(|argv| std::path::Path::new(argv[0]).exists()).map(<[_]>::to_vec).collect()
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn a_shell_is_at_its_prompt_only_when_it_waits_for_a_line() {
        let wait = |what: &str, ready: &dyn Fn() -> bool| {
            let end = Instant::now() + Duration::from_secs(20);
            while !ready() { assert!(Instant::now() < end, "{what}"); std::thread::sleep(Duration::from_millis(5)); }
        };
        for argv in shells() {
            let prompt = |shell: &Terminal| read(shell.pid as u64, Some(shell.pid as u64)).unwrap().prompt;
            let mut shell = Terminal::new(&argv);
            wait(&format!("{argv:?} has no prompt"), &|| prompt(&shell));
            // With a half-typed line, and right after a command, it is there on the first try.
            shell.master.write_all(b"ls half").unwrap();
            std::thread::sleep(Duration::from_millis(100));
            assert!(prompt(&shell), "{argv:?} with a line begun");
            shell.master.write_all(b"\x15").unwrap();
            shell.say("sleep 1");
            let runs = |shell: &Terminal| !children(shell.pid as u64).unwrap().is_empty();
            wait(&format!("{argv:?} ran nothing"), &|| runs(&shell));
            wait(&format!("{argv:?} did not end it"), &|| !runs(&shell));
            assert!(prompt(&shell), "{argv:?} after a command");
            shell.close();
            // Its own loops keep it in front half of the time, or always. One key is waited
            // for, a key runs a command, or Ctrl+S holds the output up: none is a prompt.
            // Each in a shell of its own: bash without its line editor may leave at Ctrl+C.
            let mut lines = if argv[0].ends_with("fish") { vec!["while true; ls >/dev/null; end", "while true; end"] } else { vec!["while :; do ls >/dev/null; done", "while :; do :; done"] };
            match argv[0] {
                "/bin/bash" => lines.push("while ! read -rsn1 -t5 k; do date; done"),
                "/usr/bin/zsh" => lines.push("while ! read -t5 -k1 k; do date; done"),
                "/bin/dash" => lines.push("while :; do echo x; done"),
                _ => {}
            }
            if argv[0] == "/bin/bash" && !argv.contains(&"--noediting") { lines.push("bind -x '\"\\C-g\": while :; do :; done'"); }
            for line in lines {
                let mut shell = Terminal::new(&argv);
                wait(&format!("{argv:?} has no prompt"), &|| prompt(&shell));
                shell.say(line);
                if line.starts_with("bind") { std::thread::sleep(Duration::from_millis(200)); shell.master.write_all(b"\x07").unwrap(); }
                wait(&format!("{argv:?} did not begin {line}"), &|| !prompt(&shell));
                if line.contains("echo") { shell.master.write_all(b"\x13").unwrap(); std::thread::sleep(Duration::from_millis(200)); }
                for _ in 0..4 { assert!(!prompt(&shell), "{argv:?} runs {line}"); }
                shell.close();
            }
        }
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn a_job_that_goes_on_after_the_close_is_told() {
        for argv in shells() {
            let mut shell = Terminal::new(&argv);
            let end = Instant::now() + Duration::from_secs(20);
            while !shell.at_prompt() { assert!(Instant::now() < end); }
            shell.say("sleep 1051 &");
            let job = shell.until(None, &["1051"]).remove(0);
            assert_eq!(job.stays, argv[0] == "/bin/dash", "{argv:?}");
            shell.close();
            if job.stays {
                std::thread::sleep(Duration::from_millis(300));
                assert!(there(job.pid), "{argv:?}");
                unsafe { libc::kill(job.pid as i32, libc::SIGKILL); }
            } else { assert!(gone(job.pid), "{argv:?}"); }
        }
        // A loop in a shell in that one: dash passes no hangup on to it, and bash does.
        for (outer, stays) in [("/bin/dash", true), ("/bin/bash", false)] {
            let mut shell = Terminal::new(&[outer, "-i"]);
            let end = Instant::now() + Duration::from_secs(20);
            while !shell.at_prompt() { assert!(Instant::now() < end); }
            shell.say("/bin/bash --norc --noprofile -i");
            let inner = loop {
                assert!(Instant::now() < end);
                if let Some((pid, _, _)) = shell.front().filter(|(pid, argv, own)| pid != own && argv[0] == "/bin/bash" && matches!(system::edits(*pid), Some((true, _)))) { break pid; }
                std::thread::sleep(Duration::from_millis(5));
            };
            // At its own prompt it ends with the terminal in any case.
            assert!(!read(shell.pid as u64, Some(inner)).unwrap().stays, "{outer}");
            shell.say("sleep 1052 & while :; do sleep 1053; done");
            shell.until(Some(inner), &["1052", "1053"]);
            let found = read(shell.pid as u64, Some(inner)).unwrap();
            assert_eq!((found.stays, found.jobs.iter().map(|job| job.stays).collect::<Vec<_>>()), (stays, vec![stays, stays]), "{outer}: {found:?}");
            shell.close();
            if stays {
                std::thread::sleep(Duration::from_millis(300));
                assert!(there(inner), "{outer}");
                let left = children(inner).unwrap();
                for pid in std::iter::once(inner).chain(left).chain(found.jobs.iter().map(|job| job.pid)) { unsafe { libc::kill(pid as i32, libc::SIGKILL); } }
            } else { assert!(gone(inner), "{outer}"); }
        }
    }

    #[test]
    fn what_goes_on_in_a_shell_in_a_shell_is_found_once_the_first_of_its_pipe_ended() {
        let mut shell = Terminal::shell();
        shell.until(None, &[]);
        shell.say("/bin/bash --norc --noprofile -i");
        let end = Instant::now() + Duration::from_secs(20);
        while shell.read(None).len() != 1 || !shell.read(None)[0].argv[0].ends_with("bash") { assert!(Instant::now() < end); std::thread::sleep(Duration::from_millis(20)); }
        shell.say("true | sleep 1041");
        // The shell between is no job: what it runs is.
        shell.until(None, &[word("1041")]);
        shell.close();
    }

    #[test]
    fn one_that_ended_is_no_job_and_what_cannot_be_read_is_not_taken_for_none() {
        let mut shell = Terminal::shell();
        shell.say("true & true | cat");
        shell.until(None, &[]);
        // What a program started is its own.
        shell.say("exec perl -e 'if (!fork) { exec \"sleep\", \"1021\" } sleep 1000'");
        let end = Instant::now() + Duration::from_secs(20);
        while !matches!(system::look(shell.pid as u64), Look::At(at) if at.argv[0].contains("perl")) || children(shell.pid as u64).unwrap().is_empty() {
            assert!(Instant::now() < end);
            std::thread::sleep(Duration::from_millis(20));
        }
        assert_eq!(shell.read(None), []);
        let pid = shell.pid as u64;
        shell.close();
        assert_eq!(read(pid, None), None);
        assert_eq!(read(u64::MAX, None), None);
        // The first process belongs to somebody else: it is there all the same.
        assert!(!matches!(system::look(1), Look::Gone));
    }
}
