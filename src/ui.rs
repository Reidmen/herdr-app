//! The small parts Herdr draws itself where no mod can: the pill of an app
//! action and a key's cap, as the mods' button.js draws them, and the frames
//! of what lies over a layout. The guide's sizes are here once, tested below.

use crate::layout::PaneLine;
use crate::settings::{self, color as c, z};
use gpui::prelude::*;
use gpui::{
    Animation, AnimationExt as _, AnyElement, App, BoxShadow, ClickEvent, Div, ElementId, FocusHandle, FontWeight, Hsla, MouseButton, Pixels, SharedString, Stateful, Svg, TimedTransformation, Transformation,
    Window, black, div, point, px, svg, transparent_black,
};
use gpui_base::Button;
use gpui_base::motion::{Transition, transition};
use std::cell::RefCell;
use std::rc::Rc;
use std::time::Duration;

/// Whether the shown layout has the line under a pane in the flat style.
pub fn flat() -> bool {
    settings::get().pane_line == PaneLine::Flat
}

/// A pill's measures: 32 high, or 28 beside a line of text.
#[derive(Clone, Copy, Debug, PartialEq)]
struct Measures {
    height: f32,
    /// From the edge to the icon, and from the word to the edge, inside the 1 px line.
    left: f32,
    right: f32,
    gap: f32,
    text: f32,
}

const PILL: Measures = Measures { height: 32.0, left: 11.0, right: 14.0, gap: 8.0, text: 13.0 };
const SMALL: Measures = Measures { height: 28.0, left: 8.0, right: 11.0, gap: 6.0, text: 12.5 };
const ICON: f32 = 16.0;
const PRESSED: f32 = 0.7;
/// How long a hovered or pressed look takes to come and go.
const FADE: Duration = Duration::from_millis(100);

type Click = Rc<dyn Fn(&ClickEvent, &mut Window, &mut App)>;

/// An app action: an icon, then a verb. The same states as button.js.
#[derive(IntoElement)]
pub struct Pill {
    id: &'static str,
    icon: SharedString,
    label: SharedString,
    main: bool,
    small: bool,
    off: bool,
    tint: Option<&'static str>,
    about: Option<SharedString>,
    focus: Option<FocusHandle>,
    unit: fn(f32) -> Pixels,
    on_click: Option<Click>,
}

pub fn pill(id: &'static str, icon: &str, label: impl Into<SharedString>) -> Pill {
    Pill {
        id,
        icon: format!("mods/workspace-chrome/{icon}.svg").into(),
        label: label.into(),
        main: false,
        small: false,
        off: false,
        tint: None,
        about: None,
        focus: None,
        unit: z,
        on_click: None,
    }
}

impl Pill {
    /// The one blue action.
    pub fn main(mut self) -> Self {
        self.main = true;
        self
    }

    pub fn small(mut self) -> Self {
        self.small = true;
        self
    }

    /// Shown, but it can't be pressed now.
    pub fn off(mut self, off: bool) -> Self {
        self.off = off;
        self
    }

    /// The icon in a color of its own: a state's glyph.
    pub fn tint(mut self, name: &'static str) -> Self {
        self.tint = Some(name);
        self
    }

    /// The handle it takes the keyboard with, for whoever asks where that is.
    pub fn focus(mut self, focus: &FocusHandle) -> Self {
        self.focus = Some(focus.clone());
        self
    }

    /// What it is called where its label alone says too little.
    pub fn about(mut self, words: impl Into<SharedString>) -> Self {
        self.about = Some(words.into());
        self
    }

    /// For a window that isn't zoomed (the first run).
    pub fn unzoomed(mut self) -> Self {
        self.unit = px;
        self
    }

    pub fn on_click(mut self, click: impl Fn(&ClickEvent, &mut Window, &mut App) + 'static) -> Self {
        self.on_click = Some(Rc::new(click));
        self
    }

    /// Ground, line and ink.
    fn colors(&self) -> (Hsla, Hsla, Hsla) {
        match (self.off, self.main) {
            (true, _) => (transparent_black(), c("border"), c("disabled")),
            (_, true) => (c("solid"), transparent_black(), c("solid_foreground")),
            (_, false) => (c("control"), transparent_black(), c("foreground")),
        }
    }
}

#[derive(Clone, Copy, Default, PartialEq)]
struct Pointer {
    hovered: bool,
    pressed: bool,
}

impl RenderOnce for Pill {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        let (unit, id) = (self.unit, self.id);
        let (ground, line, ink) = self.colors();
        let m = if self.small { SMALL } else { PILL };
        let key = ElementId::from(id);
        let own = window.use_keyed_state((key.clone(), "focus"), cx, |_, cx| cx.focus_handle()).read(cx).clone();
        let focus = self.focus.clone().unwrap_or(own);
        let pointer = window.use_keyed_state((key, "pointer"), cx, |_, _| Pointer::default());
        let now = if self.off { Pointer::default() } else { *pointer.read(cx) };
        let ground = if now.hovered && !self.main { c("control_hover") } else { ground };
        let ground = transition((id, "ground"), ground, Transition::new(FADE), window, cx);
        let opacity = transition((id, "opacity"), if now.pressed { PRESSED } else { 1.0 }, Transition::new(FADE), window, cx);
        let set = |change: fn(&mut Pointer, bool), value: bool| {
            let pointer = pointer.clone();
            move |cx: &mut App| {
                pointer.update(cx, |pointer, cx| {
                    let before = *pointer;
                    change(pointer, value);
                    if before != *pointer {
                        cx.notify();
                    }
                })
            }
        };
        let press = |value| set(|pointer, value| pointer.pressed = value, value);
        let (down, up, away) = (press(true), press(false), press(false));
        let (over, out) = (set(|pointer, value| pointer.hovered = value, true), set(|pointer, value| pointer.hovered = value, false));
        let ring = herdr_shell::focus_ring(focus.clone(), c("ring"), unit(2.0), unit(m.height / 2.0), px(1.0));
        Button::new(id)
            .debug_selector(move || id.to_owned())
            .track_focus(&focus)
            .disabled(self.off)
            .accessibility_label(self.about.clone().unwrap_or_else(|| self.label.clone()))
            .flex_none()
            .h(unit(m.height))
            .pl(unit(m.left))
            .pr(unit(m.right))
            .gap(unit(m.gap))
            .rounded(unit(m.height / 2.0))
            .border_1()
            .border_color(line)
            .bg(ground)
            .opacity(opacity)
            .text_color(ink)
            .text_size(unit(m.text))
            .font_weight(FontWeight::SEMIBOLD)
            .whitespace_nowrap()
            .when(!self.off, |b| {
                b.cursor_pointer()
                    .on_hover(move |hovered, _, cx| if *hovered { over(cx) } else { out(cx) })
                    .on_mouse_down(MouseButton::Left, move |_, _, cx| down(cx))
                    .on_mouse_up(MouseButton::Left, move |_, _, cx| up(cx))
                    .on_mouse_up_out(MouseButton::Left, move |_, _, cx| away(cx))
            })
            .when_some(self.on_click, |b, click| b.on_click(move |event, window, cx| click(event, window, cx)))
            .child(svg().path(self.icon).flex_none().size(unit(ICON)).text_color(self.tint.map_or(ink, c)))
            .child(self.label)
            .child(ring)
    }
}

/// A key's cap: the terminals' font on the ground of a menu.
pub fn keycap(key: impl IntoElement) -> Div {
    div()
        .flex()
        .flex_none()
        .items_center()
        .h(z(21.0))
        .px(z(6.0))
        .rounded(z(5.0))
        .border_1()
        .border_color(c("border"))
        .bg(c("popover"))
        .text_color(c("muted"))
        .font_family(settings::terminal_font())
        .font_features(crate::terminal::ligature_features(settings::get().font_ligatures))
        .text_size(z(11.0))
        .font_weight(FontWeight::SEMIBOLD)
        .child(key)
}

/// What a frame is around: each kind has its own corner.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Over {
    Menu,
    Dialog,
    Toast,
    /// A block floating over a node.
    Float,
    Window,
}

impl Over {
    /// Its corner, px at zoom 1.
    pub fn corner(self) -> f32 {
        match self {
            Over::Menu => 14.0,
            Over::Dialog | Over::Toast => 24.0,
            Over::Float => 16.0,
            // One a person moves about, with a title bar of its own.
            Over::Window => 8.0,
        }
    }
}

/// How far a floating block and an alert lie from the edge, px at zoom 1.
pub const EDGE: f32 = 16.0;

/// How dark the ground of a dialog, the jump list or New is.
const DIM: f32 = 0.45;
/// How long it takes to dim, as what stands on it comes in.
const DIM_IN: Duration = Duration::from_millis(240);

gpui::actions!(notice, [NextControl, PreviousControl, LeaveNotice]);

/// What floats over a terminal and isn't one: a notice, a count, a pane's note.
/// Tab walks its controls and Escape gives the keyboard back (`LeaveNotice`, the
/// window's to answer). A press on it leaves the keyboard where it was, and no key
/// in it goes on to the program below.
pub fn over_terminal<E: InteractiveElement>(el: E) -> E {
    let held: Rc<RefCell<Option<FocusHandle>>> = Rc::default();
    let before = held.clone();
    el.key_context("Notice")
        .capture_any_mouse_down(move |_, window, cx| *before.borrow_mut() = window.focused(cx))
        // Last to hear of the press: what is inside took the keyboard already.
        .on_mouse_down(MouseButton::Left, move |_, window, cx| {
            match held.borrow_mut().take() {
                Some(focus) => focus.focus(window, cx),
                None => window.blur(cx),
            }
            window.prevent_default();
        })
        .on_key_down(|_, _, cx| cx.stop_propagation())
        .on_action(|_: &NextControl, window, cx| window.focus_next(cx))
        .on_action(|_: &PreviousControl, window, cx| window.focus_prev(cx))
}

/// A control of another shape than a pill that Tab reaches, with the ring every
/// one has: `out` px outside its edge (negative: inside), around a corner of `corner`.
#[derive(IntoElement)]
pub struct Reached {
    id: &'static str,
    el: Stateful<Div>,
    out: f32,
    corner: f32,
}

pub fn reached(id: &'static str, el: Stateful<Div>, out: f32, corner: f32) -> Reached {
    Reached { id, el, out, corner }
}

impl Reached {
    pub fn on_click(mut self, click: impl Fn(&ClickEvent, &mut Window, &mut App) + 'static) -> Self {
        self.el = self.el.on_click(click);
        self
    }
}

impl RenderOnce for Reached {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        let focus = window.use_keyed_state((ElementId::from(self.id), "focus"), cx, |_, cx| cx.focus_handle()).read(cx).clone();
        let ring = herdr_shell::focus_ring(focus.clone(), c("ring"), z(self.out), z(self.corner), px(0.0));
        self.el.debug_selector(move || self.id.to_owned()).role(gpui::Role::Button).track_focus(&focus.tab_index(0).tab_stop(true)).child(ring)
    }
}

/// The dimmed ground of overlay `id`: it dims in once (at once under reduced motion).
pub fn dimmed(ground: Div, id: &str) -> AnyElement {
    ground
        .with_animation(SharedString::from(format!("dim-{id}")), Animation::new(DIM_IN).with_easing(ease_out), |ground, t| ground.bg(black().opacity(DIM * t)))
        .into_any_element()
}

/// The guide's `cubic-bezier(.2, .8, .2, 1)`.
fn ease_out(t: f32) -> f32 {
    gpui_base::animation::cubic_bezier(0.2, 0.8, 0.2, 1.0)(t)
}

/// The shadow under a menu or an alert: CSS's `0 14px 28px`, whose blur is
/// twice the deviation GPUI takes.
fn soft_shadow(light: bool) -> BoxShadow {
    let color = black().opacity(if light { 0.1 } else { 0.35 });
    BoxShadow { color, offset: point(px(0.0), z(14.0)), blur_radius: z(14.0), spread_radius: px(0.0), inset: false }
}

/// A state's ring, one turn in 1.6 s and as many steps as in the mods.
pub fn spinning(glyph: Svg) -> AnyElement {
    Spinning(glyph).into_any_element()
}

#[derive(IntoElement)]
struct Spinning(Svg);

impl gpui::RenderOnce for Spinning {
    fn render(self, window: &mut Window, _: &mut App) -> impl IntoElement {
        let turn = TimedTransformation::rotation(Duration::from_millis(1600), Transformation::default());
        self.0.with_timed_transformation(turn.with_max_fps(herdr_shell::spin_fps(window)))
    }
}

/// The ground, line, corner and shadow of what lies over a layout. `line`: another
/// color for it. `corner`: another corner than its kind's. What stands on a
/// dimmed ground, or lies still in a corner, casts no shadow.
pub fn frame<E: Styled>(el: E, over: Over, line: Option<&str>, corner: Option<f32>, dimmed: bool) -> E {
    let (ground, edge) = if over == Over::Toast { ("float", "float_border") } else { ("popover", "border") };
    let el = el.bg(c(ground)).border_1().border_color(c(line.unwrap_or(edge))).rounded(z(corner.unwrap_or(over.corner())));
    match over {
        Over::Menu | Over::Toast if !dimmed => el.shadow(vec![soft_shadow(settings::light_ground())]),
        Over::Window => el.shadow_lg(),
        _ => el,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use gpui::{Context, Modifiers, Render, TestAppContext, VisualTestContext, size};
    use std::cell::Cell;

    struct Pills {
        off: bool,
        clicks: Rc<Cell<usize>>,
    }

    impl Render for Pills {
        fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
            let click = || {
                let clicks = self.clicks.clone();
                move |_: &ClickEvent, _: &mut Window, _: &mut App| clicks.set(clicks.get() + 1)
            };
            div().flex().items_start().gap(px(20.0)).p(px(20.0))
                .child(pill("big", "eye", "").off(self.off).on_click(click()))
                .child(pill("little", "eye", "").small().off(self.off).on_click(click()))
        }
    }

    fn pills(cx: &mut TestAppContext, off: bool) -> (Rc<Cell<usize>>, &mut VisualTestContext) {
        cx.update(gpui_base::init);
        let clicks = Rc::new(Cell::new(0));
        let shown = clicks.clone();
        let (_, cx) = cx.add_window_view(move |_, _| Pills { off, clicks: shown });
        cx.run_until_parked();
        (clicks, cx)
    }

    #[gpui::test]
    fn a_ring_turns_smoothly_only_in_the_flat_style(cx: &mut TestAppContext) {
        let (_, cx) = cx.add_window_view(|_, _| gpui::Empty);
        cx.update(|window, _| window.activate_window());
        cx.run_until_parked();
        let before = settings::get();
        let mut fps = |line: PaneLine| {
            settings::set(settings::Settings { pane_line: line, ..(*before).clone() });
            cx.update(|window, _| herdr_shell::spin_fps(window))
        };
        assert_eq!([fps(PaneLine::Flat), fps(PaneLine::Card), fps(PaneLine::Flat)], [30.0, 10.0, 30.0]);
        settings::set((*before).clone());
    }

    #[gpui::test]
    fn a_native_pill_has_the_guides_size_and_answers_the_pointer_and_the_keyboard(cx: &mut TestAppContext) {
        let (clicks, cx) = pills(cx, false);
        let (big, little) = (cx.debug_bounds("big").unwrap(), cx.debug_bounds("little").unwrap());
        // 12 from the edge to the icon, 8 to the word, 15 after it; the small one 9, 6 and 12.
        assert_eq!(big.size, size(px(12.0 + 16.0 + 8.0 + 15.0), px(32.0)));
        assert_eq!(little.size, size(px(9.0 + 16.0 + 6.0 + 12.0), px(28.0)));
        cx.simulate_click(big.center(), Modifiers::default());
        cx.simulate_click(little.center(), Modifiers::default());
        assert_eq!(clicks.get(), 2);
        // The one clicked last holds the keyboard.
        let keystroke = gpui::Keystroke::parse("enter").unwrap();
        cx.simulate_event(gpui::KeyDownEvent { keystroke: keystroke.clone(), is_held: false, prefer_character_input: false });
        cx.simulate_event(gpui::KeyUpEvent { keystroke });
        assert_eq!(clicks.get(), 3);
    }

    #[gpui::test]
    fn a_native_pill_that_is_off_is_an_outline_and_does_nothing(cx: &mut TestAppContext) {
        let (clicks, cx) = pills(cx, true);
        let big = cx.debug_bounds("big").unwrap();
        cx.simulate_click(big.center(), Modifiers::default());
        assert_eq!(clicks.get(), 0);
        let off = pill("x", "eye", "Install").main().off(true);
        assert_eq!(off.colors(), (transparent_black(), c("border"), c("disabled")));
        let on = pill("x", "eye", "Install").main();
        assert_eq!(on.colors(), (c("solid"), transparent_black(), c("solid_foreground")));
        assert_eq!(pill("x", "eye", "Install").colors().0, c("control"));
    }

    /// A terminal, which takes every key it hears, with a notice over it.
    struct Below {
        terminal: FocusHandle,
        typed: Rc<Cell<usize>>,
        did: Rc<RefCell<Vec<&'static str>>>,
    }

    impl Render for Below {
        fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
            let (typed, terminal) = (self.typed.clone(), self.terminal.clone());
            let did = |what| {
                let did = self.did.clone();
                move |_: &ClickEvent, _: &mut Window, _: &mut App| did.borrow_mut().push(what)
            };
            div().size_full().track_focus(&self.terminal)
                .on_key_down(move |_, _, _| typed.set(typed.get() + 1))
                .on_action(cx.listener(move |_, _: &LeaveNotice, window, cx| terminal.focus(window, cx)))
                .child(over_terminal(div()).debug_selector(|| "notice".into()).flex().gap(px(20.0)).p(px(20.0))
                    .child(pill("retry", "eye", "").on_click(did("retry")))
                    .child(reached("hide", div().id("hide").size(px(20.0)), 2.0, 10.0).on_click(did("hide"))))
        }
    }

    #[gpui::test]
    fn what_floats_over_a_terminal_is_reached_by_tab_and_left_by_escape_and_leaks_no_key(cx: &mut TestAppContext) {
        cx.update(gpui_base::init);
        cx.update(|cx| crate::keys::install(Vec::new(), cx));
        let (typed, did) = (Rc::new(Cell::new(0)), Rc::new(RefCell::new(Vec::new())));
        let (keys, done) = (typed.clone(), did.clone());
        let (view, cx) = cx.add_window_view(move |_, cx| Below { terminal: cx.focus_handle(), typed: keys, did: done });
        let terminal = view.update(cx, |this, _| this.terminal.clone());
        cx.update(|window, cx| terminal.focus(window, cx));
        cx.run_until_parked();
        let press = |cx: &mut VisualTestContext, key: &'static str| {
            let keystroke = gpui::Keystroke::parse(key).unwrap();
            cx.simulate_event(gpui::KeyDownEvent { keystroke: keystroke.clone(), is_held: false, prefer_character_input: false });
            cx.simulate_event(gpui::KeyUpEvent { keystroke });
            cx.run_until_parked();
        };
        let in_terminal = |cx: &mut VisualTestContext| cx.update(|window, _| terminal.is_focused(window));
        // A click does its work and leaves the keyboard in the terminal.
        for id in ["retry", "hide", "notice"] {
            let at = cx.debug_bounds(id).unwrap();
            let at = if id == "notice" { at.origin + point(px(3.0), px(3.0)) } else { at.center() };
            cx.simulate_click(at, Modifiers::default());
            assert!(in_terminal(cx), "{id}");
        }
        assert_eq!(did.borrow_mut().split_off(0), ["retry", "hide"]);
        // By keyboard: both in turn, back again, and what is typed there reaches no program.
        cx.update(|window, cx| window.focus_next(cx));
        press(cx, "enter");
        press(cx, "tab");
        press(cx, "enter");
        press(cx, "shift-tab");
        press(cx, "space");
        press(cx, "x");
        assert_eq!((did.borrow().clone(), typed.get()), (vec!["retry", "hide", "retry"], 0));
        press(cx, "escape");
        assert!(in_terminal(cx));
        press(cx, "x");
        assert_eq!(typed.get(), 1);
    }

    /// What the guide draws over a layout.
    #[test]
    fn frames_have_the_guides_corners_colors_and_shadow() {
        for (over, corner) in [(Over::Menu, 14.0), (Over::Dialog, 24.0), (Over::Toast, 24.0), (Over::Float, 16.0), (Over::Window, 8.0)] {
            assert_eq!(over.corner(), corner, "{over:?}");
        }
        assert_eq!((DIM, DIM_IN), (0.45, Duration::from_millis(240)));
        let shadow = soft_shadow(false);
        assert_eq!((shadow.offset, shadow.blur_radius, shadow.color.a), (point(px(0.0), px(14.0)), px(14.0), 0.35));
        assert_eq!(soft_shadow(true).color.a, 0.1);
        // A steep start that settles: the guide's curve, not a plain cubic.
        assert!((ease_out(0.2) - 0.682).abs() < 0.002 && ease_out(1.0) == 1.0, "{}", ease_out(0.2));

        let drawn = |over, corner, dimmed| frame(div(), over, None, corner, dimmed).style().clone();
        let toast = drawn(Over::Toast, None, false);
        assert_eq!((toast.background, toast.border_color), (Some(c("float").into()), Some(c("float_border"))));
        assert_eq!(toast.box_shadow.as_ref().map(Vec::len), Some(1));
        let menu = drawn(Over::Menu, None, false);
        assert_eq!((menu.background, menu.border_color), (Some(c("popover").into()), Some(c("border"))));
        assert_eq!((menu.corner_radii.top_left, menu.box_shadow.is_some()), (Some(z(14.0).into()), true));
        // The jump list: a popup with a dialog's corner on a dimmed ground.
        let jump = drawn(Over::Menu, Some(24.0), true);
        assert_eq!((jump.corner_radii.top_left, jump.box_shadow), (Some(z(24.0).into()), None));
        assert!(drawn(Over::Dialog, None, true).box_shadow.is_none() && drawn(Over::Float, None, false).box_shadow.is_none());
    }
}
