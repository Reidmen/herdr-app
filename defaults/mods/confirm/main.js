// Asks before something destructive. Opened as a dialog with props
// { title, detail, command: { name, args } }: Enter confirms (runs the
// command), Esc cancels.
//
// Herdr's close questions also pass ends: [{ terminal, name, state, status,
// helper }], the programs the command ends. Then the buttons are "Keep
// running" (focused first, so Enter never destroys) and "End and close";
// Tab or the arrows move between them.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { run, props, closeOverlay, terminals, theme } from "herdr";

const ICONS = "mods/workspace-chrome/";

const STATES = { working: "working", blocked: "asking", error: "failed", done: "finished", idle: "idle" };

// What a program does now. The question says what was true when it was asked
// until the program reports something else.
function stateNow(end) {
  const status = terminals().find((t) => t.address === end.terminal)?.status;
  if (status && status !== end.status) return STATES[status] ?? end.state;
  return end.state ?? STATES[end.status];
}

const WORDS = { working: "Working", asking: "Needs an answer", failed: "Error", finished: "Finished", idle: "Idle" };
const SENTENCES = {
  working: "is still working",
  asking: "is waiting for your answer",
  failed: "stopped on an error",
  finished: "has finished",
  idle: "is idle",
};

export default class Confirm extends View {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.handle.focus();
    this.at = "keep";
    // Tab is the window's own focus key: here it moves between the two pills.
    cx.bind_keys(["tab", "shift-tab"].map((keystroke) => ({ keystroke, action: "confirm-other", context: "HerdrConfirm" })));
  }

  move(to, cx) {
    this.at = to;
    cx.notify();
  }

  keep() {
    closeOverlay(props().overlay);
  }

  yes() {
    const p = props();
    closeOverlay(p.overlay);
    run(p.command.name, p.command.args ?? {});
  }

  key(e, cx) {
    const ends = props().ends;
    if (e.key === "escape") this.keep();
    else if (e.key === "enter" || (ends && e.key === "space")) {
      if (ends && this.at === "keep") this.keep();
      else this.yes();
    } else if (ends && ["left", "right"].includes(e.key)) this.move(e.key === "left" ? "keep" : "end", cx);
    else return;
    cx.stop_propagation();
  }

  row(t, end) {
    const state = stateNow(end);
    const [icon, color] = {
      working: ["spinner", t.working],
      asking: ["user-exclamation-filled", t.ask ?? t.blocked],
      failed: ["alert-circle-filled", t.error ?? t.blocked],
      finished: ["circle-check-filled", t.done],
    }[state] ?? ["circle", t.dim];
    return h_flex()
      .id(`end-${end.terminal}`)
      .flex_none()
      .h(24)
      .gap(8)
      .items_center()
      .child(svg(`${ICONS}${icon}.svg`).size(16).flex_none().text_color(color))
      .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(end.helper ? `${end.name}, a helper` : end.name))
      .child(div().flex_none().text_size(12).text_color(state ? color : t.dim).child(WORDS[state] ?? "Running"));
  }

  body(t, p) {
    const ends = p.ends ?? [];
    const space = p.command?.name === "space.close";
    const text = (s) => div().flex_none().child(s);
    const box = v_flex().id("body").flex_1().min_h(0).gap(6).overflow_y_scrollbar().text_color(t.muted);
    if (space || !ends.length) return box.child(text(p.detail ?? "")).children(ends.map((end) => this.row(t, end)));
    if (ends.length === 1) {
      const [end] = ends;
      const place = p.command?.name === "tab.close" ? "tab" : "pane";
      const doing = SENTENCES[stateNow(end)] ?? "is running";
      const where = end.helper ? "" : ` in this ${place}`;
      return box.child(text(`${end.name} ${doing}${where}. Closing ends it.`));
    }
    return box.child(text("Closing ends all of these.")).children(ends.map((end) => this.row(t, end)));
  }

  // A pill: icon, then word. The one with the keyboard wears a ring.
  pill(t, id, icon, label, bg, fg, onClick) {
    return h_flex()
      .id(id)
      .h(32)
      .pl(14)
      .pr(18)
      .gap(8)
      .items_center()
      .rounded(16)
      .border_2()
      .border_color(this.at === id ? t.ring : "#00000000")
      .bg(bg)
      .text_color(fg)
      .font_semibold()
      .cursor_pointer()
      .hover((s) => s.opacity(0.88))
      .on_click(onClick)
      .child(svg(`${ICONS}${icon}.svg`).size(16).text_color(fg))
      .child(label);
  }

  buttons(t, p) {
    const row = h_flex().flex_none().justify_end().gap(8).text_size(13);
    if (p.ends) {
      const danger = t.error ?? t.blocked;
      return row
        .child(this.pill(t, "keep", "play", "Keep running", t.raised, t.foreground, () => this.keep()))
        .child(this.pill(t, "end", "trash", "End and close", `${danger.slice(0, 7)}29`, danger, () => this.yes()));
    }
    const button = (id, label, bg, fg, onClick) =>
      h_flex().id(id).h(32).px(14).items_center().rounded(8).border_1().border_color(id === "no" ? t.input : bg).bg(bg).text_color(fg).cursor_pointer().hover((s) => s.opacity(0.88)).on_click(onClick).child(label);
    return row
      .text_size(12)
      .child(button("no", "Cancel", t.raised, t.foreground, () => this.keep()))
      .child(button("yes", "Confirm", t.solid, t.solid_foreground, () => this.yes()));
  }

  render(_cx) {
    const t = theme();
    const p = props() ?? {};
    return v_flex()
      .id("confirm")
      .track_focus(this.handle)
      .key_context("HerdrConfirm")
      .on_action("confirm-other", (_e, cx) => this.move(this.at === "keep" && p.ends ? "end" : "keep", cx))
      .on_key_down((e, cx) => this.key(e, cx))
      .size_full()
      .min_h(0)
      .p(18)
      .gap(12)
      .rounded(8)
      .bg(t.popover)
      .text_size(13)
      .child(h_flex().items_center().child(div().flex_1().min_w(0).truncate().text_size(15).font_semibold().text_color(t.foreground).child(p.title ?? "Are you sure?")).child(div().text_size(11).text_color(t.dim).child("Esc")))
      .child(this.body(t, p))
      .child(this.buttons(t, p));
  }
}
