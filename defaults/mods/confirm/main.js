// Asks before something destructive. Opened as a dialog with props
// { title, detail, command: { name, args } }: Enter confirms (runs the
// command), Esc cancels.
//
// Herdr's close questions also pass ends: [{ terminal, name, state, helper }],
// the programs the command ends (state: a reason.js state, or null). Then the buttons are "Keep
// running" (focused first, so Enter never destroys) and "End and close";
// Tab or the arrows move between them.

import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { run, props, closeOverlay, agents, terminals, machines, shared, theme } from "herdr";
import { pill } from "./button.js";
import { reader, stateMark } from "./reason.js";
import { CONFIRM, Entrances } from "./motion.js";

// What a program does now, in the state its row shows; what was true when the
// question was asked, for one that is gone.
function stateNow(end) {
  const { state } = reader(agents(), terminals(), machines(), shared("machines.link"), Date.now())(end.terminal);
  const now = state ?? end.state;
  return now === "seen" ? "idle" : now;
}

const SENTENCES = {
  permission: "is asking for permission",
  question: "has a question for you",
  signin: "needs you to sign in",
  needs: "is waiting for you",
  error: "stopped on an error",
  working: "is still working",
  done: "has finished",
  idle: "is idle",
  offline: "can't be reached",
  reconnecting: "can't be reached",
  refused: "can't be reached",
};

export default class Confirm extends View {
  init(_props, cx) {
    this.arrival = new Entrances(cx.timer).arrive();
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

  // A program's glyph and word, the same as its row's; a plain one just runs.
  mark(t, state) {
    return stateMark(t, state, { size: 12 }) ?? h_flex().flex_none().gap(5).items_center().text_color(t.dim)
      .child(svg("mods/workspace-chrome/circle.svg").size(16).flex_none().text_color(t.dim))
      .child(div().text_size(12).child("Running"));
  }

  row(t, end) {
    return h_flex()
      .id(`end-${end.terminal}`)
      .flex_none()
      .h(24)
      .gap(8)
      .items_center()
      .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(end.helper ? `${end.name}, a helper` : end.name))
      .child(this.mark(t, stateNow(end)));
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
      const state = stateNow(end);
      const doing = SENTENCES[state] ?? "is running";
      const where = end.helper ? "" : ` in this ${place}`;
      return box.child(h_flex().flex_none().child(this.mark(t, state))).child(text(`${end.name} ${doing}${where}. Closing ends it.`));
    }
    return box.child(text("Closing ends all of these.")).children(ends.map((end) => this.row(t, end)));
  }

  // The dialog keeps the keyboard and rings the pill it is on, so the pills
  // never take it themselves: Enter must not end anything by accident.
  buttons(t, p) {
    const row = h_flex().flex_none().justify_end().gap(8);
    const passive = { passive: true };
    if (p.ends) {
      return row
        .child(pill(t, "keep", "play", "Keep running", () => this.keep(), { ...passive, selected: this.at === "keep" }))
        .child(pill(t, "end", "trash", "End and close", () => this.yes(), { ...passive, kind: "danger", selected: this.at === "end" }));
    }
    return row
      .child(pill(t, "no", "x", "Cancel", () => this.keep(), passive))
      .child(pill(t, "yes", "check", "Confirm", () => this.yes(), { ...passive, kind: "main" }));
  }

  render(_cx) {
    const t = theme();
    const p = props() ?? {};
    // The question slides up into place once; the dimmed ground is the app's own.
    const here = this.arrival?.here ?? true;
    // Closing one program: its own mark beside the question.
    const program = p.ends?.length === 1 ? terminals().find((k) => k.address === p.ends[0].terminal)?.program : null;
    const mark = !program?.icon ? null
      : program.tint ? svg(program.icon).size(24).flex_none().text_color(t.foreground) : image(program.icon).size(24).flex_none();
    return v_flex()
      .id("confirm")
      .relative()
      .top(here ? 0 : 8)
      .opacity(here ? 1 : 0)
      .transition("top", CONFIRM)
      .transition("opacity", CONFIRM)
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
      .child(h_flex().gap(10).items_center().when(Boolean(mark), (el) => el.child(mark)).child(div().flex_1().min_w(0).truncate().text_size(15).font_semibold().text_color(t.foreground).child(p.title ?? "Are you sure?")).child(div().text_size(11).text_color(t.dim).child("Esc")))
      .child(this.body(t, p))
      .child(this.buttons(t, p));
  }
}
