// New: what to start, and where it will start. Opened by the + beside Search,
// the New after the tabs and `mod.open new-menu`. Arrows and Enter choose, a
// digit starts the agent at that place.
import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme, spaces, panes, knownAgents, run, openOverlay, closeOverlay, props, shared, setShared, home } from "herdr";
import { machineName } from "./here.js";
import { MenuKeys, keyOf, menuRow } from "./menu-panel.js";
import { shortcut } from "./shortcut.js";

// The last agents each machine reported, shown at once while knownAgents() checks again.
const KNOWN = "new-menu.agents";

// A folder from its home on. Another machine's home isn't known, so there it is
// the usual places of one.
export function fromHome(folder, machine, mine) {
  const own = machine ? /^(\/(?:home|Users)\/[^/]+|\/root)(?=\/|$)/.exec(folder)?.[0] : mine;
  return own && (folder === own || folder.startsWith(`${own}/`)) ? `~${folder.slice(own.length)}` : folder;
}

export default class NewMenu extends View {
  init(_props, cx) {
    const machine = spaces().find(s => s.active)?.machine;
    const where = machine ?? "";
    this.agents = shared(KNOWN)?.[where] ?? [];
    this.keys = new MenuKeys(cx);
    cx.spawn(async cx => {
      try {
        this.agents = await knownAgents({ on: machine });
        setShared(KNOWN, { ...shared(KNOWN), [where]: this.agents });
      }
      catch { this.failed = true; }
      cx.notify();
    });
  }

  installed() {
    return this.agents.filter(a => a.installed);
  }

  // The two lists of the sheet: what runs in a terminal, then the places.
  lists() {
    const space = spaces().find(s => s.active);
    const start = agent => run("tab.new", { space: space?.id, argv: agent.run });
    const worktree = (action, size) => openOverlay({ mod: "worktree", kind: "dialog", ...size,
      props: { space: space?.id, folder: panes().find(p => p.focused)?.cwd, action } });
    const installed = this.installed();
    // With no agent here, the first two are named, so it is clear what is missing.
    const known = installed.length ? installed : this.agents.slice(0, 2);
    return [[
      { key: "terminal", label: "Terminal", icon: "icons/shell.svg", action: () => run("tab.new", { space: space?.id }) },
      ...known.map(a => ({ key: `agent:${a.key}`, label: a.name, picture: a, off: !a.installed, note: a.installed ? "" : "not installed", action: () => start(a) })),
    ], [
      { key: "tab", label: "New tab", icon: "app-window", hint: shortcut("tab.new"), action: () => run("tab.new", { space: space?.id }) },
      { key: "space", label: "New space", icon: "folder", hint: shortcut("space.new"), action: () => run("space.new") },
      { key: "worktree", label: "New worktree", icon: "git-branch", off: !space, action: () => worktree("new", { width: 460, height: 280 }) },
      { key: "worktree-open", label: "Open worktree", icon: "git-branch", off: !space, action: () => worktree("open", { width: 560, height: 480 }) },
    ]];
  }

  choose(drawn) {
    const item = this.lists().flat().find(now => keyOf(now) === keyOf(drawn));
    if (!item || item.off) return;
    closeOverlay(props().overlay);
    item.action();
  }

  // Where what you pick will start: the machine, and the folder new terminals in
  // this space start in (its focused pane's, else the folder it was made in).
  where(t, space) {
    const tabs = new Set((space?.tabs ?? []).filter(c => c.active).map(c => c.id));
    const shown = panes().filter(p => tabs.has(p.tab));
    const folder = fromHome((shown.find(p => p.focused) ?? shown[0])?.cwd || space?.folder || "", space?.machine, home());
    const part = (icon, text) => h_flex().gap(5).items_center().min_w(0)
      .child(svg(`mods/workspace-chrome/${icon}.svg`).size(16).flex_none().text_color(t.muted))
      .child(div().min_w(0).truncate().child(text));
    return h_flex().id("where").flex_none().h(20).mx(20).mb(14).gap(10).min_w(0).text_size(14).line_height("20px").text_color(t.muted)
      .child(part("monitor", machineName(space?.machine)).flex_initial())
      .when(Boolean(folder), el => el.child(part("folder", folder).flex_initial()));
  }

  render() {
    const t = theme();
    const [first, second] = this.lists();
    const all = [...first, ...second];
    const press = item => this.choose(item);
    const draw = item => menuRow(t, item, this.keys.on(item), press, { side: 20, corner: 0 });
    const said = this.failed ? "Could not check installed agents" : this.agents.length === 0 ? "Checking installed agents…" : null;
    return v_flex().id("new-menu").track_focus(this.keys.handle).role("menu").accessibility_label("New").min_h(0).w_full().bg(t.popover).pt(16).pb(12)
      .on_key_down((e, cx) => {
        const agent = !e.modifiers.control && !e.modifiers.platform && !e.modifiers.alt && /^[1-9]$/.test(e.key) ? this.installed()[Number(e.key) - 1] : null;
        if (agent) { cx.stop_propagation(); this.choose({ key: `agent:${agent.key}` }); }
        else this.keys.press(e, all, press, () => closeOverlay(props().overlay), cx);
      })
      .child(div().flex_none().h(23).mt(4).mx(20).mb(6).text_size(18).line_height("23px").font_bold().text_color(t.foreground).child("New"))
      .child(this.where(t, spaces().find(s => s.active)))
      // Many agents scroll here; the places under them stay in sight.
      .child(v_flex().id("new-agents").flex_initial().min_h(64).overflow_y_scrollbar().mode("hover").children(first.map(draw))
        .when(Boolean(said), el => el.child(h_flex().flex_none().h(32).pl(48).items_center().text_size(12.5).text_color(t.dim).child(said))))
      .child(v_flex().flex_none().mt(6).pt(6).border_t(1).border_color(t.border).children(second.map(draw)));
  }
}
