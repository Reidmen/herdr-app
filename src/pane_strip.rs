//! What a pane says in a line under its terminal: how to answer an agent that
//! is asking, or that its machine is away and since when. The line never types
//! anything, and names only keys that go to the program exactly as written.

use crate::model::Kind;
use crate::settings::{color, z};
use gpui::prelude::*;
use gpui::{AnyElement, FontWeight, MouseButton, Pixels, div, svg};

/// The line's height as designed, at zoom 1.
const HEIGHT: f32 = 32.0;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Line {
    /// Answered by typing in this terminal.
    Asking(Kind),
    /// Its machine can't be reached, so the screen is the last one it sent.
    Away { machine: String, state: AwayState, since_ms: u64 },
}

/// Why a machine is away, in the words its rows use.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AwayState {
    Offline,
    Reconnecting,
    KeyRefused,
}

impl AwayState {
    /// From `machine.list`'s state; None while it is connected.
    pub fn of(state: &str) -> Option<AwayState> {
        match state {
            "connected" => None,
            "connecting" => Some(AwayState::Reconnecting),
            "needs_login" => Some(AwayState::KeyRefused),
            _ => Some(AwayState::Offline),
        }
    }

    fn word(self) -> &'static str {
        match self {
            AwayState::Offline => "Offline",
            AwayState::Reconnecting => "Reconnecting",
            AwayState::KeyRefused => "Key refused",
        }
    }

    fn icon(self) -> &'static str {
        match self {
            AwayState::Offline => "mods/workspace-chrome/wifi-off.svg",
            AwayState::Reconnecting => "mods/workspace-chrome/refresh-cw.svg",
            AwayState::KeyRefused => "mods/workspace-chrome/lock.svg",
        }
    }
}

/// A stretch of the line: words, or a key drawn as its cap.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Part {
    Text(String),
    Key(&'static str),
}

pub fn parts(line: &Line) -> Vec<Part> {
    let text = |t: &str| Part::Text(t.to_owned());
    match line {
        Line::Asking(Kind::Permission) => vec![text("Type"), Part::Key("1"), Part::Key("Enter"), text("or"), Part::Key("Esc"), text("here to answer.")],
        Line::Asking(Kind::Question) => vec![text("Type your answer here.")],
        Line::Asking(Kind::SignIn) => {
            // The modifier that opens a link in a terminal here.
            let open = if cfg!(target_os = "macos") { "Cmd+click" } else { "Ctrl+click" };
            vec![Part::Text(format!("{open} the link, then paste the code."))]
        }
        Line::Asking(Kind::NeedsYou) => vec![text("No reason sent. Read the pane.")],
        // An error asks nothing.
        Line::Asking(Kind::Error) => Vec::new(),
        Line::Away { machine, state, since_ms } => vec![Part::Text(format!(
            "{} \u{b7} {machine} since {} \u{b7} last screen kept",
            state.word(),
            clock(*since_ms)
        ))],
    }
}

/// The time of day here, as `09:12`.
pub fn clock(ms: u64) -> String {
    let seconds = (ms / 1000) as libc::time_t;
    let mut time: libc::tm = unsafe { std::mem::zeroed() };
    #[cfg(unix)]
    unsafe {
        libc::localtime_r(&seconds, &mut time);
    }
    #[cfg(windows)]
    unsafe {
        libc::localtime_s(&mut time, &seconds);
    }
    format!("{:02}:{:02}", time.tm_hour, time.tm_min)
}

pub fn height() -> Pixels {
    z(HEIGHT)
}

pub fn render(line: &Line) -> AnyElement {
    let icon = match line {
        Line::Away { state, .. } => Some(state.icon()),
        Line::Asking(_) => None,
    };
    bar()
        .debug_selector(|| "pane-line".to_owned())
        .when_some(icon, |d, path| d.child(svg().path(path).flex_none().size(z(14.0)).text_color(color("muted"))))
        .children(parts(line).into_iter().map(|part| match part {
            Part::Text(text) => div().min_w_0().truncate().child(text).into_any_element(),
            Part::Key(key) => div()
                .flex_none()
                .px(z(6.0))
                .rounded(z(6.0))
                .border_1()
                .border_color(color("border"))
                .bg(color("raised"))
                .text_color(color("foreground"))
                .text_size(z(11.0))
                .font_weight(FontWeight::SEMIBOLD)
                .child(key)
                .into_any_element(),
        }))
        .into_any_element()
}

/// The row both this line and an upload's state are written in. A click on it
/// is not a click in the terminal.
pub fn bar() -> gpui::Div {
    div()
        .flex()
        .flex_none()
        .items_center()
        .gap(z(6.0))
        .h(height())
        .w_full()
        .px(z(12.0))
        .overflow_hidden()
        .whitespace_nowrap()
        .text_size(z(12.0))
        .text_color(color("muted"))
        .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(line: &Line) -> String {
        parts(line).iter().map(|p| match p {
            Part::Text(t) => t.clone(),
            Part::Key(k) => format!("[{k}]"),
        }).collect::<Vec<_>>().join(" ")
    }

    #[test]
    fn each_request_says_how_to_answer_it_in_the_terminal() {
        assert_eq!(read(&Line::Asking(Kind::Permission)), "Type [1] [Enter] or [Esc] here to answer.");
        assert_eq!(read(&Line::Asking(Kind::Question)), "Type your answer here.");
        assert!(read(&Line::Asking(Kind::SignIn)).ends_with("+click the link, then paste the code."));
        assert_eq!(read(&Line::Asking(Kind::NeedsYou)), "No reason sent. Read the pane.");
        assert_eq!(read(&Line::Asking(Kind::Error)), "");
        // Keys are named as keys: nothing claims what they will answer.
        for kind in [Kind::Permission, Kind::Question, Kind::SignIn, Kind::NeedsYou] {
            let line = read(&Line::Asking(kind));
            assert!(!line.contains("Yes") && !line.contains("No ,") && !line.contains("Allow"), "{line}");
        }
    }

    #[test]
    fn an_away_machine_says_since_when_the_screen_is_old() {
        let since = 1_700_000_000_000;
        let line = Line::Away { machine: "vps".into(), state: AwayState::Offline, since_ms: since };
        let at = clock(since);
        assert_eq!(read(&line), format!("Offline \u{b7} vps since {at} \u{b7} last screen kept"));
        assert!(at.len() == 5 && at.as_bytes()[2] == b':', "{at}");
        // A minute later reads a minute later.
        assert_ne!(clock(since + 60_000), at);
        assert_eq!(AwayState::of("connected"), None);
        assert_eq!(AwayState::of("connecting"), Some(AwayState::Reconnecting));
        assert_eq!(AwayState::of("needs_login"), Some(AwayState::KeyRefused));
        assert_eq!(AwayState::of("unreachable"), Some(AwayState::Offline));
    }
}
