// Asks before something destructive. Opened as a dialog with props
// { title, detail, command: { name, args } }: Enter confirms (runs the
// command), Esc cancels.
//
// Herdr's close questions also pass ends: [{ terminal, name, state, helper, job }],
// the programs the command ends (state: a reason.js state, or null; job: true for
// one a shell runs behind its prompt). Then the buttons are "Keep
// running" (focused first, so Enter never destroys) and "End and close";
// Tab or the arrows move between them.

import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { run, props, closeOverlay, agents, terminals, machines, shared, theme } from "herdr";
import { pill } from "./button.js";
import { linkOf, machineOf, reader, stateMark } from "./reason.js";
import { CLOSING, ENDING, beyond, lost, question } from "./question.js";

// What a program does now, in the state its row shows: "ended" for one that went,
// and for an agent that left its shell behind; null for a plain one that runs.
function stateNow(end) {
  const all = terminals(), links = shared("machines.link");
  // Out of reach, its machine may list nothing at all: that isn't an end.
  const link = linkOf(machineOf(end.terminal), machines(), links);
  if (link) return link;
  // A job is no program of its own to the core: it is there while its shell is.
  if (end.job) return all.some((k) => k.address === end.terminal && (k.state ?? "live") === "live") ? null : "ended";
  const { state } = reader(agents(), all, machines(), links, Date.now())(end.terminal);
  const alive = all.some((k) => k.address === end.terminal && (k.state ?? "live") === "live");
  if (!alive || (!state && end.state)) return "ended";
  return state === "seen" ? "idle" : state;
}

// A line starts after the glyph on it: no-break spaces hold its place (each a
// quarter of the text's size in the app's font), so the next lines start at the edge.
const INDENT = "\u00a0".repeat(6);

// More than are counted at a glance.
const MANY = 5;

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

  act(p) {
    return p.command?.name === "terminal.kill" ? ENDING : CLOSING;
  }

  // The machine these run on can't be reached, so nothing can be ended.
  stuck() {
    return (props().ends ?? []).some((end) => lost(stateNow(end)));
  }

  yes() {
    const p = props();
    if (this.stuck()) return;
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

  // A program's glyph and word, the same as its row's. A plain one has no state,
  // as in the list: null, where only the word was asked for.
  mark(t, state, word) {
    if (!state) return word === null ? svg("icons/shell.svg").size(16).flex_none().text_color(t.dim) : null;
    return stateMark(t, state, word === null ? { word } : {}) ?? h_flex().flex_none().gap(5).items_center().text_color(t.dim)
      .child(svg("mods/workspace-chrome/circle.svg").size(16).flex_none().text_color(t.dim))
      .when(word !== null, (el) => el.child(div().text_size(13).child("Ended")));
  }

  // The program's own mark, a shell's for one that has none. One that ended keeps its mark.
  program(t, end, size) {
    if (end.job) return svg("icons/shell.svg").size(size).flex_none().text_color(t.muted);
    const seen = this.marks ??= {}, { terminal } = end; // terminal -> its program, as last seen
    if (!seen[terminal] || stateNow(end) !== "ended") seen[terminal] = terminals().find((k) => k.address === terminal)?.program ?? seen[terminal];
    const program = seen[terminal];
    if (!program?.icon) return svg("icons/shell.svg").size(size).flex_none().text_color(t.muted);
    return program.tint ? svg(program.icon).size(size).flex_none().text_color(t.foreground) : image(program.icon).size(size).flex_none();
  }

  row(t, end, i) {
    const mark = this.mark(t, stateNow(end));
    const maybe = mark ? null : end.unread && end.held ? "Maybe an editor or pager" : end.stays ? "May go on" : null;
    return h_flex()
      .id(end.job ? `end-${end.terminal}-${i}` : `end-${end.terminal}`)
      .tooltip(end.name)
      .flex_none()
      .h(24)
      .gap(10)
      .items_center()
      .child(this.program(t, end, 16))
      // A long name gives way, never what it is.
      .child(h_flex().flex_1().min_w(0).text_color(t.foreground)
        .child(div().min_w(0).truncate().child(end.name))
        .when(Boolean(end.helper), (el) => el.child(div().flex_none().child(", a helper"))))
      // Where a state would stand: what can't be told for sure.
      .when(Boolean(maybe), (el) => el.child(div().flex_none().text_size(13).text_color(t.dim).child(maybe)))
      .when(Boolean(mark), (el) => el.child(mark));
  }

  body(t, p) {
    const ends = p.ends ?? [];
    const space = p.command?.name === "space.close", act = this.act(p);
    const rows = () => ends.map((end, i) => this.row(t, end, i));
    const text = (s) => div().flex_none().child(s);
    const box = v_flex().id("body").flex_1().min_h(0).gap(6).overflow_y_scrollbar().text_size(14).line_height("20.3px").text_color(t.muted);
    const away = ends.find((end) => lost(stateNow(end)));
    if (away && ends.length > 1) return box.child(text(beyond(machineOf(away.terminal), stateNow(away)))).children(rows());
    if (space || !ends.length) return box.child(text(p.detail ?? "")).children(rows());
    if (ends.length === 1) {
      const [end] = ends;
      const state = stateNow(end);
      // The state's glyph leads the sentence that says it.
      return box.child(div().relative().flex_none().child(`${INDENT}${question(end, state, machineOf(end.terminal), act)}`)
        .child(div().absolute().left(0).top(2).child(this.mark(t, state, null))));
    }
    // A long list scrolls: how many is said first.
    const which = ends.some((end) => end.stays) ? "these, but for what may go on" : ends.length > MANY ? `all ${ends.length} of these` : "all of these";
    return box.child(text(`${act.does} ends ${which}.`)).children(rows());
  }

  // The dialog keeps the keyboard and rings the pill it is on, so the pills
  // never take it themselves: Enter must not end anything by accident.
  buttons(t, p) {
    const row = h_flex().flex_none().pt(18).gap(6);
    const passive = { passive: true };
    const half = (el) => el.flex_1().min_w(0);
    if (p.ends) {
      const off = this.stuck();
      return row
        .child(half(pill(t, "keep", "play", "Keep running", () => this.keep(), { ...passive, focused: this.at === "keep" })))
        .child(half(pill(t, "end", "trash", this.act(p).label, () => this.yes(), { ...passive, kind: "danger", off, focused: this.at === "end" })));
    }
    return row
      .child(half(pill(t, "no", "x", "Cancel", () => this.keep(), passive)))
      .child(half(pill(t, "yes", "check", "Confirm", () => this.yes(), { ...passive, kind: "main" })));
  }

  render(_cx) {
    const t = theme();
    const p = props() ?? {};
    // Closing one program: its own mark beside the question.
    const mark = p.ends?.length === 1 ? this.program(t, p.ends[0], 24) : null;
    return v_flex()
      .id("confirm")
      .track_focus(this.handle)
      .key_context("HerdrConfirm")
      .on_action("confirm-other", (_e, cx) => this.move(this.at === "keep" && p.ends ? "end" : "keep", cx))
      .on_key_down((e, cx) => this.key(e, cx))
      .size_full()
      .min_h(0)
      .p(22)
      .child(h_flex().flex_none().pb(8).gap(10).items_center()
        .when(Boolean(mark), (el) => el.child(mark))
        .child(div().flex_1().min_w(0).text_size(18).line_height("24.3px").font_bold().text_color(t.foreground).child(p.title ?? "Are you sure?")))
      .child(this.body(t, p))
      .child(this.buttons(t, p));
  }
}
