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
    /// It, or what runs with it, is an agent, an editor or a pager (`git commit`'s vi).
    pub held: bool,
}

/// What was read of a terminal.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Found {
    pub jobs: Vec<Job>,
    /// What the core still names as in front has ended.
    pub over: bool,
    /// What runs with it is an agent, an editor or a pager.
    pub held: bool,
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
    let Look::At(own) = system::look(pid) else { return None };
    let told = told.unwrap_or(pid);
    let (group, over) = match system::look(told) {
        Look::At(at) => (at.group, at.over),
        // The one that led its group.
        Look::Hidden => (told, false),
        Look::Gone => (told, true),
    };
    // The core tells of a change a moment later: what has the foreground by now is
    // a job like any other, but the shells above it are none.
    let mut line = above(told, pid);
    if let Some(front) = own.front { line.extend(above(front, pid)); }
    line.extend([pid, told]);
    line.sort_unstable();
    line.dedup();
    let mut jobs = Vec::new();
    for &shell in &line {
        // Only a shell has jobs: what a program started is its own.
        if !matches!(system::look(shell), Look::At(at) if is_shell(&at.argv)) { continue; }
        for child in system::children(shell)? {
            if line.contains(&child) { continue; }
            match system::look(child) {
                Look::Gone => {}
                Look::Hidden => jobs.push(Job { pid: child, argv: Vec::new(), behind: true, group: child, held: false }),
                Look::At(at) if at.over || at.session.is_some() && own.session.is_some() && at.session != own.session => {}
                Look::At(at) => jobs.push(Job { pid: child, behind: at.group != group, group: at.group, held: crate::programs::held(&at.argv) || held(at.group), argv: at.argv }),
            }
        }
    }
    jobs.sort_by_key(|job| job.pid);
    jobs.dedup_by_key(|job| job.pid);
    Some(Found { jobs, over, held: held(group) })
}

/// Whether an agent, an editor or a pager is in this process group. One that reads
/// keys has to be in the group in front, whatever started it.
fn held(group: u64) -> bool {
    system::group(group).into_iter().any(|pid| matches!(system::look(pid), Look::At(at) if !at.over && crate::programs::held(&at.argv)))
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

#[cfg(target_os = "linux")]
mod system {
    use super::{Look, Process, unseen};

    pub fn look(pid: u64) -> Look {
        stat(pid).map_or_else(|| unseen(pid), Look::At)
    }

    pub fn children(pid: u64) -> Option<Vec<u64>> {
        // The whole table: kernels can be built without the lists of children.
        let number = |entry: std::fs::DirEntry| entry.file_name().to_str().and_then(|name| name.parse::<u64>().ok());
        let mut found: Vec<u64> = std::fs::read_dir("/proc").ok()?.flatten().filter_map(number)
            .filter(|child| parent(*child) == Some(pid)).collect();
        // Those lists also name what a `/proc` mounted with `hidepid` leaves out.
        for thread in std::fs::read_dir(format!("/proc/{pid}/task")).ok()?.flatten().filter_map(number) {
            let list = std::fs::read_to_string(format!("/proc/{pid}/task/{thread}/children")).unwrap_or_default();
            found.extend(list.split_whitespace().filter_map(|child| child.parse::<u64>().ok()));
        }
        found.sort_unstable();
        found.dedup();
        Some(found)
    }

    pub fn group(group: u64) -> Vec<u64> {
        let number = |entry: std::fs::DirEntry| entry.file_name().to_str().and_then(|name| name.parse::<u64>().ok());
        std::fs::read_dir("/proc").into_iter().flatten().flatten().filter_map(number)
            .filter(|pid| line(*pid).and_then(|(_, rest)| rest.get(2)?.parse().ok()) == Some(group)).collect()
    }

    /// The name, and the fields after it.
    fn line(pid: u64) -> Option<(String, Vec<String>)> {
        let line = std::fs::read(format!("/proc/{pid}/stat")).ok()?;
        let line = String::from_utf8_lossy(&line);
        // The name is in brackets and may hold any character, brackets too.
        let (name, rest) = line.split_once('(')?.1.rsplit_once(')')?;
        Some((name.to_owned(), rest.split_whitespace().map(str::to_owned).collect()))
    }

    fn parent(pid: u64) -> Option<u64> {
        line(pid)?.1.get(1)?.parse().ok()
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
    use super::{Look, Process, unseen};

    pub fn look(pid: u64) -> Look {
        let Some(at) = i32::try_from(pid).ok().filter(|pid| *pid > 0).and_then(info) else { return unseen(pid) };
        let words = |bytes: &[libc::c_char]| String::from_utf8_lossy(&bytes.iter().take_while(|b| **b != 0).map(|b| *b as u8).collect::<Vec<u8>>()).into_owned();
        let name = Some(words(&at.pbi_name)).filter(|name| !name.is_empty()).unwrap_or_else(|| words(&at.pbi_comm));
        let session = unsafe { libc::getsid(pid as libc::pid_t) };
        Look::At(Process {
            argv: vec![name],
            over: at.pbi_status == libc::SZOMB,
            parent: at.pbi_ppid.into(),
            group: at.pbi_pgid.into(),
            session: u64::try_from(session).ok(),
            front: Some(u64::from(at.e_tpgid)).filter(|front| (1..=i32::MAX as u64).contains(front)),
        })
    }

    /// `PROC_PGRP_ONLY` of `sys/proc_info.h`.
    const IN_GROUP: u32 = 2;

    pub fn group(group: u64) -> Vec<u64> {
        let Ok(group) = u32::try_from(group) else { return Vec::new() };
        let mut pids = vec![0 as libc::pid_t; 1024];
        // This one says how many bytes it filled.
        let bytes = unsafe { libc::proc_listpids(IN_GROUP, group, pids.as_mut_ptr().cast(), std::mem::size_of_val(pids.as_slice()) as i32) };
        pids.truncate(usize::try_from(bytes).unwrap_or(0) / std::mem::size_of::<libc::pid_t>());
        pids.into_iter().filter_map(|pid| u64::try_from(pid).ok()).filter(|pid| *pid > 0).collect()
    }

    pub fn children(pid: u64) -> Option<Vec<u64>> {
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
            Some((_, parent, name)) => Look::At(Process { argv: vec![name], over: false, parent, group: pid, session: None, front: None }),
            None => Look::Gone,
        }
    }

    pub fn children(pid: u64) -> Option<Vec<u64>> {
        // A console's own host isn't something the shell runs.
        Some(table()?.into_iter().filter(|(at, parent, name)| *parent == pid && *at != pid && !name.eq_ignore_ascii_case("conhost.exe")).map(|(at, ..)| at).collect())
    }

    pub fn group(group: u64) -> Vec<u64> { vec![group] }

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
    pub fn children(_pid: u64) -> Option<Vec<u64>> { None }
    pub fn group(_group: u64) -> Vec<u64> { Vec::new() }
}

#[cfg(all(test, unix))]
pub(crate) mod tests {
    use super::{Job, Look, read, system};
    use std::io::{Read as _, Write as _};
    use std::time::{Duration, Instant};

    /// An interactive shell in a terminal of its own, as the core starts one.
    pub(crate) struct Terminal { master: std::fs::File, pid: libc::pid_t }

    impl Terminal {
        fn new(argv: &[&str]) -> Self {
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
            let mut out = master.try_clone().unwrap();
            std::thread::spawn(move || { let mut buf = [0; 4096]; while out.read(&mut buf).is_ok_and(|n| n > 0) {} });
            Self { master, pid }
        }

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
        assert!(system::children(shell.pid as u64).unwrap().contains(&apart));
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
        // As `git commit` has its editor: with it in front, and named by neither.
        shell.say("bash -c '(exec -a vi perl -e \"sleep 100\"); true' -- commit");
        let end = Instant::now() + Duration::from_secs(20);
        loop {
            let front = shell.front().filter(|(_, argv, _)| argv.last().is_some_and(|word| word == "commit"));
            if front.is_some_and(|(pid, _, own)| read(own, Some(pid)).unwrap().held) { break; }
            assert!(Instant::now() < end, "{:?}", shell.front());
            std::thread::sleep(Duration::from_millis(20));
        }
        // Not told yet, it is one of the shell's jobs.
        assert!(shell.read(None).iter().all(|job| job.held && job.behind));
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
        while !matches!(system::look(shell.pid as u64), Look::At(at) if at.argv[0].contains("perl")) || system::children(shell.pid as u64).unwrap().is_empty() {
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
