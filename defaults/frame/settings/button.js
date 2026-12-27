// The two buttons of an app action, and the tint they share. A pill is an icon
// then a verb, 32 high (28 beside text); a circle is an icon alone. Every mod
// that needs one carries a copy of shared/button.js, so its states are drawn once.
import { div, svg } from "gpui-kit";
import { h_flex, Button } from "gpui-base";

const CLEAR = "#00000000";
const FADE = 100;
const drawing = (icon) => (icon.includes("/") ? icon : `mods/workspace-chrome/${icon}.svg`);

// `color` seen through: share 0 to 1. A theme color may carry its own alpha
// (#rrggbbaa), so the two are multiplied, never written after each other.
export function alpha(color, share) {
  const own = color.length === 9 ? parseInt(color.slice(7), 16) : 255;
  return color.slice(0, 7) + Math.round(own * share).toString(16).padStart(2, "0");
}

// What both do: pressed at .7, a ring 2 px outside while the keyboard is on
// it; hover and press come and go in 100 ms. over: the ground while hovered. A
// click leaves the keyboard where it was: what is typed next is still for the
// terminal or the field that had it.
function pressable(t, id, label, action, ground, over, { off, passive }) {
  return (passive ? h_flex().id(id) : Button.new(id).flex().disabled(off))
    .flex_shrink(0).items_center().justify_center().whitespace_nowrap()
    .border_1().bg(ground)
    .accessibility_label(label)
    .when(!passive, (el) => el.on_mouse_down("left", (_e, cx) => cx.stop_propagation()))
    .when(!off, (el) => el.cursor_pointer()
      .transition("opacity", FADE).transition("background", FADE)
      .active((s) => s.opacity(0.7))
      .on_click(action))
    .when(!off && Boolean(over), (el) => el.hover((s) => s.bg(over)))
    // Also while it is off: one that goes off under the keyboard keeps it, and its place.
    .when(!passive, (el) => el.focus_ring(t.ring));
}

// icon: a name in mods/workspace-chrome/, or a drawing's whole path.
// kind: "main" (the one blue action), "neutral" or "danger".
// off: shown but not pressable. selected: a choice that is on.
// focused: Enter presses it, in a view that moves between its pills itself:
// the same ring as the keyboard's. done: it did
// what it says ("Copied"): the icon stays and a green tick follows the word.
// passive: never takes the keyboard, in a view that keeps it itself.
export function pill(t, id, icon, label, action, { kind = "neutral", small = false, off = false, selected = false, focused = false, done = false, passive = false } = {}) {
  const danger = t.error ?? t.blocked;
  const [fill, ink] = off ? [CLEAR, t.disabled ?? t.dim]
    : kind === "main" ? [t.solid, t.solid_foreground]
      : kind === "danger" ? [t.error_surface ?? alpha(danger, 0.16), danger]
        : [t.control ?? t.raised, t.foreground];
  const height = small ? 28 : 32;
  const over = kind === "neutral" ? t.control_hover ?? t.control ?? t.raised : null;
  return pressable(t, id, label, action, fill, over, { off, passive })
    .h(height).rounded(height / 2)
    // With its line of 1: the icon 12 from the edge and the word 15 (small: 9 and 12).
    .pl(small ? 8 : 11).pr(done ? 31 : small ? 11 : 14).gap(small ? 6 : 8)
    .border_color(off ? t.border : selected ? t.accent : CLEAR)
    .text_color(ink).text_size(small ? 12.5 : 13).font_semibold()
    .child(svg(drawing(icon)).size(16).flex_shrink(0).text_color(ink))
    .child(label)
    // Inside its line of 1: 2 out, then 2 wide.
    .when(focused, (el) => el.child(div().absolute().left(-5).top(-5).right(-5).bottom(-5).rounded(height / 2 + 4).border_2().border_color(t.ring)))
    .when(done, (el) => el.child(svg(drawing("tick")).size(11).absolute().right(12).top((height - 13) / 2).text_color(t.done)));
}

// An icon alone: its name is its tooltip and what is read out. size: 32, or 28
// in a pane header. glyph: the icon's size. on: what it opens is open. over: a
// ground while the pointer is on it, for a style that has one; flat has none.
export function circle(t, id, icon, name, action, { size = 32, glyph = 20, on = false, off = false, over = null, passive = false } = {}) {
  const ink = off ? t.disabled ?? t.dim : on ? t.foreground : t.muted;
  return pressable(t, id, name, action, on ? t.raised : CLEAR, over, { off, passive })
    .size(size).rounded(size / 2).border_color(CLEAR)
    .text_color(ink).tooltip(name)
    .when(off, (el) => el.opacity(0.55))
    .child(svg(drawing(icon)).size(glyph).flex_shrink(0).text_color(ink));
}
