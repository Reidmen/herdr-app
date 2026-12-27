//! What a pane says in a line under its terminal: how to answer an agent that
//! is asking, or that its machine is away and since when. The line never types
//! anything, and names only keys that go to the program exactly as written.

use crate::model::Kind;
use crate::settings::{self, color, z};
use crate::{ui, vt};
use gpui::prelude::*;
use gpui::{
    AnyElement, App, AvailableSpace, Bounds, Element, ElementId, FontWeight, GlobalElementId, Hsla, InspectorElementId, LayoutId, Pixels, Style, Svg, Window, div, point, px, relative,
    rgb, size, svg,
};

/// The line's measures as designed, at zoom 1.
#[derive(Clone, Copy, Debug, PartialEq)]
struct Measures {
    height: f32,
    /// Above and below the words.
    pad: [f32; 2],
    /// From the pane's right edge.
    right: f32,
    gap: f32,
    text: f32,
    glyph: f32,
}

const CARD: Measures = Measures { height: 32.0, pad: [0.0, 0.0], right: 12.0, gap: 6.0, text: 12.0, glyph: 14.0 };
const FLAT: Measures = Measures { height: 39.0, pad: [8.0, 13.0], right: 16.0, gap: 4.0, text: 13.0, glyph: 16.0 };

fn measures() -> Measures {
    if ui::flat() { FLAT } else { CARD }
}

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
            AwayState::KeyRefused => "mods/workspace-chrome/key-filled.svg",
        }
    }

    /// The glyph's color: a refused key asks for the person, the others are only away.
    fn tint(self) -> &'static str {
        match self {
            AwayState::KeyRefused => ask(),
            AwayState::Offline | AwayState::Reconnecting => "muted",
        }
    }
}

/// A stretch of the line: words, or a key drawn as its cap.
#[derive(Clone, Debug, PartialEq, Eq)]
enum Part {
    Text(String),
    Key(&'static str),
}

/// What a line starts with: a state's glyph and, where nothing else on the pane
/// names it, its word.
#[derive(Clone, Debug, PartialEq, Eq)]
struct Lead {
    icon: gpui::SharedString,
    tint: &'static str,
    word: Option<&'static str>,
}

/// The color of a state that asks something of the person.
fn ask() -> &'static str {
    if settings::theme().contains_key("ask") { "ask" } else { "blocked" }
}

/// The glyph and color of what an agent asks, or of its failure, as `reason.js` has them.
pub fn mark(kind: Kind) -> (&'static str, &'static str) {
    match kind {
        Kind::Permission => ("shield-filled", "blocked"),
        Kind::Question => ("help-circle-filled", ask()),
        Kind::SignIn => ("key-filled", ask()),
        Kind::NeedsYou => ("user-exclamation-filled", ask()),
        Kind::Error => ("alert-circle-filled", if settings::theme().contains_key("error") { "error" } else { "blocked" }),
    }
}

fn lead(line: &Line, flat: bool) -> Option<Lead> {
    match line {
        // The keys to press say it all.
        Line::Asking(Kind::Permission | Kind::Error) => None,
        Line::Asking(kind) => {
            let (name, tint) = mark(*kind);
            Some(Lead { icon: format!("mods/workspace-chrome/{name}.svg").into(), tint, word: Some(kind.word()) })
        }
        // The flat style's row, header and notice have said it with the same glyph.
        Line::Away { .. } if flat => None,
        Line::Away { state, .. } => Some(Lead { icon: state.icon().into(), tint: state.tint(), word: None }),
    }
}

/// The line's words after its lead, the whole sentence first and then what is
/// left of it in a narrower pane. No sentence is ever cut in the middle.
fn wordings(line: &Line, flat: bool, unsent: bool, now_ms: u64) -> Vec<Vec<Part>> {
    let text = |t: &str| Part::Text(t.to_owned());
    match line {
        // What was just typed matters more than since when.
        Line::Away { machine, state, .. } if unsent => {
            let why = match state {
                AwayState::Offline => "is offline",
                AwayState::Reconnecting => "is reconnecting",
                AwayState::KeyRefused => "needs a login",
            };
            vec![vec![Part::Text(format!("{machine} {why}, keys are not sent"))], vec![text("Keys are not sent")]]
        }
        Line::Asking(Kind::Permission) => {
            let keys = || vec![Part::Key("1"), Part::Key("Enter"), text("or"), Part::Key("Esc")];
            let whole = [vec![text("Type")], keys(), vec![text("here to answer.")]].concat();
            vec![whole, keys()]
        }
        Line::Asking(Kind::Question) => vec![vec![text("Type your answer here.")], vec![]],
        Line::Asking(Kind::SignIn) => {
            // The modifier that opens a link in a terminal here.
            let open = if cfg!(target_os = "macos") { "Cmd+click" } else { "Ctrl+click" };
            vec![vec![Part::Text(format!("{open} the link, then paste the code."))], vec![Part::Text(format!("{open} the link"))], vec![]]
        }
        Line::Asking(Kind::NeedsYou) => vec![vec![text("No reason sent. Read the pane.")], vec![]],
        // An error asks nothing.
        Line::Asking(Kind::Error) => vec![Vec::new()],
        Line::Away { machine, state, since_ms } => {
            let since = clock(*since_ms, now_ms);
            // The flat style's row and header name the state and the machine.
            let whole = if flat { format!("last screen kept \u{b7} since {since}") } else { format!("{} \u{b7} {machine} since {since} \u{b7} last screen kept", state.word()) };
            let short = if flat { format!("since {since}") } else { format!("{} since {since}", state.word()) };
            vec![vec![Part::Text(whole)], vec![Part::Text(short)]]
        }
    }
}

/// The time of day here, as `09:12`, with the day before it when that wasn't
/// today: `25.12. 09:12`, as the machine notice writes it.
pub fn clock(ms: u64, now_ms: u64) -> String {
    let local = |ms: u64| {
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
        time
    };
    let (time, now) = (local(ms), local(now_ms));
    let day = if (time.tm_year, time.tm_yday) == (now.tm_year, now.tm_yday) { String::new() } else { format!("{}.{}. ", time.tm_mday, time.tm_mon + 1) };
    format!("{day}{:02}:{:02}", time.tm_hour, time.tm_min)
}

/// How far from the pane's left edge the longest line can reach, px at zoom 1.
pub const ROOM: f32 = 380.0;

/// A theme color on the terminal's ground, which can be another than the
/// window's (Herdr 98's is black): where it would be hard to read, the
/// terminal's own ink.
fn ink(name: &str) -> Hsla {
    let terminal = vt::theme();
    let readable = settings::theme().get(name).is_some_and(|v| vt::contrast(settings::rgb(v), terminal.bg) >= 4.5);
    if readable { color(name) } else { rgb(u32::from_be_bytes([0, terminal.fg.0, terminal.fg.1, terminal.fg.2])).into() }
}

pub fn height() -> Pixels {
    z(measures().height)
}

/// A state's glyph in a line.
pub fn glyph(path: impl Into<gpui::SharedString>, tint: &str) -> Svg {
    svg().path(path).flex_none().size(z(measures().glyph)).text_color(ink(tint))
}

/// unsent: something was typed that the line has to say wasn't sent.
pub fn render(line: &Line, unsent: bool) -> AnyElement {
    let m = measures();
    let flat = ui::flat();
    let lead = || {
        lead(line, flat).map(|lead| {
            let glyph = glyph(lead.icon, lead.tint);
            let turning = matches!(line, Line::Away { state: AwayState::Reconnecting, .. });
            div().flex().flex_none().items_center().gap(z(5.0)).mr(z(if flat { 3.0 } else { 0.0 }))
                .child(if turning { ui::spinning(glyph) } else { glyph.into_any_element() })
                .when_some(lead.word, |d, word| d.mr(z(6.0)).text_color(ink(lead.tint)).font_weight(FontWeight::SEMIBOLD).child(word))
        })
    };
    let row = |parts: Vec<Part>| {
        div().flex().flex_none().items_center().gap(z(m.gap)).children(lead()).children(parts.into_iter().map(|part| match part {
            Part::Text(text) => div().flex_none().child(text),
            Part::Key(key) if flat => ui::keycap(key),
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
                .child(key),
        })).into_any_element()
    };
    let rows = wordings(line, flat, unsent, crate::model::now_ms()).into_iter().enumerate()
        .map(|(i, parts)| div().debug_selector(move || format!("pane-line-{i}")).child(row(parts)).into_any_element()).collect();
    bar().debug_selector(|| "pane-line".to_owned()).child(Fitting { rows, shown: 0 }).into_any_element()
}

/// Draws the first of its rows that fits its width, else the last.
struct Fitting {
    rows: Vec<AnyElement>,
    shown: usize,
}

impl Element for Fitting {
    type RequestLayoutState = ();
    type PrepaintState = ();

    fn id(&self) -> Option<ElementId> {
        None
    }

    fn source_location(&self) -> Option<&'static std::panic::Location<'static>> {
        None
    }

    fn request_layout(&mut self, _: Option<&GlobalElementId>, _: Option<&InspectorElementId>, window: &mut Window, cx: &mut App) -> (LayoutId, ()) {
        let style = Style {
            flex_grow: 1.0,
            size: size(gpui::Length::Auto, relative(1.0).into()),
            min_size: size(px(0.0).into(), gpui::Length::Auto),
            ..Default::default()
        };
        (window.request_layout(style, None, cx), ())
    }

    fn prepaint(&mut self, _: Option<&GlobalElementId>, _: Option<&InspectorElementId>, bounds: Bounds<Pixels>, _: &mut (), window: &mut Window, cx: &mut App) {
        let last = self.rows.len().saturating_sub(1);
        for (i, row) in self.rows.iter_mut().enumerate() {
            let takes = row.layout_as_root(size(AvailableSpace::MaxContent, AvailableSpace::MaxContent), window, cx);
            if takes.width <= bounds.size.width || i == last {
                self.shown = i;
                row.prepaint_at(bounds.origin + point(px(0.0), ((bounds.size.height - takes.height) / 2.0).max(px(0.0))), window, cx);
                return;
            }
        }
    }

    fn paint(&mut self, _: Option<&GlobalElementId>, _: Option<&InspectorElementId>, _: Bounds<Pixels>, _: &mut (), _: &mut (), window: &mut Window, cx: &mut App) {
        if let Some(row) = self.rows.get_mut(self.shown) {
            row.paint(window, cx);
        }
    }
}

/// The row this line is written in.
fn bar() -> gpui::Div {
    let m = measures();
    // In the flat style it starts where the terminal's text does.
    let left = if ui::flat() { settings::get().terminal_padding[0] } else { 12.0 };
    div()
        .flex()
        .flex_none()
        .items_center()
        .gap(z(m.gap))
        .h(height())
        .w_full()
        .pl(z(left))
        .pr(z(m.right))
        .pt(z(m.pad[0]))
        .pb(z(m.pad[1]))
        .overflow_hidden()
        .whitespace_nowrap()
        .text_size(z(m.text))
        .text_color(ink("muted"))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The guide's line (`.fx2-type`): 13 in 39.5 with the pane's line under it, a key cap of 21, state glyphs 16. Card keeps its own.
    #[test]
    fn the_flat_line_has_the_guides_measures_and_a_refused_key_asks() {
        assert_eq!(FLAT, Measures { height: 39.0, pad: [8.0, 13.0], right: 16.0, gap: 4.0, text: 13.0, glyph: 16.0 });
        assert_eq!((CARD.height, CARD.text, CARD.glyph), (32.0, 12.0, 14.0));
        assert!(AwayState::KeyRefused.icon().ends_with("/key-filled.svg"));
        assert_eq!((AwayState::KeyRefused.tint(), AwayState::Offline.tint()), ("blocked", "muted"));
    }

    /// What the line says in a pane with room for all of it, and in ever narrower ones.
    fn said(line: &Line, flat: bool, now: u64) -> Vec<String> {
        let word = lead(line, flat).and_then(|lead| lead.word);
        wordings(line, flat, false, now).into_iter().map(|parts| {
            let parts = parts.iter().map(|p| match p {
                Part::Text(t) => t.clone(),
                Part::Key(k) => format!("[{k}]"),
            });
            word.map(str::to_owned).into_iter().chain(parts).collect::<Vec<_>>().join(" ")
        }).collect()
    }

    #[test]
    fn each_request_says_how_to_answer_it_in_the_terminal() {
        let said = |kind| said(&Line::Asking(kind), true, 0);
        assert_eq!(said(Kind::Permission), ["Type [1] [Enter] or [Esc] here to answer.", "[1] [Enter] or [Esc]"]);
        // The others lead with the glyph and word of their row.
        assert_eq!(said(Kind::Question), ["Question Type your answer here.", "Question"]);
        let open = if cfg!(target_os = "macos") { "Cmd+click" } else { "Ctrl+click" };
        assert_eq!(said(Kind::SignIn), [format!("Sign in {open} the link, then paste the code."), format!("Sign in {open} the link"), "Sign in".into()]);
        assert_eq!(said(Kind::NeedsYou), ["Needs you No reason sent. Read the pane.", "Needs you"]);
        assert_eq!(said(Kind::Error), [""]);
        // Keys are named as keys: nothing claims what they will answer.
        for line in [Kind::Permission, Kind::Question, Kind::SignIn, Kind::NeedsYou].into_iter().flat_map(said) {
            assert!(!line.contains("Yes") && !line.contains("No ,") && !line.contains("Allow"), "{line}");
        }
    }

    #[test]
    fn a_pane_that_is_away_says_that_what_is_typed_goes_nowhere() {
        for (state, why) in [(AwayState::Offline, "is offline"), (AwayState::Reconnecting, "is reconnecting"), (AwayState::KeyRefused, "needs a login")] {
            let line = Line::Away { machine: "laptop".into(), state, since_ms: 0 };
            for flat in [true, false] {
                let words = |unsent| wordings(&line, flat, unsent, 0);
                assert_eq!(words(true), [vec![Part::Text(format!("laptop {why}, keys are not sent"))], vec![Part::Text("Keys are not sent".into())]]);
                assert_ne!(words(false), words(true));
            }
        }
        // An answer goes where it is typed.
        assert_eq!(wordings(&Line::Asking(Kind::Permission), true, true, 0), wordings(&Line::Asking(Kind::Permission), true, false, 0));
    }

    /// Every icon a line leads with is one the app ships.
    #[test]
    fn a_line_leads_with_a_drawing_that_is_there() {
        for line in [Kind::Question, Kind::SignIn, Kind::NeedsYou].map(Line::Asking) {
            let icon = lead(&line, true).unwrap().icon;
            assert!(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("defaults").join(&*icon).exists(), "{icon}");
        }
        assert_eq!(lead(&Line::Asking(Kind::Permission), true), None);
        let away = Line::Away { machine: "vps".into(), state: AwayState::Offline, since_ms: 0 };
        assert!(lead(&away, false).is_some() && lead(&away, true).is_none());
    }

    /// Herdr 98 has black terminals in a light window.
    #[test]
    fn a_line_can_be_read_on_every_terminal_s_ground() {
        let before = settings::get();
        for theme in ["graphite", "paper", "onyx", "chalk", "win98", "atom-one-dark"] {
            settings::set(settings::Settings { theme: theme.into(), ..(*before).clone() });
            let ground = vt::theme().bg;
            // The theme itself, not the one that stands in for a missing file.
            assert_eq!(settings::get().theme, theme);
            assert_eq!(theme == "win98", ground == vt::Rgb(0, 0, 0), "{theme}: {ground:?}");
            for name in ["muted", "ask", "blocked"] {
                let shown = ink(name).to_rgb();
                let part = |v: f32| (v * 255.0).round() as u8;
                let shown = vt::Rgb(part(shown.r), part(shown.g), part(shown.b));
                assert!(vt::contrast(shown, ground) >= 4.5, "{theme}: {name} {shown:?} on {ground:?}");
            }
        }
        settings::set((*before).clone());
    }

    /// The guide's key cap starts 7 to 8 under the line's top, and ends in it (`.fx2-type kbd`).
    #[gpui::test]
    fn a_key_cap_stands_where_the_guide_has_it(cx: &mut gpui::TestAppContext) {
        use gpui::{Context, Render};
        struct Pane;
        impl Render for Pane {
            fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
                div().w(px(422.0)).child(render(&Line::Asking(Kind::Permission), false))
            }
        }
        cx.update(gpui_base::init);
        let before = settings::get();
        settings::set(settings::Settings { pane_line: crate::layout::PaneLine::Flat, ..(*before).clone() });
        let (_, cx) = cx.add_window_view(|_, _| Pane);
        let (line, row) = (cx.debug_bounds("pane-line").unwrap(), cx.debug_bounds("pane-line-0").unwrap());
        settings::set((*before).clone());
        assert_eq!((line.size.height, row.size.height), (px(39.0), px(21.0)));
        let top = row.origin.y - line.origin.y;
        assert!((px(7.0)..=px(8.0)).contains(&top), "{top:?}");
    }

    #[gpui::test]
    fn a_narrow_pane_drops_words_and_never_cuts_them(cx: &mut gpui::TestAppContext) {
        use gpui::{Context, Render, VisualTestContext};
        struct Pane(f32, Line);
        impl Render for Pane {
            fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
                div().w(px(self.0)).child(render(&self.1, false))
            }
        }
        cx.update(gpui_base::init);
        let (pane, cx) = cx.add_window_view(|_, _| Pane(900.0, Line::Asking(Kind::Permission)));
        let shown = |cx: &mut VisualTestContext, width: f32, line: Line| {
            pane.update(cx, |pane, cx| { *pane = Pane(width, line); cx.notify(); });
            cx.run_until_parked();
            let row = (0..3).find(|i| cx.debug_bounds(["pane-line-0", "pane-line-1", "pane-line-2"][*i]).is_some()).unwrap();
            let bounds = cx.debug_bounds(["pane-line-0", "pane-line-1", "pane-line-2"][row]).unwrap();
            assert!(bounds.right() <= px(width), "{width}: row {row} fits: {bounds:?}");
            assert!(cx.debug_bounds(["pane-line-1", "pane-line-2", "none"][row]).is_none(), "one row shows");
            row
        };
        let permission = || Line::Asking(Kind::Permission);
        assert_eq!(shown(cx, 900.0, permission()), 0);
        let whole = (300..900).step_by(10).find(|w| shown(cx, *w as f32, permission()) == 0).unwrap() as f32;
        // The moment the sentence doesn't fit, only the keys are left.
        assert_eq!(shown(cx, whole - 10.0, permission()), 1);
        let kept = || Line::Away { machine: "vps".into(), state: AwayState::Offline, since_ms: 1_700_000_000_000 };
        assert_eq!((shown(cx, 900.0, kept()), shown(cx, 300.0, kept())), (0, 1));
    }

    #[test]
    fn an_away_machine_says_since_when_the_screen_is_old() {
        let since = 1_700_000_000_000;
        let line = Line::Away { machine: "vps".into(), state: AwayState::Offline, since_ms: since };
        let at = clock(since, since + 1000);
        assert_eq!(said(&line, false, since)[0], format!("Offline \u{b7} vps since {at} \u{b7} last screen kept"));
        // The flat style names the state and the machine once, in the row and the header.
        assert_eq!(said(&line, true, since), [format!("last screen kept \u{b7} since {at}"), format!("since {at}")]);
        assert!(at.len() == 5 && at.as_bytes()[2] == b':', "{at}");
        // A minute later reads a minute later.
        assert_ne!(clock(since + 60_000, since), at);
        assert_eq!(AwayState::of("connected"), None);
        assert_eq!(AwayState::of("connecting"), Some(AwayState::Reconnecting));
        assert_eq!(AwayState::of("needs_login"), Some(AwayState::KeyRefused));
        assert_eq!(AwayState::of("unreachable"), Some(AwayState::Offline));
    }

    #[test]
    fn a_time_that_was_not_today_has_its_day() {
        const DAY: u64 = 24 * 60 * 60 * 1000;
        let since = 1_700_000_000_000;
        let today = clock(since, since);
        for later in [DAY, 2 * DAY, 365 * DAY] {
            let told = clock(since, since + later);
            assert!(told.ends_with(&format!(". {today}")), "{told}");
            // 14 November 2023, or the day beside it in another time zone.
            assert!(["13.11. ", "14.11. ", "15.11. "].iter().any(|day| told.starts_with(day)), "{told}");
        }
    }
}
