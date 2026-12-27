//! The clipboard's image as a file, for sending to another machine. It can be
//! a private screenshot, so only this user can read it, and it is gone with
//! the last thing that needs it: the send, a retry, or the pane.

use std::fs::File;
use std::io::Write as _;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

const PREFIX: &str = "herdr-paste-";
/// After the prefix while a file is being written, and for good where it can't be locked.
const UNFINISHED: &str = "new-";
/// How long a file without a lock may still be in use.
const UNLOCKED: Duration = Duration::from_secs(24 * 60 * 60);

pub(super) struct Pasted {
    path: PathBuf,
    /// Held while the file is needed, so another running Herdr leaves it alone.
    /// Shared: on Windows an exclusive lock would keep `hc put` from reading it.
    held: Option<File>,
}

impl Pasted {
    pub(super) fn new(bytes: &[u8], extension: &str) -> std::io::Result<Arc<Pasted>> {
        Self::new_in(&std::env::temp_dir(), bytes, extension)
    }

    fn new_in(folder: &Path, bytes: &[u8], extension: &str) -> std::io::Result<Arc<Pasted>> {
        static LAST: AtomicU64 = AtomicU64::new(0);
        let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_nanos();
        let name = format!("{}-{stamp}-{}.{extension}", std::process::id(), LAST.fetch_add(1, Ordering::Relaxed));
        // Until it is locked it has a name no start of Herdr takes for one left behind.
        let path = folder.join(format!("{PREFIX}{UNFINISHED}{name}"));
        let mut options = std::fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
        let file = options.open(&path)?;
        // From here on it goes with this value, also when the write fails.
        let mut pasted = Pasted { path, held: None };
        let file = pasted.held.insert(file);
        // Written before it is locked: on Windows a shared lock keeps everyone
        // from writing, the one who holds it too.
        file.write_all(bytes)?;
        // Some file systems have no locks, and then it keeps the first name. The
        // lock is the open file's, so it stays through the new name.
        let finished = folder.join(format!("{PREFIX}{name}"));
        if file.try_lock_shared().is_ok() && std::fs::rename(&pasted.path, &finished).is_ok() {
            pasted.path = finished;
        }
        Ok(Arc::new(pasted))
    }

    pub(super) fn path(&self) -> &Path {
        &self.path
    }
}

impl Drop for Pasted {
    fn drop(&mut self) {
        self.held = None;
        let _ = std::fs::remove_file(&self.path);
    }
}

/// Removes what a Herdr that crashed or was killed left behind. A file another
/// running Herdr holds stays, and so does everything Herdr didn't make.
pub fn clear_old() {
    clear_old_in(&std::env::temp_dir());
}

fn clear_old_in(folder: &Path) {
    for entry in std::fs::read_dir(folder).into_iter().flatten().flatten() {
        let name = entry.file_name();
        let Some(locks) = name.to_str().and_then(made_here) else { continue };
        // Not followed: a link of that name is nothing of ours.
        if !entry.file_type().is_ok_and(|t| t.is_file()) {
            continue;
        }
        // Another person's can't be opened, so it is left alone.
        let Ok(file) = File::options().write(true).open(entry.path()) else { continue };
        let old = || file.metadata().and_then(|m| m.modified()).ok().and_then(|at| at.elapsed().ok()).is_some_and(|age| age > UNLOCKED);
        // The age first: on Windows even a lock held for a moment fails the write of another Herdr.
        if (locks || old()) && file.try_lock().is_ok() {
            drop(file);
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

/// Whether Herdr made a file of this name, and if so whether it locks it:
/// `herdr-paste-<process>-<time>-<n>.png`, with `new-` before the process until
/// it is locked, or `herdr-paste-<time>.png` in versions before that.
fn made_here(name: &str) -> Option<bool> {
    let (stem, extension) = name.strip_prefix(PREFIX)?.rsplit_once('.')?;
    let (stem, unfinished) = stem.strip_prefix(UNFINISHED).map_or((stem, false), |stem| (stem, true));
    let numbers: Vec<&str> = stem.split('-').collect();
    let plain = numbers.iter().all(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()));
    let known = ["png", "jpg", "gif", "webp", "svg"].contains(&extension);
    match numbers.len() {
        3 if plain && known => Some(!unfinished),
        1 if plain && known && !unfinished => Some(false),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder(name: &str) -> PathBuf {
        let folder = crate::test_tmp().join(format!("herdr-pasted-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&folder);
        std::fs::create_dir_all(&folder).unwrap();
        folder
    }

    #[test]
    fn a_pasted_image_is_private_and_goes_with_its_last_owner() {
        let folder = folder("owner");
        let pasted = Pasted::new_in(&folder, b"png", "png").unwrap();
        let path = pasted.path().to_owned();
        assert_eq!(std::fs::read(&path).unwrap(), b"png");
        #[cfg(unix)]
        assert_eq!(std::os::unix::fs::PermissionsExt::mode(&std::fs::metadata(&path).unwrap().permissions()) & 0o777, 0o600);
        let sending = pasted.clone();
        drop(pasted);
        assert!(path.exists(), "still being sent");
        drop(sending);
        assert!(!path.exists());
        std::fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn a_start_clears_only_what_no_running_herdr_holds() {
        let folder = folder("clear");
        let held = Pasted::new_in(&folder, b"another window's", "png").unwrap();
        let file = |name: &str, days: u64| {
            let path = folder.join(name);
            let file = File::create(&path).unwrap();
            file.set_modified(std::time::SystemTime::now() - Duration::from_secs(days * 24 * 60 * 60 + 60)).unwrap();
            path
        };
        let left_behind = file("herdr-paste-4000000-1798307200607835085-0.png", 0);
        let older_version = file("herdr-paste-1798307200607835085.jpg", 2);
        // An older version may be running, and it holds no lock.
        let maybe_in_use = [file("herdr-paste-1798314406963119634.png", 0), file("herdr-paste-new-4000000-1798307200607835085-1.png", 0)];
        let never_finished = file("herdr-paste-new-4000000-1798307200607835085-2.png", 2);
        let not_ours = [file("herdr-paste-notes.png", 9), file("herdr-paste-1-2.png", 9), file("herdr-paste-new-1.png", 9), file("herdr-paste-17983.txt", 9), file("my-herdr-paste-1.png", 9)];
        clear_old_in(&folder);
        assert!(!left_behind.exists() && !older_version.exists() && !never_finished.exists());
        assert!(held.path().exists() && maybe_in_use.iter().all(|path| path.exists()));
        assert!(not_ours.iter().all(|path| path.exists()), "{not_ours:?}");
        drop(held);
        std::fs::remove_dir_all(folder).unwrap();
    }

    /// Another Herdr starts again and again while images are pasted here: none
    /// is taken away or cut short between being made and being held.
    #[test]
    fn a_start_never_takes_an_image_that_is_being_written() {
        let folder = folder("race");
        let done = std::sync::atomic::AtomicBool::new(false);
        std::thread::scope(|scope| {
            for _ in 0..3 {
                scope.spawn(|| while !done.load(Ordering::Relaxed) { clear_old_in(&folder) });
            }
            let image = vec![7; 300_000];
            let lost = (0..400).filter(|_| {
                let pasted = Pasted::new_in(&folder, &image, "png");
                !pasted.is_ok_and(|pasted| std::fs::read(pasted.path()).is_ok_and(|read| read == image))
            }).count();
            done.store(true, Ordering::Relaxed);
            assert_eq!(lost, 0);
        });
        assert_eq!(std::fs::read_dir(&folder).unwrap().count(), 0, "each went with its owner");
        std::fs::remove_dir_all(folder).unwrap();
    }

    /// Windows holds everyone to a lock, also the one who took it: the image is
    /// whole all the same, `hc put` can read it, and nobody writes to it.
    #[cfg(windows)]
    #[test]
    fn a_held_image_is_whole_and_readable_and_nobody_writes_to_it() {
        let folder = folder("windows");
        let image: Vec<u8> = (0..200_000u32).map(|n| b'a' + (n % 26) as u8).collect();
        let pasted = Pasted::new_in(&folder, &image, "png").unwrap();
        let name = pasted.path().file_name().unwrap().to_str().unwrap();
        assert_eq!(made_here(name), Some(true), "locked, and under its last name: {name}");
        let other = std::process::Command::new("cmd").arg("/C").arg("type").arg(pasted.path()).output().unwrap();
        assert!(other.status.success() && other.stdout == image, "another program reads it whole");
        let mut second = File::options().write(true).open(pasted.path()).unwrap();
        assert!(second.write_all(b"x").is_err(), "the lock is on");
        drop(second);
        clear_old_in(&folder);
        assert_eq!(std::fs::read(pasted.path()).unwrap(), image);
        drop(pasted);
        assert_eq!(std::fs::read_dir(&folder).unwrap().count(), 0);
        std::fs::remove_dir_all(folder).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn a_link_with_our_name_is_not_followed_or_removed() {
        let folder = folder("link");
        let target = folder.join("precious");
        std::fs::write(&target, b"keep").unwrap();
        let link = folder.join("herdr-paste-1-2-3.png");
        std::os::unix::fs::symlink(&target, &link).unwrap();
        clear_old_in(&folder);
        assert!(link.is_symlink() && target.exists());
        std::fs::remove_dir_all(folder).unwrap();
    }
}
