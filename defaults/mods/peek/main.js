// The bar on top of a peeked agent (an overlay the agents list opens for a
// sub-agent, or a terminal address link): who it is and how it's doing, ↗ to
// go to its pane (or, without one, keep it as a tab in a space on its machine:
// the shown one, else its nearest ancestor's, else the first), ✕ to close.
// Props: { terminal, overlay }.

import { View, div, image, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { agents, terminals, panes, spaces, machines, shared, run, theme, props, closeOverlay, window, layoutOptions } from "herdr";
import { telling } from "./name.js";
import { pill } from "./button.js";
import { elapsed, reader, stateMark } from "./reason.js";

// The icon from the app's program table: a one-color glyph or a picture.
function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

export default class Peek extends View {
  init(_props, cx) {
    // A working agent's turn is counted to the second.
    cx.timer.every(1000, (cx) => { if (this.counting && window()?.visible) cx.notify(); });
  }

  term() {
    return terminals().find((t) => t.address === props()?.terminal);
  }

  // The same function as the sidebar's row.
  seen() {
    return reader(agents(), terminals(), machines(), shared("machines.link"), Date.now())(props()?.terminal);
  }

  // A pane stays on its terminal's machine (terminal.keep refuses another one's space).
  keepSpace(terminal, parent) {
    const machine = terminal?.includes("/") ? terminal.split("/")[0] : null;
    const all = spaces();
    const shown = all.find((s) => s.active) ?? all[0];
    if ((shown?.machine ?? null) === machine) return shown;
    const there = all.filter((s) => (s.machine ?? null) === machine);
    if (there.length < 2) return there[0];
    const allPanes = panes();
    const allTerminals = terminals();
    const seen = new Set();
    while (parent && !seen.has(parent)) {
      seen.add(parent);
      const tab = allPanes.find((p) => p.terminal === parent)?.tab;
      const space = there.find((s) => s.tabs.some((c) => c.id === tab));
      if (space) return space;
      parent = allTerminals.find((t) => t.address === parent)?.parent;
    }
    return there[0];
  }

  render() {
    const t = theme();
    const { terminal, overlay } = props() ?? {};
    const k = this.term();
    const seen = this.seen();
    this.counting = seen.state === "working";
    const word = seen.state === "working" && seen.since ? elapsed(Date.now() - seen.since) : undefined;
    const pic = icon(k?.program, 16, t.foreground);
    const parent = k?.parent ? terminals().find((p) => p.address === k.parent) : null;
    const home = panes().some((p) => p.terminal === terminal);
    const space = home ? null : this.keepSpace(terminal, k?.parent);
    return h_flex()
      .size_full()
      .px(12)
      .gap(8)
      .items_center()
      .bg(t.surface)
      .border_b(1)
      .border_color(t.border)
      .text_size(12)
      .when(Boolean(pic), (el) => el.child(pic))
      .child(div().truncate().font_semibold().text_color(t.foreground).child(k?.name || (layoutOptions().style === "flat" && telling(k)) || k?.template || k?.program?.name || terminal || ""))
      .when(Boolean(seen.state) && seen.state !== "seen", (el) => el.child(stateMark(t, seen.state, word ? { word, size: 12 } : { size: 12 })))
      .when(Boolean(parent), (el) => el.child(div().truncate().text_color(t.dim).child(`from ${parent.name || parent.address}`)))
      .child(div().flex_1())
      .when(home || Boolean(space), (el) =>
        el.child(
          pill(t, "keep", home ? "mods/pane/zoom.svg" : "app-window", home ? "Show" : "Keep", () => {
            if (space && !space.active) run("space.select", { id: space.id });
            run(home ? "pane.focus" : "terminal.keep", { terminal });
            closeOverlay(overlay);
          }, { small: true, passive: true }),
        ),
      )
      .child(div().id("close").size(28).flex_none().flex().items_center().justify_center().rounded(14)
        .text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
        .accessibility_label("Close").tooltip("Close")
        .on_click(() => closeOverlay(overlay))
        .child(svg("mods/workspace-chrome/x.svg").size(16)));
  }
}
