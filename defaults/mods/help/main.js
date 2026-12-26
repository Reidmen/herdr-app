// Every key, by what it does: a page of Settings / Keys. Type to filter, by
// name or by key. Reads keys.json through keys(); edit keys.json to change any.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState } from "gpui-base";
import { keys, props, closeOverlay, run, theme, window } from "herdr";
import { pill } from "./button.js";
import { describe } from "./command-names.js";
import { finder, nothing } from "./controls.js";
import { keycap } from "./menu-panel.js";
import { atEdge, crumbs, pastLights } from "./page.js";
import { formatShortcut } from "./shortcut.js";
import { surfaces } from "./surface.js";

const GROUPS = [["Pane", "Panes"], ["Tab", "Tabs"], ["Space", "Spaces"], ["Agent", "Agents"], ["Terminal", "Terminal"], ["Layout", "Layout"], ["App", "App"]];

// What each key does, one row an action with all its keys. bound: keys().
export function listed(bound, mac, filter = "") {
  const rows = new Map();
  for (const { section, keys: binding, action } of bound) {
    const said = describe(action);
    // A key that works only where one layout or mod shows says which.
    const place = /^(?:layout|mod):(.+)$/.exec(section)?.[1];
    const title = place ? `${said.title} (${place.replace(/[-_]/g, " ")})` : said.title;
    const id = `${section}/${title}`;
    if (!rows.has(id)) rows.set(id, { id, title, icon: said.icon, group: said.group, caps: [] });
    const cap = formatShortcut(binding, mac);
    if (!rows.get(id).caps.includes(cap)) rows.get(id).caps.push(cap);
  }
  const f = filter.trim().toLowerCase();
  const hits = [...rows.values()].filter((row) => !f || [row.title, row.group, ...row.caps].join(" ").toLowerCase().includes(f));
  const known = new Set(GROUPS.map(([group]) => group));
  return [...GROUPS.map(([group, title]) => [title, hits.filter((row) => row.group === group)]),
    ["Other", hits.filter((row) => !known.has(row.group))]].filter(([, found]) => found.length);
}

export default class Help extends View {
  init(_props, cx) {
    this.filter = "";
    this.input = InputState.new({ placeholder: "Find a key" });
    this.input.on("change", (_e, cx) => { this.filter = this.input.value(); cx.notify(); });
    this.input.focus();
    this.handle = cx.focus_handle();
  }

  close() {
    closeOverlay(props().overlay);
  }

  render() {
    const colors = theme();
    const t = { ...colors, ...surfaces(colors) };
    const groups = listed(keys(), window()?.platform === "macos", this.filter);
    return v_flex()
      .id("help")
      .track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key === "escape") { this.close(); cx.stop_propagation(); }
      })
      .size_full()
      .min_h(0)
      .bg(t.background)
      .child(crumbs(t, [
        { icon: "settings", label: "Settings", go: () => run("app.settings") },
        { icon: "keyboard", label: "Keys", go: () => run("app.help") },
        { label: "All keys" },
      ], { left: atEdge() ? pastLights() : 18, end: pill(t, "help-welcome", "hand", "Welcome", () => { this.close(); run("app.welcome"); }, { small: true }) }))
      .child(div().id("help-body").flex_1().min_h(0).overflow_y_scrollbar()
        .child(v_flex().w_full().max_w(700).mx_auto().px(20).pt(34).pb(20)
          .child(finder(t, this.input))
          .when(!groups.length, (el) => el.child(div().pt(28).child(nothing(t, "help-none", { icon: "keyboard", title: "No results", text: `No key does "${this.filter.trim()}".` }))))
          .child(v_flex().w_full().pt(28).gap(28).children(groups.map(([title, rows]) => v_flex()
            .child(div().pb(6).text_size(14).line_height("18.9px").text_color(t.dim).child(title))
            .children(rows.map((row) => h_flex().id(`help-${row.id}`).h(34).flex_none().pl(1).gap(11).items_center()
              .child(svg(row.icon).size(16).flex_none().text_color(t.muted))
              .child(div().flex_1().min_w(0).truncate().text_size(13.5).text_color(t.foreground).child(row.title))
              .child(h_flex().flex_none().gap(6).children(row.caps.map((cap) => keycap(t, cap)))))))))));
  }
}
