//! What a pane says in a line under its terminal: how to answer an agent that
//! is asking. The line never types anything, and names only keys that go to
//! the program exactly as written.

use crate::model::Kind;
use crate::settings::{color, z};
use gpui::prelude::*;
use gpui::{AnyElement, FontWeight, MouseButton, Pixels, div};

/// The line's height as designed, at zoom 1.
const HEIGHT: f32 = 32.0;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Line {
    /// Answered by typing in this terminal.
    Asking(Kind),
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
    }
}

pub fn height() -> Pixels {
    z(HEIGHT)
}

pub fn render(line: &Line) -> AnyElement {
    bar()
        .debug_selector(|| "pane-line".to_owned())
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
}
