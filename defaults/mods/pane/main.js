// A pane's header, for layouts that frame their panes:
//   { "tab": "active", "pane": { "header": { "content": { "mod": "pane" } } } }
// Shows the program's icon (the app's program table), the agent's name or
// the terminal's title, the folder, and the agent's status; buttons split, zoom and close
// this pane. Props from the app: { pane, terminal }. Click: focus the pane.

import { View, div, svg, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { panes, props, run, theme, home, layout, openOverlay, agents, terminals, machines, shared, window } from "herdr";
import { pill } from "./button.js";
import { NARROW, note, tick, watch } from "./esc.js";
import { elapsed, reader, stateMark } from "./reason.js";
import { Entrances, GLYPH } from "./motion.js";

// Match the first visible tab frame, including the active child of a stack.
function paneFrame(node) {
  if (!node || node.hidden) return null;
  if (node.content?.tab && node.content.pane) return node.content.pane;
  let children = node.children ?? [];
  if (node.type === "stack") {
    const visible = children.filter(child => !child.hidden);
    children = [visible.find(child => child.id === node.active) ?? visible[0]];
  }
  for (const child of children) {
    const frame = paneFrame(child);
    if (frame) return frame;
  }
  return null;
}

function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

function folder(cwd) {
  if (!cwd) return "";
  const h = home();
  return cwd === h ? "~" : cwd.startsWith(h + "/") ? "~" + cwd.slice(h.length) : cwd;
}

export default class Pane extends View {
  init(_props, cx) {
    this.motion = new Entrances(cx.timer);
    // A working pane counts its turn to the second.
    cx.timer.every(1000, (cx) => { if (this.counting && window()?.visible) cx.notify(); });
    tick(this, cx);
  }

  me() {
    return panes().find((p) => p.pane === props()?.pane);
  }

  // One round More button: split, zoom, close and the rest are in the pane menu,
  // with their icons and shortcuts.
  more(t, p, name) {
    return div()
      .id(`ph-more-${p.pane}`)
      .size(32)
      .flex_none()
      .flex()
      .items_center()
      .justify_center()
      .rounded(16)
      .text_color(t.dim)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .active((s) => s.opacity(0.7))
      .accessibility_label(`More actions for ${name}`)
      .tooltip("More")
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        cx.stop_propagation();
        openOverlay({ mod: layout()?.terminal_menu ?? "menu", kind: "popup", width: 260, height: 320,
          props: { tab: "pane", target: { pane: p.pane, terminal: p.terminal } } });
      })
      .child(svg("mods/workspace-chrome/ellipsis.svg").size(20));
  }

  // The pane's state: its glyph and word, or the ring with how long the turn has run.
  statusMark(t, terminal) {
    const seen = reader(agents(), terminals(), machines(), shared("machines.link"), Date.now())(terminal);
    this.counting = seen.state === "working";
    if (!seen.state || seen.state === "seen" || seen.state === "idle") return null;
    const word = seen.state === "working" && seen.since ? elapsed(Date.now() - seen.since) : undefined;
    const mark = stateMark(t, seen.state, word ? { word } : {});
    // A state that changed fades its new glyph and word in, where they stand.
    const entry = this.motion?.of("state", seen.state);
    if (!entry?.n) return mark;
    return div().id(`turned-${terminal}-${entry.n}`).flex_none().opacity(entry.here ? 1 : 0).transition("opacity", GLYPH).child(mark);
  }

  render(cx) {
    const t = theme();
    const p = this.me();
    if (!p) return div();
    const name = p.name || ((p.program?.agent || p.program?.shell) && p.program.name) || p.title || p.program?.name || "shell";
    const pic = icon(p.program, 16, t.dim);
    const st = p.status;
    const esc = watch(this, p.terminal, st);
    const state = this.statusMark(t, p.terminal);
    const pane = p.pane;
    const bottom = paneFrame(layout())?.header?.position === "bottom";
    return h_flex()
      .id(`pane-head-${pane}`)
      .size_full()
      .px(10)
      .gap(8)
      .items_center()
      .bg(t.background)
      .when(bottom, el => el.border_t(1))
      .when(!bottom, el => el.border_b(1))
      .border_color(t.border)
      .text_size(12)
      .on_click(() => run("pane.focus", { pane }))
      .on_size_change(({ width }, cx) => {
        if (this.narrow === width < NARROW) return;
        this.narrow = width < NARROW;
        cx.notify();
      })
      .when(Boolean(pic), (el) => el.child(pic))
      .child(div().flex_none().truncate().max_w(260).font_medium().text_color(t.foreground).child(name))
      .child(div().flex_1().truncate().text_color(t.dim).child(folder(p.cwd)))
      .when(Boolean(esc), el => el.child(note(t, esc, `ph-esc-${pane}`, pill, p.terminal, this.narrow)))
      // What became of an Esc says it already: one icon for one fact.
      .when(Boolean(state) && (!esc || esc === "sent"), el => el.child(state))
      .child(this.more(t, p, name));
  }
}
