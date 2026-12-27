//! A note a mod leaves over the bottom of a pane: what became of something the
//! person did there ("Still working"), and one way on. Herdr draws it, since a
//! mod can't draw over a terminal, and takes it down when it is no longer true:
//! when the terminal's state changes, its time is over or its mod is gone.

use crate::settings::{color, z};
use crate::ui;
use gpui::prelude::*;
use gpui::{AnyElement, App, ClickEvent, FontWeight, MouseButton, SharedString, Window, div, px, svg};
use serde_json::Value;
use std::collections::HashMap;
use std::time::Duration;

/// Everything a pane is told to say. Colors are theme names, icons drawings' paths.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Note {
    pub text: SharedString,
    /// Counted from here (ms since the epoch) in place of the text.
    pub since: Option<u64>,
    pub icon: SharedString,
    pub color: String,
    pub spin: bool,
    /// Its icon and word.
    pub action: Option<(SharedString, SharedString)>,
}

/// The longest a note stays.
const LONGEST: u64 = 60_000;

impl Note {
    /// From what a mod passed `paneNote`, with how long it may stay.
    pub fn parse(v: &Value) -> Result<(Note, Duration), String> {
        let word = |v: &Value, key: &str| v.get(key).and_then(Value::as_str).filter(|s| !s.is_empty()).map(str::to_owned);
        let since = v.get("since").and_then(Value::as_f64).filter(|ms| *ms > 0.0).map(|ms| ms as u64);
        let text = word(v, "text").or(since.map(|_| String::new())).ok_or("paneNote needs a text, or a time to count from")?;
        let icon = word(v, "icon").ok_or("paneNote needs an icon")?;
        let action = match v.get("action").filter(|a| !a.is_null()) {
            Some(a) => Some((word(a, "icon").ok_or("a note's action needs an icon")?.into(), word(a, "label").ok_or("a note's action needs a label")?.into())),
            None => None,
        };
        let ms = v.get("ms").and_then(Value::as_f64).unwrap_or(10_000.0).clamp(0.0, LONGEST as f64);
        let note = Note {
            text: text.into(),
            since,
            icon: icon.into(),
            color: word(v, "color").unwrap_or_else(|| "muted".into()),
            spin: v.get("spin").and_then(Value::as_bool).unwrap_or(false),
            action,
        };
        Ok((note, Duration::from_millis(ms as u64)))
    }
}

/// How long a turn has run, as the rows write it: 1:02, 1:02:03.
pub fn elapsed(ms: u64) -> String {
    let s = ms / 1000;
    let (h, m, s) = (s / 3600, s / 60 % 60, s % 60);
    if h > 0 { format!("{h}:{m:02}:{s:02}") } else { format!("{m}:{s:02}") }
}

struct Held {
    id: u64,
    note: Note,
    /// The terminal's state when the note was left: it is about that one.
    state: Value,
    /// Dropped unanswered when the note goes any other way than by a press.
    pressed: async_channel::Sender<()>,
}

/// The notes over this window's panes, by terminal.
#[derive(Default)]
pub struct Notes {
    held: HashMap<String, Held>,
    last: u64,
}

/// What a note is about: the state the terminal reports and its turn.
fn state(record: Option<&Value>) -> Value {
    record.map_or(Value::Null, |r| serde_json::json!([r["status"], r["turn"]]))
}

impl Notes {
    pub fn of(&self, terminal: &str) -> Option<&Note> {
        self.held.get(terminal).map(|held| &held.note)
    }

    /// Leaves a note in place of the terminal's last one, and returns its number.
    pub fn leave(&mut self, terminal: &str, note: Note, record: Option<&Value>, pressed: async_channel::Sender<()>) -> u64 {
        self.last += 1;
        self.held.insert(terminal.to_owned(), Held { id: self.last, note, state: state(record), pressed });
        self.last
    }

    /// Whether note `id` is up and counts.
    pub fn counts(&self, terminal: &str, id: u64) -> bool {
        self.held.get(terminal).is_some_and(|held| held.id == id && held.note.since.is_some())
    }

    pub fn take_down(&mut self, terminal: &str) {
        self.held.remove(terminal);
    }

    /// Note `id`'s time is over; a later one stays.
    pub fn expire(&mut self, terminal: &str, id: u64) {
        self.held.retain(|at, held| at != terminal || held.id != id);
    }

    /// The person pressed the action: the mod that left the note hears it once.
    pub fn press(&mut self, terminal: &str) {
        if let Some(held) = self.held.remove(terminal) {
            let _ = held.pressed.try_send(());
        }
    }

    /// Drops the notes that are no longer true of the terminals as listed.
    pub fn settle(&mut self, live: &HashMap<String, Value>, away: impl Fn(&str) -> bool) {
        self.held.retain(|terminal, held| !held.pressed.is_closed() && !away(terminal) && live.get(terminal).is_some_and(|r| state(Some(r)) == held.state));
    }
}

/// From the note's lower edge to the pane's.
const BELOW: f32 = 14.0;
/// And to the last line above it.
const ABOVE: f32 = 8.0;
const HEIGHT: f32 = 34.0;
const GLYPH: f32 = 16.0;

/// How much of the terminal's height a note takes, px at zoom 1.
pub const ROOM: f32 = ABOVE + HEIGHT + BELOW;

/// The note, centered over the bottom of the box it is put in, `lift` above its edge.
pub fn render(note: &Note, lift: gpui::Pixels, on_press: impl Fn(&ClickEvent, &mut Window, &mut App) + 'static) -> AnyElement {
    let glyph = svg().path(note.icon.clone()).flex_none().size(z(GLYPH)).text_color(color(&note.color));
    let action = note.action.clone().map(|(icon, label)| {
        ui::reached("pane-note-action", div().id("pane-note-action")
            .relative()
            .flex()
            .flex_none()
            .items_center()
            .h_full()
            .ml(z(14.0))
            .px(z(14.0))
            .gap(z(7.0))
            .cursor_pointer()
            .active(|s| s.opacity(0.7))
            .text_color(color("foreground"))
            .font_weight(FontWeight::SEMIBOLD)
            .aria_label(label.clone())
            .child(div().absolute().left_0().top(z(9.0)).w(px(1.0)).h(z(14.0)).bg(color("float_border")))
            .child(svg().path(icon).flex_none().size(z(GLYPH)).text_color(color("foreground")))
            .child(label), -3.0, HEIGHT / 2.0 - 4.0)
            .on_click(on_press)
    });
    let pill = div()
        .debug_selector(|| "pane-note".to_owned())
        .flex()
        .items_center()
        .min_w_0()
        .h(z(HEIGHT))
        .pl(z(14.0))
        .pr(z(if action.is_some() { 4.0 } else { 18.0 }))
        .rounded(z(HEIGHT / 2.0))
        .border_1()
        .border_color(color("float_border"))
        .bg(color("float"))
        .text_size(z(13.0))
        .text_color(color("muted"))
        .whitespace_nowrap()
        .occlude()
        // A press here is not one in the terminal.
        .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
        .child(if note.spin { crate::ui::spinning(glyph) } else { glyph.into_any_element() })
        .child(div().ml(z(8.0)).min_w_0().truncate().child(match note.since {
            Some(since) => elapsed(crate::model::now_ms().saturating_sub(since)).into(),
            None => note.text.clone(),
        }))
        .children(action);
    let pill = ui::over_terminal(pill);
    div()
        .absolute()
        .left_0()
        .right_0()
        .bottom(lift + z(BELOW))
        .px(z(8.0))
        .flex()
        .justify_center()
        .child(pill)
        .into_any_element()
}

#[cfg(test)]
mod tests {
    use super::*;
    use gpui::{Context, Modifiers, Render, TestAppContext, size};
    use serde_json::json;
    use std::cell::Cell;
    use std::rc::Rc;

    fn still() -> Value {
        json!({ "text": "Still working", "icon": "mods/workspace-chrome/spinner.svg", "color": "working", "spin": true, "ms": 5000,
            "action": { "icon": "mods/workspace-chrome/square.svg", "label": "Send Esc again" } })
    }

    #[test]
    fn a_note_needs_its_words_and_an_icon_for_each() {
        let (note, stays) = Note::parse(&still()).unwrap();
        assert_eq!((note.text.as_ref(), note.color.as_str(), note.spin, stays), ("Still working", "working", true, Duration::from_secs(5)));
        assert_eq!(note.action.unwrap().1.as_ref(), "Send Esc again");
        let (note, stays) = Note::parse(&json!({ "text": "Sent", "icon": "x.svg", "ms": 1e9 })).unwrap();
        assert_eq!((note.color.as_str(), note.spin, note.action, stays), ("muted", false, None, Duration::from_millis(LONGEST)));
        // A turn's time, in place of words.
        let (note, _) = Note::parse(&json!({ "since": 5000, "icon": "x.svg" })).unwrap();
        assert_eq!((note.since, note.text.as_ref()), (Some(5000), ""));
        assert_eq!([0, 62_000, 3_723_000].map(elapsed), ["0:00", "1:02", "1:02:03"]);
        for bad in [json!({}), json!({ "text": "Sent" }), json!({ "text": "Sent", "icon": "x.svg", "action": { "label": "Again" } })] {
            assert!(Note::parse(&bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn a_note_leaves_with_what_it_was_about_and_a_press_is_heard_once() {
        let note = || Note::parse(&still()).unwrap().0;
        let live = |status: &str, turn: u64| HashMap::from([("t1".to_owned(), json!({ "status": status, "turn": turn }))]);
        let working = live("working", 1);
        let leave = |notes: &mut Notes| {
            let (tx, rx) = async_channel::bounded(1);
            (notes.leave("t1", note(), working.get("t1"), tx), rx)
        };
        // The same state keeps it; another state, another turn, a lost machine or an ended terminal don't.
        for (listed, away, stays) in [
            (working.clone(), false, true),
            (live("done", 1), false, false),
            (live("working", 2), false, false),
            (working.clone(), true, false),
            (HashMap::new(), false, false),
        ] {
            let mut notes = Notes::default();
            let (_, rx) = leave(&mut notes);
            notes.settle(&listed, |_| away);
            assert_eq!((notes.of("t1").is_some(), rx.is_closed()), (stays, !stays), "{listed:?} {away}");
        }
        let mut notes = Notes::default();
        let (first, old) = leave(&mut notes);
        let (_, rx) = leave(&mut notes);
        assert!(old.is_closed(), "a new note takes the old one's place");
        notes.expire("t1", first);
        assert!(notes.of("t1").is_some(), "the first one's time says nothing about the second");
        notes.press("t1");
        notes.press("t1");
        assert_eq!((rx.try_recv().is_ok(), rx.try_recv().is_ok(), notes.of("t1")), (true, false, None));
        // Its mod is gone: nobody would hear a press.
        let (_, rx) = leave(&mut notes);
        drop(rx);
        notes.settle(&working, |_| false);
        assert_eq!(notes.of("t1"), None);
    }

    struct Pane(Rc<Cell<usize>>, gpui::Pixels);

    impl Render for Pane {
        fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
            let pressed = self.0.clone();
            let note = Note::parse(&still()).unwrap().0;
            div().relative().w(self.1).h(px(300.0)).child(render(&note, px(0.0), move |_, _, _| pressed.set(pressed.get() + 1)))
        }
    }

    #[gpui::test]
    fn the_note_is_the_guides_capsule_at_the_bottom_centre(cx: &mut TestAppContext) {
        let pressed = Rc::new(Cell::new(0));
        let count = pressed.clone();
        let (pane, cx) = cx.add_window_view(move |_, _| Pane(count, px(406.0)));
        cx.run_until_parked();
        let (note, action) = (cx.debug_bounds("pane-note").unwrap(), cx.debug_bounds("pane-note-action").unwrap());
        assert_eq!((note.size.height, note.bottom()), (px(34.0), px(300.0 - 14.0)));
        assert!((note.center().x - px(203.0)).abs() <= px(0.5), "{note:?}");
        // The action ends 5 from the edge: 4 and the line.
        assert_eq!((action.size.height, note.right() - action.right()), (px(32.0), px(5.0)));
        cx.simulate_click(action.center(), Modifiers::default());
        assert_eq!(pressed.get(), 1);
        cx.simulate_click(note.origin + gpui::point(px(20.0), px(17.0)), Modifiers::default());
        assert_eq!(pressed.get(), 1, "the words are not the action");
        // Tab reaches the action, and a press of the mouse didn't take the keyboard.
        assert!(cx.update(|window, cx| window.focused(cx)).is_none());
        cx.update(|window, cx| window.focus_next(cx));
        let keystroke = gpui::Keystroke::parse("enter").unwrap();
        cx.simulate_event(gpui::KeyDownEvent { keystroke: keystroke.clone(), is_held: false, prefer_character_input: false });
        cx.simulate_event(gpui::KeyUpEvent { keystroke });
        assert_eq!(pressed.get(), 2);
        // A pane too narrow for it cuts the words, never the way on.
        pane.update(cx, |pane, cx| { pane.1 = px(160.0); cx.notify(); });
        cx.run_until_parked();
        let (narrow, kept) = (cx.debug_bounds("pane-note").unwrap(), cx.debug_bounds("pane-note-action").unwrap());
        assert!(narrow.size.width <= px(144.0), "{narrow:?}");
        assert_eq!(kept.size, size(action.size.width, action.size.height));
    }
}
