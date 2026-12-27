// The controls a page or a dialog is made of, each drawn once: the control that
// picks one view of a few, the switch, the value with a step down and up, the
// field to find something in, the field to write in, and what stands where there
// is nothing to show. Mods that need one carry copies of shared/controls.js.
import { div, svg } from "gpui-kit";
import { h_flex, v_flex, Button, Input } from "gpui-base";

const CLEAR = "#00000000";
const drawing = (icon) => (icon.includes("/") ? icon : `mods/workspace-chrome/${icon}.svg`);

// Two to four views of one thing, 32 high: a lighter pill lies on the current
// one. options: [value, label, icon?]. wide: the segments share the whole row;
// else each is as wide as its words. off(value): why one can't be picked now.
// A click leaves the keyboard where it was, as one on a pill does (button.js).
export function segmented(t, id, options, current, select, { wide = false, off = () => null } = {}) {
  return h_flex().id(id).role("radio_group").flex_none().h(32).p(3).gap(2).rounded(16).border_1().border_color(t.border).bg(t.popover)
    .children(options.map(([value, label, icon], i) => {
      const on = value === current, why = off(value);
      const ink = on ? t.foreground : why ? t.disabled ?? t.dim : t.muted;
      return Button.new(`${id}-${i}`).flex().h(24).px(10).gap(6).items_center().justify_center().rounded(12)
        .when(wide, (el) => el.flex_1().min_w(0)).when(!wide, (el) => el.flex_none())
        .bg(on ? t.control ?? t.raised : CLEAR).text_color(ink).text_size(13).font_medium().whitespace_nowrap()
        .role("radio_button").selected(on).accessibility_label(label).disabled(Boolean(why))
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .when(Boolean(why), (el) => el.tooltip(why))
        .when(!why, (el) => el.cursor_pointer().focus_ring(t.ring).on_click((_e, cx) => select(value, cx)))
        .when(Boolean(icon), (el) => el.child(svg(drawing(icon)).size(16).flex_none().text_color(ink)))
        .child(label);
    }));
}

// On or off, 48 by 28 with a white knob of 22. Without onClick it can't be changed now.
export function toggle(t, id, label, on, onClick) {
  return Button.new(id).flex().flex_none().w(48).h(28).p(3).items_center().rounded(14)
    .bg(on ? t.solid : t.float_border ?? t.border)
    .when(on, (el) => el.justify_end()).when(!on, (el) => el.justify_start())
    .role("switch").selected(on).accessibility_label(label).disabled(!onClick)
    .when(Boolean(onClick), (el) => el.cursor_pointer().focus_ring(t.ring).on_click(onClick))
    .when(!onClick, (el) => el.opacity(0.55))
    .child(div().size(22).flex_none().rounded(11).bg("#ffffff"));
}

// A value that goes down and up by a step, 28 high. font: the numbers' own.
export function stepper(t, id, value, onMinus, onPlus, { font } = {}) {
  const end = (key, name, action) => Button.new(`${id}-${key}`).flex().flex_none().size(26).items_center().justify_center().rounded(13)
    .accessibility_label(name).tooltip(name).cursor_pointer().focus_ring(t.ring, -2).active((s) => s.opacity(0.7))
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(action)
    .child(svg(drawing(key)).size(16).flex_none().text_color(t.muted));
  return h_flex().id(id).flex_none().h(28).px(1).items_center().rounded(14).bg(t.control ?? t.raised)
    .child(end("minus", "Decrease", onMinus))
    .child(div().w(50).flex().justify_center().text_size(12.5).when(Boolean(font), (el) => el.font_family(font)).text_color(t.foreground).child(value))
    .child(end("plus", "Increase", onPlus));
}

// Where something is looked for, 38 high: always at the top of what it filters.
// It holds the keyboard while that is open, so its caret is its focus.
export function finder(t, input) {
  return h_flex().flex_none().h(38).px(18).gap(10).items_center().rounded(19)
    .border_1().border_color(t.float_border ?? t.border).bg(t.float ?? t.popover)
    .on_mouse_down("left", (_e, cx) => { input.focus(); cx.stop_propagation(); })
    .child(svg(drawing("search")).size(20).flex_none().text_color(t.muted))
    .child(Input.new(input).flex_1().h_full().text_size(14).text_color(t.foreground));
}

// Where something is written, 44 high; edged while the keyboard is in it.
export function field(t, input) {
  return Input.new(input).w_full().h(44).px(12).items_center().rounded(9)
    .border_2().border_color(CLEAR).focus((s) => s.border_color(t.ring)).bg(t.raised).text_size(15).text_color(t.foreground);
}

// Nothing to show: the thing that is missing, one sentence, one way on.
export function nothing(t, id, { icon, tint = t.dim, title, text, action = null }) {
  return v_flex().id(id).w_full().flex_none().p(24).gap(8).items_center()
    .child(svg(drawing(icon)).size(32).flex_none().text_color(tint))
    .child(div().text_center().text_size(18).line_height("24.3px").font_bold().text_color(t.foreground).child(title))
    .child(div().max_w(240).text_center().text_size(14).line_height("20.3px").text_color(t.muted).child(text))
    .when(Boolean(action), (el) => el.child(div().flex_none().pt(6).child(action)));
}
