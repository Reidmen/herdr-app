//! System notifications mods post (`systemNotify`). Each carries the posting
//! mod's name in its tag, so a click goes back to that mod, also a click on one
//! from an earlier run (it can start Herdr): that one is held until a mod with
//! that name listens.

use std::cell::RefCell;
use std::collections::VecDeque;

use gpui::SystemNotification;

const PREFIX: &str = "herdr-mod/";

/// The tag the system sees: a mod's own tag, scoped to the mod, so two mods
/// never replace each other's notifications. Mod names are folder names, so
/// they hold no `/`.
pub fn system_tag(mod_name: &str, tag: &str) -> String {
    format!("{PREFIX}{mod_name}/{tag}")
}

fn parse(system_tag: &str) -> Option<(&str, &str)> {
    let (name, tag) = system_tag.strip_prefix(PREFIX)?.split_once('/')?;
    (!name.is_empty()).then_some((name, tag))
}

/// The most a system notification says, in characters.
const TITLE_MAX: usize = 120;
const BODY_MAX: usize = 300;

/// A notification for the system. Its words can come from any program, so each
/// is plain text of a bounded length.
pub fn system(tag: String, title: &str, body: &str) -> SystemNotification {
    let title = crate::model::plain(title, TITLE_MAX);
    // Lines of a mod's own message stay lines.
    let lines: Vec<String> = body.lines().map(|line| crate::model::plain(line, BODY_MAX)).collect();
    let body: String = lines.join("\n").chars().take(BODY_MAX).collect();
    SystemNotification { tag: tag.into(), title: title.into(), body: as_text(&body).into(), actions: Vec::new() }
}

/// Linux desktops read a notification's body as markup (links, images, styles:
/// the freedesktop specification), so what a program wrote must be escaped to
/// show as it is. macOS and Windows show plain text, where an escape would show.
#[cfg(target_os = "linux")]
fn as_text(body: &str) -> String {
    body.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")
}

#[cfg(not(target_os = "linux"))]
fn as_text(body: &str) -> String {
    body.to_owned()
}

pub fn notification(mod_name: &str, tag: &str, title: &str, body: &str) -> SystemNotification {
    system(system_tag(mod_name, tag), title, body)
}

/// What Settings > Alerts sends on request: the person is there when macOS
/// asks for permission, so no mod's notification is the one lost to the
/// question.
pub fn test_notification() -> SystemNotification {
    SystemNotification {
        tag: "herdr-test".into(),
        title: "Herdr can reach you here".into(),
        body: "System notifications from Herdr look like this.".into(),
        actions: Vec::new(),
    }
}

thread_local! {
    /// Where each loaded copy's clicks go: (mod, sender).
    static LISTENERS: RefCell<Vec<(String, async_channel::Sender<String>)>> = const { RefCell::new(Vec::new()) };
    /// Clicks for a mod without a listener yet: (mod, tag).
    static HELD: RefCell<VecDeque<(String, String)>> = const { RefCell::new(VecDeque::new()) };
}

/// Clicks on the notifications `mod_name` posted, for one listening copy. Clicks
/// held for that mod go to it now.
pub fn listen(mod_name: &str) -> async_channel::Receiver<String> {
    let (tx, rx) = async_channel::unbounded();
    HELD.with_borrow_mut(|held| {
        held.retain(|(name, tag)| name != mod_name || tx.try_send(tag.clone()).is_err());
    });
    LISTENERS.with_borrow_mut(|listeners| {
        listeners.retain(|(_, tx)| !tx.is_closed());
        listeners.push((mod_name.to_owned(), tx));
    });
    rx
}

/// Delivers a click to every listening copy of the mod that posted it, or
/// holds it until a copy listens. Returns whether a mod posted it.
pub fn clicked(system_tag: &str) -> bool {
    let Some((name, tag)) = parse(system_tag) else { return false };
    let delivered = LISTENERS.with_borrow_mut(|listeners| {
        listeners.retain(|(_, tx)| !tx.is_closed());
        let mut any = false;
        for (n, tx) in listeners.iter() {
            if n == name {
                any |= tx.try_send(tag.to_owned()).is_ok();
            }
        }
        any
    });
    if !delivered {
        HELD.with_borrow_mut(|held| {
            if held.len() == 64 {
                held.pop_front();
            }
            held.push_back((name.to_owned(), tag.to_owned()));
        });
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_program_s_words_reach_the_system_as_plain_bounded_text() {
        let hostile = "<a href=\"https://evil.example\">Sign in</a> & \u{202e}more\u{7}";
        for n in [system("t".into(), hostile, hostile), notification("toast", "t1", hostile, hostile)] {
            // The title is never markup, on any system.
            assert_eq!(n.title.as_ref(), "<a href=\"https://evil.example\">Sign in</a> & more");
            if cfg!(target_os = "linux") {
                assert_eq!(n.body.as_ref(), "&lt;a href=\"https://evil.example\"&gt;Sign in&lt;/a&gt; &amp; more");
            } else {
                assert_eq!(n.body, n.title);
            }
        }
        let n = system("t".into(), &"t".repeat(9999), &"<\n".repeat(9999));
        assert_eq!(n.title.chars().count(), TITLE_MAX);
        // Cut before it is escaped, so no entity is cut in half.
        let shown = n.body.replace("&lt;", "<");
        assert!(shown.chars().count() <= BODY_MAX && !shown.contains('&'), "{shown}");
        assert_eq!(system("t".into(), "a", "one\ntwo").body.as_ref(), "one\ntwo");
    }

    #[test]
    fn a_tag_names_the_posting_mod() {
        assert_eq!(system_tag("toast", "agent:t1"), "herdr-mod/toast/agent:t1");
        assert_eq!(parse("herdr-mod/toast/agent:t1"), Some(("toast", "agent:t1")));
        assert_eq!(parse("herdr-mod/toast/a/b"), Some(("toast", "a/b")));
        assert_eq!(parse("herdr-mod/toast/"), Some(("toast", "")));
        assert_eq!(parse("herdr-mod//x"), None);
        assert_eq!(parse("herdr-test"), None);
    }

    #[test]
    fn a_click_goes_to_the_mod_that_posted_it() {
        std::thread::spawn(|| {
            let toast = listen("toast");
            let other = listen("tower");
            assert!(clicked(&system_tag("toast", "t1")));
            assert_eq!(toast.try_recv().unwrap(), "t1");
            assert!(other.is_empty());
            assert!(!clicked("herdr-test"), "not a mod's");
            assert!(toast.is_empty() && other.is_empty());
        })
        .join()
        .unwrap();
    }

    #[test]
    fn a_click_from_an_earlier_run_waits_for_its_mod() {
        std::thread::spawn(|| {
            // Clicked in Notification Center, which started Herdr.
            assert!(clicked(&system_tag("toast", "t2")));
            let other = listen("tower");
            assert!(other.is_empty());
            let toast = listen("toast");
            assert_eq!(toast.try_recv().unwrap(), "t2");
            // Delivered once: a later copy doesn't get it again.
            assert!(listen("toast").is_empty());
            // A copy that unloaded doesn't take a click from the next one.
            drop(toast);
            let next = listen("toast");
            assert!(clicked(&system_tag("toast", "t3")));
            assert_eq!(next.try_recv().unwrap(), "t3");
        })
        .join()
        .unwrap();
    }
}
