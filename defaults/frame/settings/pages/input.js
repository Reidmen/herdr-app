// Settings / Keys: the keys a person meets first, by name, in four groups; and
// on a Mac what Option does. The rest are on a page of their own.
import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { keys, run, window } from "herdr";
import { KEY_GROUPS, bindingOf } from "../keys.js";
import { keycap } from "../menu-panel.js";
import { formatShortcut } from "../shortcut.js";

export const inputPage = {
  input(t) {
    const mac = window()?.platform === "macos";
    const bound = keys();
    const group = ([title, rows]) => v_flex().flex_1().flex_basis(0).min_w(0)
      .child(div().pb(6).text_size(14).line_height("18.9px").text_color(t.dim).child(title))
      .children(rows.map(([name, action, icon, prefer]) => {
        const binding = bindingOf(bound, action, prefer);
        return h_flex().id("st-key-" + action).h(34).flex_none().pl(1).gap(11).items_center()
          .child(svg(icon).size(16).flex_none().text_color(t.muted))
          .child(div().flex_1().min_w(0).truncate().text_size(13.5).text_color(t.foreground).child(name))
          .child(binding ? keycap(t, formatShortcut(binding, mac)) : div().flex_none().text_size(12.5).text_color(t.dim).child("Not set"));
      }));
    const pairs = [KEY_GROUPS.slice(0, 2), KEY_GROUPS.slice(2)];
    return v_flex().w_full().gap(28)
      .children(pairs.map((pair) => h_flex().w_full().items_start().gap(56).children(pair.map(group))))
      .child(h_flex().flex_wrap().items_center().gap(12)
        .child(this.button(t, "st-all-keys", "All keys", () => run("mod.open", { name: "help" }), "secondary", "keyboard"))
        .child(div().text_size(12.5).text_color(t.dim).child("Change any of them in keys.json.")))
      .when(mac, (el) => el.child(this.keyboard(t)));
  },
};
