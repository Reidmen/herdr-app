// Terminals pane header; props: { pane, terminal }.

import { View, div, svg, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { panes, props, run, home, theme, openOverlay, layout, agents, terminals, machines, shared } from "herdr";
import { pill } from "./button.js";
import { NARROW, note, tick, watch } from "./esc.js";
import { reader } from "./reason.js";

// The frame's own greys, whatever theme is on.
const INK = { dim: "#5d6168", hover: "#ffffff0d", foreground: "#d6d8db" };

function folder(cwd) {
  if (!cwd) return "";
  const h = home();
  return cwd === h ? "~" : cwd.startsWith(h + "/") ? "~" + cwd.slice(h.length) : cwd;
}

export default class TerminalsPane extends View {
  init(_props, cx) { tick(this, cx); }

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

  render() {
    const p = this.me();
    if (!p) return div();
    const pane = p.pane;
    const g = p.program;
    const seen = reader(agents(), terminals(), machines(), shared("machines.link"), Date.now())(p.terminal);
    const esc = watch(this, p.terminal, seen);
    const where = folder(p.cwd);
    // Shells often put the folder in their title already.
    const title = p.title || "shell";
    const dir = where && !title.includes(where) && !/^[~/]/.test(title) ? where : "";
    return h_flex()
      .id(`tm-head-${pane}`)
      .size_full()
      .pl(12)
      .pr(8)
      .gap(8)
      .items_center()
      .text_size(14)
      .on_click(() => run("pane.focus", { pane }))
      .on_size_change(({ width }, cx) => {
        if (this.narrow === width < NARROW) return;
        this.narrow = width < NARROW;
        cx.notify();
      })
      .when(Boolean(g?.icon), (el) =>
        el.child(g.tint ? svg(g.icon).size(16).flex_none().text_color("#d6d8db") : image(g.icon).w(16).h(16).flex_none()),
      )
      .child(div().flex_none().max_w(320).truncate().font_semibold().text_color(p.focused ? "#e8e9eb" : "#a9adb3").child(title))
      .child(div().flex_1().truncate().text_color("#8b8f95").child(dir))
      .when(Boolean(esc), el => el.child(note(theme(), esc, `th-esc-${pane}`, pill, p.terminal, this.narrow)))
      .child(this.more(INK, p, title));
  }
}
