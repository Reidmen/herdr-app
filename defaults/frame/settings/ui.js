// The parts of the Settings pages. Sizes are the guide's list row: 32 high, 41
// with a second line, 13.5 for the name, 12.5 for what stands under or beside it.
import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { settings } from "herdr";
import { alpha, pill } from "./button.js";
import { segmented, toggle } from "./controls.js";

export const mono = () => settings()?.font_family ?? "JetBrains Mono";

export const ui = {
  notice(t, message) {
    return div().text_size(12.5).line_height("17px").text_color(t.danger).child(message);
  },

  confirmStrip(t, id, message, cancel, confirm) {
    return h_flex().id(id).w_full().gap(12).justify_between().items_center().flex_wrap()
      .child(message ? div().flex_grow(1).flex_basis(185).min_w(0)
        .text_size(12.5).line_height("17px").text_color(t.muted).child(message) : div().flex_grow(1))
      .child(h_flex().flex_none().gap(8).items_center()
        .child(this.button(t, id + "-cancel", "Cancel", cancel, "secondary", "x"))
        .child(this.button(t, id + "-confirm", "Confirm", confirm, "confirm")));
  },

  heading(t, title, hint) {
    return h_flex().items_center().justify_between().gap(8).flex_wrap().pl(20).pr(20).pb(6)
      .child(div().text_size(14).line_height("18.9px").text_color(t.dim).child(title))
      .when(hint !== undefined, el => el.child(div().text_size(12.5).text_color(t.dim).child(String(hint))));
  },

  caption(t, text) {
    return div().px(20).pt(8).text_size(12.5).line_height("17px").text_color(t.dim).child(text);
  },

  rows(t, rows) {
    return v_flex().w_full().children(rows);
  },

  group(t, title, rows, caption, hint) {
    return v_flex().w_full()
      .child(this.heading(t, title, hint))
      .child(this.rows(t, rows))
      .when(Boolean(caption), el => el.child(this.caption(t, caption)));
  },

  pill(t, label, tone = "muted") {
    const color = tone === "accent" ? t.accent : tone === "warn" ? t.blocked : t.muted;
    const bg = tone === "warn" ? alpha(t.blocked, 0.1) : tone === "accent" ? alpha(t.accent, 0.1) : t.raised;
    return div().flex_none().px(6).py(1).rounded(5).bg(bg)
      .text_size(11).font_medium().text_color(color).child(label);
  },

  iconBox(t, name) {
    return div().w(18).flex_none().flex().items_center().justify_center()
      .child(svg(`mods/workspace-chrome/${name}.svg`).size(16).text_color(t.muted));
  },

  // A setting: its name, a second line only if the name is not enough, its control.
  row(t, title, about, control, errorKey) {
    const error = this.settingsErrors?.[errorKey];
    return h_flex().w_full().min_h(about ? 41 : 34).px(20).py(3).gap(12).items_center().flex_wrap()
      .child(v_flex().flex_grow(1).flex_basis(130).min_w(0)
        .child(div().text_size(13.5).line_height("18.2px").text_color(t.foreground).child(title))
        .when(Boolean(about), el => el.child(div().text_size(12.5).line_height("16.9px").text_color(t.dim).child(about)))
        .when(Boolean(error), el => el.child(this.notice(t, error))))
      .when(Boolean(control), el => el.child(div().flex_none().max_w_full().child(control)));
  },

  // The app's one pill (button.js). "confirm" and "danger" are the red tint.
  button(t, id, label, onClick, kind = "secondary", icon = "check", small = true) {
    const look = kind === "primary" ? "main" : kind === "danger" || kind === "confirm" ? "danger" : "neutral";
    return pill(t, id, icon, label, onClick, { kind: look, small, off: !onClick });
  },

  primaryButton(t, id, label, onClick, icon) {
    return this.button(t, id, label, onClick, "primary", icon, false);
  },

  // A list row: an icon, the name, a grey second line only if there is one,
  // then what it says now, and a chevron when it has a value to look into.
  line(t, id, { icon, title, about, value, mark, onClick }) {
    return h_flex().id(id).w_full().h(about ? 41 : 32).flex_none().px(20).gap(10).items_center().rounded(10)
      .when(Boolean(onClick), el => el.role("button").accessibility_label(title).tab_index(0).focus_ring(t.ring, -3)
        .cursor_pointer().hover(s => s.bg(t.raised)).on_click(onClick))
      .child(div().w(18).flex_none().flex().justify_center().child(svg(icon).size(16).flex_none().text_color(t.muted)))
      .child(v_flex().flex_1().min_w(0)
        .child(div().truncate().text_size(13.5).line_height("18.2px").text_color(t.foreground).child(title))
        .when(Boolean(about), el => el.child(div().truncate().text_size(12.5).line_height("16.9px").text_color(t.dim).child(about))))
      .child(h_flex().flex_none().max_w(320).gap(6).items_center()
        .when(Boolean(value), el => el.child(div().min_w(0).truncate().text_size(12.5).text_color(t.dim).child(value)))
        .when(Boolean(mark), el => el.child(mark))
        .when(Boolean(onClick && (value || mark)), el => el.child(svg("mods/workspace-chrome/chevron-right.svg").size(16).flex_none().text_color(t.dim))));
  },

  stepper(t, id, value, onMinus, onPlus) {
    const end = (key, name, action) =>
      div().id(`${id}-${key}`).role("button").accessibility_label(name).tooltip(name).tab_index(0).focus_ring(t.ring, -2).size(26).rounded(13).flex().items_center().justify_center()
        .cursor_pointer().active(s => s.opacity(0.7)).on_click(action).child(svg(`mods/workspace-chrome/${key}.svg`).size(16).text_color(t.muted));
    return h_flex().h(28).px(1).items_center().rounded(14).bg(t.control)
      .child(end("minus", "Decrease", onMinus))
      .child(div().w(50).text_size(12.5).font_family(mono()).text_color(t.foreground).flex().justify_center().child(value))
      .child(end("plus", "Increase", onPlus));
  },

  toggle(t, id, on, onClick, label = "On") {
    return toggle(t, id, label, on, onClick);
  },

  segmented(t, id, options, current, select) {
    return segmented(t, id, options, current, select);
  },
};
