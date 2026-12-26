// Terminals pane header; props: { pane, terminal }.

import { View, div, svg, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { panes, props, run, home } from "herdr";


function folder(cwd) {
  if (!cwd) return "";
  const h = home();
  return cwd === h ? "~" : cwd.startsWith(h + "/") ? "~" + cwd.slice(h.length) : cwd;
}

export default class TerminalsPane extends View {
  me() {
    return panes().find((p) => p.pane === props()?.pane);
  }

  button(id, icon, label, command, args) {
    return div()
      .id(id)
      .p(3)
      .rounded(5)
      .text_color("#5d6168")
      .cursor_pointer()
      .accessibility_label(label)
      .tooltip(label)
      .hover((s) => s.bg("#ffffff0d").text_color("#d6d8db"))
      .on_click((_e, cx) => {
        cx.stop_propagation();
        run(command, args);
      })
      .child(svg(icon).size(16));
  }

  render() {
    const p = this.me();
    if (!p) return div();
    const pane = p.pane;
    const g = p.program;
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
      .when(Boolean(g?.icon), (el) =>
        el.child(g.tint ? svg(g.icon).size(16).flex_none().text_color("#d6d8db") : image(g.icon).w(16).h(16).flex_none()),
      )
      .child(div().flex_none().max_w(320).truncate().font_semibold().text_color(p.focused ? "#e8e9eb" : "#a9adb3").child(title))
      .child(div().flex_1().truncate().text_color("#8b8f95").child(dir))
      .child(this.button(`th-r-${pane}`, "mods/pane/split-right.svg", "Split right", "pane.split", { direction: "right", pane }))
      .child(this.button(`th-d-${pane}`, "mods/pane/split-down.svg", "Split down", "pane.split", { direction: "down", pane }))
      .child(this.button(`th-z-${pane}`, p.zoomed ? "mods/workspace-chrome/layout-grid.svg" : "mods/pane/zoom.svg", p.zoomed ? "Show all panes" : "Zoom pane", "pane.zoom", { pane }))
      .child(this.button(`th-x-${pane}`, "mods/workspace-chrome/x.svg", "Close pane", "pane.close", { pane }));
  }
}
