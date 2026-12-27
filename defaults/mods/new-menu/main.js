// New: what to start, and where it will start. Opened by the + beside Search,
// the New after the tabs and `mod.open new-menu`. Arrows and Enter choose, a
// digit starts the agent at that place.
import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme, spaces, panes, knownAgents, run, openOverlay, closeOverlay, props, shared, setShared, home, machines, window } from "herdr";
import { machineName } from "./here.js";
import { machineLabel } from "./machine.js";
import { linkOf, stateMark } from "./reason.js";
import { MenuKeys, ROW, keyOf, menuRow } from "./menu-panel.js";
import { shortcut } from "./shortcut.js";

// The last agents each machine reported, shown at once while knownAgents() checks again.
const KNOWN = "new-menu.agents";
// Rows kept for the agents of a machine nobody asked yet.
const FIRST = 5;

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
    // Its rows stay where they are first drawn and do what they did then. This one
    // goes to the other place there is when the machine was away from the start.
    this.elsewhere = Boolean(this.away());
    // The places stand under as many rows as there are now, or a few where that
    // isn't known yet. A machine that is away names none, so none is waited for.
    this.room = ROW * Math.max(this.agents.length || this.elsewhere ? 0 : FIRST, this.lists()[0].length);
    const ask = cx => cx.spawn(async cx => {
      this.failed = false;
      try {
        this.agents = await knownAgents({ on: machine });
        setShared(KNOWN, { ...shared(KNOWN), [where]: this.agents });
        // Its agents come with the machine: what they need is made then, once.
        if (this.back) this.room = Math.max(this.room, ROW * this.lists()[0].length);
        this.back = false;
      }
      catch { this.failed = true; }
      cx.notify();
    });
    ask(cx);
    // A machine that came back while this is open is asked again.
    let was = this.away();
    cx.timer.every(1000, cx => {
      const now = this.away();
      if (was && !now && window()?.visible) { this.back = true; ask(cx); }
      was = now;
    });
  }

  // Why the machine this would start on can't be reached, or null.
  away() {
    return linkOf(spaces().find(s => s.active)?.machine, machines(), shared("machines.link"));
  }

  installed() {
    return this.agents.filter(a => a.installed);
  }

  // The two lists of the sheet: what runs in a terminal, then the places.
  lists() {
    const space = spaces().find(s => s.active), away = Boolean(this.away());
    const start = agent => run("tab.new", { space: space?.id, argv: agent.run });
    const worktree = (action, size) => openOverlay({ mod: "worktree", kind: "dialog", ...size,
      props: { space: space?.id, folder: panes().find(p => p.focused)?.cwd, action } });
    const installed = this.installed();
    // With no agent here, the first two are named, so it is clear what is missing.
    const known = installed.length ? installed : this.agents.slice(0, 2);
    // Terminal and the agents: one that went is off in its place, one that came is last.
    const rows = [
      { key: "terminal", label: "Terminal", icon: "icons/shell.svg", off: away, action: () => run("tab.new", { space: space?.id }) },
      ...known.map(a => ({ key: `agent:${a.key}`, label: a.name, picture: a, off: away || !a.installed, note: a.installed ? "" : "not installed", action: () => start(a) })),
    ];
    const now = new Map(rows.map(row => [row.key, row]));
    this.first = [...(this.first ?? []), ...rows.map(row => row.key).filter(key => !this.first?.includes(key))];
    this.was = { ...this.was, ...Object.fromEntries(now) };
    return [this.first.map(key => now.get(key) ?? { ...this.was[key], off: true, note: "not installed" }), [
      { key: "tab", label: "New tab", icon: "app-window", off: away, hint: shortcut("tab.new"), action: () => run("tab.new", { space: space?.id }) },
      // The one that has another place to go to: this computer.
      { key: "space", label: "New space", icon: "folder", off: away && !this.elsewhere, note: this.elsewhere ? `on ${machineName(null)}` : "", hint: shortcut("space.new"), action: () => run("space.new", this.elsewhere ? { machine: "" } : {}) },
      { key: "worktree", label: "New worktree", icon: "git-branch", off: !space || away, action: () => worktree("new", { width: 380 }) },
      { key: "worktree-open", label: "Open worktree", icon: "git-branch", off: !space || away, action: () => worktree("open", { width: 560, height: 480 }) },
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
      .child(svg(`mods/workspace-chrome/${icon}.svg`).size(16).flex_none().text_color(t.muted)).child(text);
    // Which folder it is stands at the end of its path: what leads there gives way.
    const last = folder.lastIndexOf("/") + 1, cut = folder.indexOf("/") + 1 < last ? last - 1 : 0, away = this.away();
    const path = h_flex().min_w(0).when(cut > 0, el => el.child(div().min_w(0).truncate().child(folder.slice(0, cut))))
      .child(div().flex_none().max_w(200).truncate().child(folder.slice(cut)));
    return h_flex().id("where").flex_none().h(20).mx(20).mb(14).gap(10).min_w(0).text_size(14).line_height("20px").text_color(t.muted)
      .tooltip([machineName(space?.machine), folder].filter(Boolean).join(" · "))
      .child(part("monitor", machineLabel(space?.machine)).flex_none().max_w(200))
      .when(Boolean(folder), el => el.child(part("folder", path).flex_initial()))
      // Nothing can start there now, and this is why.
      .when(Boolean(away), el => el.child(div().flex_1()).child(stateMark(t, away)));
  }

  render() {
    const t = theme();
    const [first, second] = this.lists();
    const all = [...first, ...second];
    const press = item => this.choose(item);
    const draw = item => menuRow(t, item, this.keys.on(item), press, { side: 20, corner: 0 });
    const said = this.away() ? null : this.failed ? "Could not check installed agents" : this.agents.length === 0 ? "Checking installed agents…" : null;
    return v_flex().id("new-menu").track_focus(this.keys.handle).role("menu").accessibility_label("New").min_h(0).w_full().bg(t.popover).pt(16).pb(12)
      .on_key_down((e, cx) => {
        const agent = !e.modifiers.control && !e.modifiers.platform && !e.modifiers.alt && /^[1-9]$/.test(e.key) ? first.filter(row => row.key !== "terminal" && !row.note)[Number(e.key) - 1] : null;
        if (agent) { cx.stop_propagation(); this.choose(agent); }
        else this.keys.press(e, all, press, () => closeOverlay(props().overlay), cx);
      })
      .child(div().flex_none().h(23).mt(4).mx(20).mb(6).text_size(18).line_height("23px").font_bold().text_color(t.foreground).child("New"))
      .child(this.where(t, spaces().find(s => s.active)))
      // Many agents scroll here; the places under them stay in sight.
      .child(v_flex().id("new-agents").flex_initial().h(this.room).min_h(Math.min(this.room, 2 * ROW)).overflow_y_scrollbar().mode("hover").children(first.map(draw))
        .when(Boolean(said), el => el.child(h_flex().flex_none().h(32).pl(48).items_center().text_size(12.5).text_color(t.dim).child(said))))
      .child(v_flex().flex_none().mt(6).pt(6).border_t(1).border_color(t.border).children(second.map(draw)));
  }
}
