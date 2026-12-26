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
/// How long a file of a version that held no lock may still be in use.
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
        let path = folder.join(format!("{PREFIX}{}-{stamp}-{}.{extension}", std::process::id(), LAST.fetch_add(1, Ordering::Relaxed)));
        let mut options = std::fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
        let file = options.open(&path)?;
        // Some file systems have no locks: then only a start of Herdr can take it away.
        let _ = file.try_lock_shared();
        // From here on it goes with this value, also when the write fails.
        let mut pasted = Pasted { path, held: None };
        pasted.held.insert(file).write_all(bytes)?;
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
        if file.try_lock().is_ok() && (locks || old()) {
            drop(file);
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

/// Whether Herdr made a file of this name, and if so whether it locks it:
/// `herdr-paste-<process>-<time>-<n>.png`, or `herdr-paste-<time>.png` before that.
fn made_here(name: &str) -> Option<bool> {
    let (stem, extension) = name.strip_prefix(PREFIX)?.rsplit_once('.')?;
    let numbers: Vec<&str> = stem.split('-').collect();
    let plain = numbers.iter().all(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()));
    let known = ["png", "jpg", "gif", "webp", "svg"].contains(&extension);
    match numbers.len() {
        3 if plain && known => Some(true),
        1 if plain && known => Some(false),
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
        let maybe_in_use = file("herdr-paste-1798314406963119634.png", 0);
        let not_ours = [file("herdr-paste-notes.png", 9), file("herdr-paste-1-2.png", 9), file("herdr-paste-17983.txt", 9), file("my-herdr-paste-1.png", 9)];
        clear_old_in(&folder);
        assert!(!left_behind.exists() && !older_version.exists());
        assert!(held.path().exists() && maybe_in_use.exists());
        assert!(not_ours.iter().all(|path| path.exists()), "{not_ours:?}");
        drop(held);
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
