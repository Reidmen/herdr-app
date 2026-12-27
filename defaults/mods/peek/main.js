// The top of the peek card (the agents list opens one for a helper, and so does
// a terminal address in text): who it is, how it's doing, Show and ✕. Show goes
// to its pane, or gives it one: a tab in a space on its machine (the shown one,
// else its nearest ancestor's, else the first).
// Props: { terminal, overlay }.

import { View, div, image, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { agents, terminals, panes, spaces, machines, shared, run, theme, props, closeOverlay } from "herdr";
import { telling } from "./name.js";
import { circle, pill } from "./button.js";
import { reader, stateMark } from "./reason.js";

// The icon from the app's program table: a one-color glyph or a picture.
function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

export default class Peek extends View {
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
    const pic = icon(k?.program, 16, t.muted);
    const home = panes().some((p) => p.terminal === terminal);
    const space = home ? null : this.keepSpace(terminal, k?.parent);
    const stop = (_e, cx) => cx.stop_propagation();
    return h_flex()
      .size_full()
      .pl(16)
      .pr(2)
      .pt(4)
      .gap(8)
      .items_center()
      .bg(t.popover)
      .when(Boolean(pic), (el) => el.child(pic))
      // Never its address: what it is called, or which program it is.
      .child(div().flex_1().min_w(0).truncate().text_size(13).text_color(t.muted).child(k?.name || telling(k) || k?.template || k?.program?.name || "Helper"))
      .when(Boolean(seen.state) && seen.state !== "seen", (el) => el.child(stateMark(t, seen.state)))
      .when(home || Boolean(space), (el) =>
        el.child(
          pill(t, "keep", "mods/pane/zoom.svg", "Show", () => {
            if (space && !space.active) run("space.select", { id: space.id });
            run(home ? "pane.focus" : "terminal.keep", { terminal });
            closeOverlay(overlay);
          }, { small: true }).tooltip(home ? "Go to its pane" : "Give it a tab").on_mouse_down("left", stop),
        ),
      )
      .child(circle(t, "close", "x", "Close", () => closeOverlay(overlay), { size: 28, glyph: 16 }).on_mouse_down("left", stop));
  }
}
