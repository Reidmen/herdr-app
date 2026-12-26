// Settings > Input: the keys by name, grouped, and on a Mac what Option does.
import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { keys, run, window } from "herdr";
import { MONO } from "../ui.js";
import { KEY_GROUPS, bindingOf, caps } from "../keys.js";

export const inputPage = {
  keyCap(t, text) {
    return div().flex_none().px(7).h(22).flex().items_center().rounded(6).border_1().border_color(t.border)
      .bg(t.card).font_family(MONO).text_size(11).text_color(t.muted).child(text);
  },

  input(t) {
    const mac = window()?.platform === "macos";
    const bound = keys();
    const groups = h_flex().w_full().flex_wrap().items_start().gap(24)
      .children(KEY_GROUPS.map(([title, rows]) => v_flex().flex_grow(1).flex_basis(230).min_w(0)
        .child(div().pb(4).text_size(12).text_color(t.dim).child(title))
        .children(rows.map(([name, action, icon, prefer]) => {
          const binding = bindingOf(bound, action, prefer);
          return h_flex().id("st-key-" + action).h(32).gap(10).items_center()
            .child(svg(icon).size(16).flex_none().text_color(t.muted))
            .child(div().flex_1().min_w(0).truncate().text_size(14).text_color(t.foreground).child(name))
            .child(binding ? this.keyCap(t, caps(binding, mac)) : div().text_size(12).text_color(t.dim).child("Not set"));
        }))));
    return v_flex().w_full().gap(20)
      .child(groups)
      .child(h_flex().flex_wrap().items_center().gap(12)
        .child(this.button(t, "st-all-keys", "All keys", () => { this.closeWindow(); run("app.help"); }, "secondary", "keyboard"))
        .child(div().text_size(12).text_color(t.muted).child("Change any of them in keys.json.")))
      .when(mac, (el) => el.child(this.keyboard(t)));
  },
};
