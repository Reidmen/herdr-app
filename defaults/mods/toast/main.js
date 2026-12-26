// How notifications look. Anything can post one with notify({ title, body,
// level, icon, action }); replace this mod to restyle them all. Click to
// run its action (e.g. go to the agent) and dismiss it.

import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { props, closeOverlay, run, theme } from "herdr";
import { pill } from "./button.js";
import { stateMark } from "./reason.js";
import { Entrances, TOAST } from "./motion.js";

// A failed notice is red where the theme tells it from a request.
const DOT = { error: "error", warning: "working", success: "done", info: "accent" };

// Herdr's own alerts carry a state: the agent's mark, its name, the glyph and
// word its row shows, what it asks, and Review, which only opens the terminal.
function alert(t, p) {
  const open = () => {
    if (p.action?.name) run(p.action.name, p.action.args ?? {});
    closeOverlay(p.overlay);
  };
  const line = (text) => div().truncate().child(text);
  const program = p.program;
  const mark = !program?.icon ? null
    : program.tint ? svg(program.icon).size(24).flex_none().text_color(t.foreground)
      : image(program.icon).size(24).flex_none();
  return h_flex()
    .id("toast")
    .w_full()
    .min_h(70)
    .flex_none()
    .py(12)
    .pl(16)
    .pr(12)
    .gap(12)
    .items_center()
    .bg(t.popover)
    .cursor_pointer()
    .hover((s) => s.bg(t.hover))
    .on_click(open)
    .when(Boolean(mark), (el) => el.child(mark))
    .child(v_flex()
      .flex_1()
      .min_w_0()
      .gap(2)
      .child(line(p.name ?? p.title).font_semibold().text_size(14).text_color(t.foreground))
      .child(stateMark(t, p.state, { size: 13 }))
      .when(Boolean(p.request || p.place), (el) => el.child(line(p.request || p.place).text_size(12).text_color(t.muted))))
    // Passive: the terminal under the toast keeps the keyboard.
    .child(pill(t, "toast-review", "eye", "Review", (_e, cx) => { cx.stop_propagation(); open(); },
      { kind: "main", small: true, passive: true }));
}

export default class Toast extends View {
  init(_props, cx) {
    this.arrival = new Entrances(cx?.timer).arrive();
  }

  // It slides in from the edge once.
  render(cx) {
    const here = this.arrival?.here ?? true;
    return this.draw(cx).relative().left(here ? 0 : 24).opacity(here ? 1 : 0).transition("left", TOAST).transition("opacity", TOAST);
  }

  draw(cx) {
    const t = theme();
    const p = props() ?? {};
    if (p.state) return alert(t, p);
    const login = /^([a-z0-9][a-z0-9_.-]{0,31}) needs login; run hc machine login \1$/.exec(p.body ?? "");
    const command = login ? `hc machine login ${login[1]}` : null;
    const text = (value) => p.fitHeight
      ? div().child(value)
      : div().truncate().child(typeof value === "string" ? value.split("\n", 1)[0] : value);
    return h_flex()
      .id("toast")
      .when(p.fitHeight, (el) => el.w_full().min_h(70).flex_none().py(12))
      .when(!p.fitHeight, (el) => el.size_full())
      .px(18)
      .gap(12)
      .items_center()
      .bg(t.popover)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_click(() => {
        if (p.action?.name) run(p.action.name, p.action.args ?? {});
        closeOverlay(p.overlay);
      })
      .child(p.icon ? image(p.icon).w(16).h(16).flex_none() : div().size(8).rounded(4).flex_none().bg(t[DOT[p.level] ?? "accent"] ?? t.blocked))
      .child(
        v_flex()
          .flex_1()
          .overflow_hidden()
          .child(text(login ? `${login[1]} needs a login: run` : p.title ?? "").font_semibold().text_size(13).text_color(t.foreground))
          .when(!login && Boolean(p.body), (el) => el.child(text(p.body).text_size(12).text_color(t.muted)))
          .when(Boolean(login), (el) => el.child(h_flex().gap(8).items_center()
            .child(div().flex_1().min_w(0).truncate().tooltip(command).text_size(12).text_color(t.muted).child(command))
            // Passive: the terminal under the toast keeps the keyboard.
            .child(pill(t, "toast-login-copy", this.copied ? "check" : "copy", this.copied ? "Copied" : "Copy",
              (_e, cx) => { cx.stop_propagation(); cx.write_to_clipboard(command); this.copied = true; cx.notify(); },
              { small: true, passive: true })))),
      );
  }
}
