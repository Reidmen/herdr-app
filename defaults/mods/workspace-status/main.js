import { View, div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { spaces, agents, terminals, machines, shared, theme, run, window, keys } from "herdr";
import { countCallers, reader } from "./reason.js";
import { formatShortcut } from "./shortcut.js";

export default class WorkspaceStatus extends View {
  // The palette key as actually bound, not a hardcoded one; without a
  // binding the hint stays useful ("commands") instead of lying.
  hint(t) {
    const b = keys().find((k) => k.section === "global" && k.action === "app.palette");
    const key = formatShortcut(b?.keys, window()?.platform === "macos");
    return key ? `${key}  commands` : "commands";
  }

  render() {
    const t = theme();
    const space = spaces().find(s => s.active);
    const list = agents();
    const all = terminals();
    const { asks, errors } = countCallers(list, all, reader(list, all, machines(), shared("machines.link"), Date.now()));
    const label = (icon, text) => h_flex().gap(6).items_center().child(svg(`mods/workspace-chrome/${icon}.svg`).size(16)).child(text);
    return h_flex().size_full().px(14).gap(16).items_center().bg(t.chrome).border_t(1).border_color(t.border).text_size(11.8).text_color(t.muted)
      .child(label("monitor", space?.machine ?? "This computer"))
      .when(Boolean(space?.branch), el => el.child(label("git-branch", space.branch)))
      .child(h_flex().gap(6).items_center().child(div().size(6).rounded(3).bg(t.dim)).child(`${list.length} ${list.length === 1 ? "agent" : "agents"}`)
        .when(asks > 0, el => el.child(div().text_color(t.blocked).child(`· ${asks} ${asks === 1 ? "needs" : "need"} you`)))
        .when(errors > 0, el => el.child(div().text_color(t.error ?? t.blocked).child(`· ${errors} ${errors === 1 ? "error" : "errors"}`))))
      .child(div().flex_1())
      .child(div().id("palette").text_color(t.dim).on_click(() => run("app.palette")).child(this.hint(t)));
  }
}
