// Settings / Input: the keys a person meets first, by name, in four groups; and
// on a Mac what Option does. The rest are on a page of their own.
import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { keys, run, settings, window } from "herdr";
import { KEY_GROUPS, bindingOf } from "../keys.js";
import { keycap } from "../menu-panel.js";
import { formatShortcut } from "../shortcut.js";

export const inputPage = {
  input(t) {
    const mac = window()?.platform === "macos";
    const bound = keys();
    // Two groups beside each other where a name still fits before its key.
    const width = this.width ? this.width / (settings()?.zoom ?? 1) : Infinity;
    const beside = width - (this.alone ? 0 : width < 720 ? 200 : 290) >= 560;
    const group = ([title, rows]) => v_flex().when(beside, (el) => el.flex_1().flex_basis(0)).when(!beside, (el) => el.w_full()).min_w(0)
      .child(div().pb(6).text_size(14).line_height("18.9px").text_color(t.dim).child(title))
      .children(rows.map(([name, action, icon, prefer]) => {
        const binding = bindingOf(bound, action, prefer);
        return h_flex().id("st-key-" + action).h(34).flex_none().pl(1).gap(11).items_center()
          .child(svg(icon).size(16).flex_none().text_color(t.muted))
          .child(div().flex_1().min_w(0).truncate().text_size(13.5).text_color(t.foreground).child(name))
          .child(binding ? keycap(t, formatShortcut(binding, mac)) : div().flex_none().text_size(12.5).text_color(t.dim).child("Not set"));
      }));
    const pairs = beside ? [KEY_GROUPS.slice(0, 2), KEY_GROUPS.slice(2)] : KEY_GROUPS.map((one) => [one]);
    return v_flex().w_full().gap(28)
      .children(pairs.map((pair) => h_flex().w_full().px(20).items_start().gap(56).children(pair.map(group))))
      .child(h_flex().px(20)
        .child(this.button(t, "st-all-keys", "All keys", () => run("mod.open", { name: "help" }), "secondary", "keyboard")))
      .when(mac, (el) => el.child(this.keyboard(t)));
  },
};
