import { View, div, svg } from "gpui-kit";
import { h_flex, ScrollHandle } from "gpui-base";
import { spaces, panes, focused, agents, terminals, machines, checking, nextCommand, run, openOverlay, closeOverlay, props, theme, window, shared, setShared, layout, settings } from "herdr";
import { STATES, away, reader, stateMark, tabState } from "./reason.js";
import { circle } from "./button.js";
import { BRIEF, COUNT, HELD, ICON, LONGEST, NAMED, PAD, PROJECT, fit, wordWidth } from "./breadcrumb.js";
import { FIT, MenuKeys, keyOf, menuPanel, mono, under } from "./menu-panel.js";
import { inBar, panelHead, panelWidth } from "./panel-head.js";
import { Keeper } from "./keeper.js";
import { NarrowWindow } from "./narrow.js";
import { shortcut } from "./shortcut.js";
import { readTotals } from "./totals.js";
import { telling as titleSays } from "./name.js";
import { SIDEBAR, DEFAULT_SIDEBAR_WIDTH, expanded, findNode, railWidth, sidebarMode, sidebarWidthKey, resizeSidebar, rememberWidth, toggleSidebar, hideSidebar, showSidebar } from "./sidebar.js";

// Same as the agents mod: drops a status glyph, keeps a leading bracket or quote.
const clean = (s) => (s ?? "").replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}]+/u, "").replace(/^\[ [!.] \] /, "").trim();

// The folder the Changes panel would read now, and its machine.
function changesAt() {
  const space = spaces().find(s => s.active), f = focused();
  const pane = f?.pane ? panes().find(p => p.pane === f.pane) : null;
  return { cwd: pane?.cwd || f?.cwd || space?.folder || null, on: space?.machine ?? null };
}

// A tab Herdr named (unnamed, or after its program) follows its agent's live
// title, as the agents list does; a name the person gave stays.
function label(tab, lead) {
  const prog = lead?.program?.name;
  const base = tab.named ? tab.name : prog ?? "Terminal";
  // A tab nobody named is called what its pane header and row say.
  if (!tab.named) return lead?.name || (lead?.program?.agent && titleSays(lead)) || base;
  if (!lead?.program?.agent) return base;
  const live = clean(lead.title);
  // clean() would strip a path's leading ~ or /: test the title with only its status glyph gone.
  const path = /^[~/]|^[A-Za-z]:\\/.test((lead.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const telling = live && live !== lead.terminal && live !== prog && !path && !live.includes("@") && live.toLowerCase() !== lead.program.key;
  return tab.name === prog && telling ? live : base;
}

function shownPanel(panel, body) {
  return panel && !panel.hidden ? body?.active ?? null : null;
}

// The panels the person has (the welcome sets them).
const offeredPanels = () => shared("workspace.panels") ?? ["files", "changes"];

// How many of Herdr's notices wait, for this bar to say: { count, icon, tint, about,
// open }, null with none. Herdr counts them in the window's corner unless a bar that is
// on screen says that it does. A press asks for the list of them.
const folded = () => (checking() ? null : shared("notices.folded") ?? null);
const waitingWidth = ({ count }) => 47 + 8 * String(count).length;
function counts(does) {
  const kept = shared("notices.bar") ?? {};
  if (Boolean(kept["sheet-tabs"]) !== does) setShared("notices.bar", { ...kept, "sheet-tabs": does });
}

function savedPanels() {
  try {
    const panels = JSON.parse(localStorage.getItem("panels") ?? "{}");
    if (panels && typeof panels === "object" && !Array.isArray(panels)) return panels;
  } catch {}
  return {};
}

// A double click that brought a tab up, or closed the one before it, must not
// land on the close button that comes under the pointer.
const DOUBLE = 500;

const filesOf = files => `${files} ${files === 1 ? "file" : "files"}`;

export default class Tabs extends View {
  init(_props, cx) {
    // Opened as the popup listing tabs scrolled out of view.
    if (props()?.hidden) {
      this.menu = { ids: props().hidden, keys: new MenuKeys(cx), scroll: ScrollHandle.new() };
      return;
    }
    this.pressed = null;
    this.swipe = { acc: 0, steps: 0, at: 0, last: 0 };
    this.widths = new Map();
    this.said = new Map(); // the name each width was drawn with
    this.narrow = new NarrowWindow();
    // This bar is drawn also while the sidebar is hidden, so it keeps these for every surface.
    this.keeper = new Keeper(cx);
    if (checking()) return;
    cx.timer.every(1000, cx => this.countChanges(cx));
    // "sheet-tabs.changes" and "sheet-tabs.files", from the palette or a key.
    cx.spawn(async cx => { for (;;) this.togglePanel(await nextCommand(), cx); });
  }

  // Whether the Changes panel shows, and with it how much changed.
  changesOpen() {
    const root = layout();
    return shownPanel(findNode(root, "panel"), findNode(root, "panel-body")) === "changes";
  }

  // "2 files +24 -6", which only an open panel has beside it: closed, git
  // is left alone. Asked at once when it opens, then every few seconds, less
  // often where git is slow.
  countChanges(cx) {
    if (window()?.visible === false) return;
    if (!this.changesOpen()) { this.changesKey = null; this.changes = null; return; }
    const { cwd, on } = changesAt(), key = JSON.stringify([on, cwd]);
    if (key !== this.changesKey) {
      this.changesKey = key;
      this.dueAt = 0;
      if (this.changes) { this.changes = null; cx.notify(); }
    }
    // A window in the background is counted once, then left alone.
    if (!cwd || this.countingChanges || Date.now() < this.dueAt || (this.dueAt && window()?.active === false)) return;
    this.countingChanges = true;
    cx.spawn(async cx => {
      const started = Date.now();
      let found = null;
      try { found = await readTotals(cwd, on); } catch {}
      this.countingChanges = false;
      if (this.changesKey !== key) return;
      this.dueAt = Date.now() + Math.max(5000, 10 * (Date.now() - started));
      if (JSON.stringify(found) !== JSON.stringify(this.changes ?? null)) {
        this.changes = found;
        cx.notify();
      }
    });
  }

  // What each surface of this bar reads a tab's state from. The app's badge
  // counts the same read (not in the popup of hidden tabs, which has no keeper).
  states() {
    const listed = agents(), all = terminals();
    const look = reader(listed, all, machines(), shared("machines.link"), Date.now());
    this.keeper?.count(listed, all, look);
    return (tabId, inTabs) => {
      const state = tabState(look, all, inTabs.filter(p => p.tab === tabId && p.terminal).map(p => p.terminal));
      // A machine that is away is told by its rows, its panes and the notice.
      return away(state) ? null : state;
    };
  }

  // A tab's state: the glyph alone, named for whoever can't see it.
  tabMark(t, id, state, ink) {
    return div().id(`tab-state-${id}`).flex_none().accessibility_label(STATES[state].word)
      .child(stateMark(t, state, { word: null, ink }));
  }

  // How wide a tab is: as it was drawn, or about that before. What
  // has the room it asked for is drawn as wide as it is, never held to a guess, so
  // it tells its own width; so does one held to more than it needs.
  tabWidth(tab, lead, only, state) {
    const name = label(tab, lead);
    if (this.said.get(tab.id) === name && this.widths.has(tab.id)) return this.widths.get(tab.id);
    return PAD + (only ? 0 : ICON) + Math.min(LONGEST, wordWidth(name)) + (!only && state ? ICON : 0);
  }

  // What changed, while its panel is open. A side with nothing isn't told.
  // How wide the totals are: as drawn last, else by their letters.
  pillWidth({ files, add, del }) {
    if (this.pill?.said === `${files} ${add} ${del}`) return this.pill.width;
    const counts = [add && `+${add}`, del && `-${del}`].filter(Boolean);
    return 43 + wordWidth(filesOf(files)) * 0.93 + counts.reduce((sum, n) => sum + n.length * 7.8 + 8, 0);
  }

  crumbWidth(space) {
    return this.crumb && this.crumb.name === space?.name ? this.crumb.width : ICON + Math.min(PROJECT, wordWidth(space?.name ?? ""));
  }

  totalsPill(t, { files, add, del }, toggle) {
    const label = filesOf(files);
    const said = `Changes: ${label}, ${add} added, ${del} removed`;
    return h_flex().id("panel-changes").h(28).pl(9).pr(12).gap(6).flex_none().items_center().rounded(14).cursor_pointer()
      .tab_index(0).focus_ring(t.ring).active(s => s.opacity(0.7)).bg(t.control ?? t.raised).hover(s => s.bg(t.control_hover ?? t.raised))
      .text_size(12.5).text_color(t.foreground).role("button").accessibility_label(said).tooltip(said).on_click(toggle)
      .on_size_change((size, cx) => {
        const width = size.width / settings().zoom, drawn = `${files} ${add} ${del}`;
        if (this.pill?.said === drawn && this.pill.width === width) return;
        this.pill = { said: drawn, width };
        cx.notify();
      })
      .child(svg("mods/changes/changes.svg").size(16).flex_none())
      .child(div().font_semibold().child(label))
      .child(h_flex().gap(8).font_family(mono()).text_size(13).font_medium()
        .when(add > 0, el => el.child(div().text_color(t.done).child(`+${add}`)))
        .when(del > 0, el => el.child(div().text_color(t.error ?? t.blocked).child(`-${del}`))));
  }

  // The notices that wait, left of the panel's button: the glyph of what the newest
  // asks and their number.
  waitingPill(t, { count, icon, tint, about, open }) {
    const said = open ? "Show less" : about;
    return h_flex().id("notices-waiting").h(28).pl(9).pr(12).gap(6).flex_none().items_center().rounded(14).cursor_pointer()
      .tab_index(0).focus_ring(t.ring).active(s => s.opacity(0.7)).bg(open ? t.raised : t.control ?? t.raised).hover(s => s.bg(t.control_hover ?? t.raised))
      .text_size(12.5).font_semibold().text_color(t.foreground).role("button").accessibility_label(open ? `${about}. Show less` : about).tooltip(said)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(() => setShared("notices.pressed", (shared("notices.pressed") ?? 0) + 1))
      .child(svg(icon).size(16).flex_none().text_color(t[tint] ?? t.blocked))
      .child(String(count));
  }

  savePanel(space, value) {
    const panels = savedPanels();
    if (checking() || panels[space] === value) return;
    localStorage.setItem("panels", JSON.stringify({ ...panels, [space]: value }));
  }

  showPanel(value, cx) {
    const pending = { want: value };
    this.pending = pending;
    // The commands and a reset can both land before the next paint.
    cx.timer.after(1000, cx => {
      if (this.pending !== pending) return;
      this.pending = null;
      cx.notify();
    });
    if (value) {
      run("layout.select", { stack: "panel-body", child: value });
      run("layout.show", { id: "panel" });
    } else {
      run("layout.hide", { id: "panel" });
    }
  }

  choosePanel(space, value, cx) {
    if (space) this.savePanel(space.id, value);
    this.showPanel(value, cx);
  }

  // Opens the panel at that view, turns it to it, or closes it where it shows it. One
  // the person doesn't have only closes.
  togglePanel(view, cx) {
    const root = layout(), panel = findNode(root, "panel"), body = findNode(root, "panel-body");
    if (!panel || !body?.children?.some(child => child.id === view)) return;
    const open = shownPanel(panel, body) === view;
    if (!open && !offeredPanels().includes(view)) return;
    this.choosePanel(spaces().find(s => s.active), open ? null : view, cx);
  }

  syncSidebar(sidebar, cx) {
    const previous = this.sidebarMode;
    const mode = this.sidebarMode = sidebarMode();
    if (!sidebar) return;

    const width = sidebar.size?.px ?? DEFAULT_SIDEBAR_WIDTH;
    // Only on a switch from rail, or while hidden: a visible sidebar being dragged narrow is the user's.
    if (mode === "hide" && !expanded(width) && (previous === "rail" || sidebar.hidden)) {
      if (previous === "rail" && !sidebar.hidden) hideSidebar();
      const remembered = shared(sidebarWidthKey());
      resizeSidebar(expanded(remembered) ? remembered : DEFAULT_SIDEBAR_WIDTH);
      this.narrow?.follow("hide", sidebar, cx);
    } else if (mode === "rail" && previous === "hide" && sidebar.hidden) {
      if (expanded(width)) setShared(sidebarWidthKey(), width);
      resizeSidebar(railWidth());
      showSidebar();
      this.narrow?.follow("rail", sidebar, cx);
    }
  }

  // One tab per wheel notch. A touchpad or smooth-scrolling mouse sends many
  // small events per gesture: a short swipe or one smoothed notch (about
  // 25 px) switches one tab, a longer swipe keeps going a tab per 60 px, at
  // most one every 100 ms so each shows.
  wheel(e) {
    if (e.delta_lines) {
      if (e.delta_lines.y) run(e.delta_lines.y > 0 ? "tab.prev" : "tab.next");
      return;
    }
    const s = this.swipe, now = Date.now();
    // Phases often arrive only as moves (a macOS touchpad included): a pause
    // or a turn starts a new gesture.
    if (e.touch_phase === "started" || now - s.at > 250 || e.delta.y * s.acc < 0) Object.assign(s, { acc: 0, steps: 0 });
    s.at = now;
    s.acc += e.delta.y;
    const need = s.steps ? 60 : 20;
    if (Math.abs(s.acc) < need || now - s.last < 100) return;
    s.acc -= Math.sign(s.acc) * need;
    s.steps++;
    s.last = now;
    run(e.delta.y > 0 ? "tab.prev" : "tab.next");
  }

  // The first space follows the saved layout clicks. Only a space switch
  // restores a panel from the tab row's own store.
  syncPanel(space, panel, body, enabled, cx) {
    if (!space || !panel) return;
    const now = shownPanel(panel, body);
    const stored = savedPanels()[space.id];
    if (space.id !== this.space) {
      const switching = this.space !== undefined;
      this.space = space.id;
      this.pending = null;
      const want = enabled.includes(stored) ? stored : null;
      if (switching && want !== now) {
        this.showPanel(want, cx);
        return;
      }
    }
    if (this.pending && this.pending.want !== now) return;
    this.pending = null;
    // Keep choices for panels available in a different composition.
    if (now !== null || typeof stored !== "string" || enabled.includes(stored)) {
      this.savePanel(space.id, now);
    }
  }

  // Whether the pointer is on the tab on screen and has been long enough to mean
  // its close button: see DOUBLE. Nothing waits while no pointer is there.
  closes(id, cx) {
    if (this.hovered !== id) return false;
    if (Date.now() >= this.settledAt) return true;
    if (this.settling !== id) {
      this.settling = id;
      cx.timer.after(this.settledAt - Date.now() + 1, cx => { this.settling = null; cx.notify(); });
    }
    return false;
  }

  hover(tab, on, cx) {
    if (on === (this.hovered === tab.id)) return;
    this.hovered = on ? tab.id : null;
    if (tab.active) cx.notify();
  }

  // It asks first as every way to close does. The last tab takes its space along.
  closeButton(t, id, last) {
    const word = last ? "Close tab and its space" : "Close tab", hint = shortcut("tab.close");
    return circle(t, `tab-close-${id}`, "x", word, (_e, cx) => { cx.stop_propagation(); run("tab.close", { id }); }, { size: 28, glyph: 16 })
      .tooltip(hint ? `${word} · ${hint}` : word);
  }

  renderMenu(t) {
    const allPanes = panes();
    const tabs = (spaces().find(s => s.active)?.tabs ?? []).filter(tab => this.menu.ids.includes(tab.id));
    const stateOfTab = this.states();
    const items = tabs.map(tab => {
      const state = stateOfTab(tab.id, allPanes);
      const lead = allPanes.find(p => p.tab === tab.id && p.program?.agent) ?? allPanes.find(p => p.tab === tab.id);
      return { key: tab.id, label: label(tab, lead), picture: lead?.program, end: state ? this.tabMark(t, tab.id, state) : null };
    });
    const close = () => closeOverlay(props().overlay);
    const choose = item => { close(); run("tab.select", { id: keyOf(item) }); };
    return menuPanel(t, "hidden-tabs", this.menu.keys, items, choose, close, { scroll: this.menu.scroll });
  }

  render(cx) {
    const t = theme();
    if (this.menu) return this.renderMenu(t);
    const space = spaces().find(p => p.active);
    const shown = space?.tabs ?? [];
    const active = shown.findIndex(tab => tab.active);
    const selected = shown[active]?.id;
    const allPanes = panes();
    const stateOfTab = this.states();
    const root = layout(), sidebar = findNode(root, SIDEBAR.id), w = window();
    rememberWidth(root, sidebar);
    this.syncSidebar(sidebar, cx);
    // The window's own width: the bar's changes with the sidebar.
    if (!checking()) this.narrow?.sync(sidebar, (globalThis.window?.viewport_size?.().width ?? 0) / settings().zoom, cx, root?.cloned_from?.name);
    if (selected !== this.onScreen) {
      this.settledAt = this.onScreen === undefined ? 0 : Date.now() + DOUBLE;
      this.onScreen = selected;
    }
    // A personal copy of an older layout has a margin that takes the place of a hidden sidebar.
    const margin = findNode(root, "sheet-left-margin");
    if (margin && sidebar && Boolean(margin.hidden) === Boolean(sidebar.hidden))
      run(sidebar.hidden ? "layout.show" : "layout.hide", { id: "sheet-left-margin" });
    // Old saved rails and a dragged-narrow sidebar can be smaller than the window buttons.
    const lightsPadding = w?.platform === "macos" && w.titlebar === "none" && !w.fullscreen && root?.traffic_lights
      ? Math.max(0, (root.traffic_lights[0] + 64) / settings().zoom - (sidebar?.hidden ? 0 : sidebar?.size?.px ?? 0))
      : 0;
    const enabled = offeredPanels();
    const windows = w?.platform === "windows";
    const rowWidth = (this.rowWidth ?? Infinity) / settings().zoom;
    const captions = w?.buttons ? 3 * (windows ? 28 : 22) + 2 * 8 + 16 : 0;
    // The round button that brings a hidden sidebar back, and its space.
    const restore = sidebar?.hidden ? 38 : 0;
    // A narrow bar draws the window's own buttons closer together.
    const compact = rowWidth - Math.max(11, lightsPadding) - 12 - captions - restore - 28 < 90;
    const captionsWidth = captions && compact ? 3 * 20 + 2 * 4 + 16 : captions;
    const stop = (_e, cx) => cx.stop_propagation();
    const caption = (id, icon, label, action, round = false, size = round ? 22 : 28) => div().id(id).size(size).flex_none().flex().items_center().justify_center()
      .rounded(round ? size / 2 : 6).when(round, el => el.bg(t.raised)).text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground))
      .accessibility_label(label).tooltip(label).on_mouse_down("left", stop).on_click(action).child(icon);
    const start = sidebar?.hidden ? Math.max(8, lightsPadding) : Math.max(18, lightsPadding);
    const leadOf = c => allPanes.find(p => p.tab === c.id && p.program?.agent) ?? allPanes.find(p => p.tab === c.id);
    const panel = findNode(root, "panel"), body = findNode(root, "panel-body");
    const view = shownPanel(panel, body);
    // An open panel starts at the top: its head is on this line, over it, and
    // the window's own buttons lie on that.
    const headed = Boolean(view) && inBar(root);
    const onBar = headed ? 0 : captionsWidth;
    const beside = right => rowWidth - start - 14 - restore - onBar - right - 8;
    // The count of what waits stays as long as the tab on screen does: New, the other
    // tabs, the project and a closed panel's button all go before it. Beside other tabs
    // it leaves their count its room, or is in the window's corner instead.
    const waiting = folded();
    const others = (active > 0 ? COUNT : 0) + (active < shown.length - 1 ? COUNT : 0);
    const least = others ? BRIEF + others : HELD;
    const counted = active < 0 || beside(view ? 32 : -8) - waitingWidth(waiting ?? { count: 99 }) >= least;
    if (!checking()) counts(counted);
    const told = waiting && counted ? waitingWidth(waiting) : 0;
    const room = right => beside(right) - told;
    const lay = right => fit({ room: room(right), active, word: 7 + wordWidth("New"),
      project: this.crumbWidth(space),
      plain: PAD + Math.min(LONGEST, wordWidth(shown[active] ? label(shown[active], leadOf(shown[active])) : "")),
      tabs: shown.map(c => this.tabWidth(c, leadOf(c), shown.length === 1, stateOfTab(c.id, allPanes))) });
    // The totals go before a tab or the project loses a letter; New's word goes before them.
    const wide = this.changes?.files ? lay(this.pillWidth(this.changes)) : null;
    const roomy = Boolean(wide) && wide.add && wide.to - wide.from === shown.length - 1
      && (active < 0 || wide.active >= this.tabWidth(shown[active], leadOf(shown[active]), shown.length === 1, stateOfTab(selected, allPanes)))
      && wide.project >= this.crumbWidth(space);
    // Where the tab on screen would have no letter left, a closed panel's button goes
    // too (the palette still opens it); an open one always keeps its way out.
    const crowded = !view && active >= 0 && room(32) < (told ? least : HELD);
    const plan = roomy ? wide : lay(crowded ? -8 : 32);
    // A tab that went from the bar under the pointer (another space came up, it is behind
    // a count) tells of no exit: it has none of the pointer when it is back.
    if (this.hovered && !shown.slice(plan.from, plan.to + 1).some(tab => tab.id === this.hovered)) this.hovered = null;
    const held = plan.project < this.crumbWidth(space);
    const crumbed = plan.project > 0 && Boolean(space);
    const slash = () => div().flex_none().pl(9).text_size(14).text_color(t.dim).opacity(0.7).child("/");
    // The slash is the lone tab's own: under the pointer it is where that one closes.
    const joined = crumbed && active >= 0 && (shown.length === 1 || plan.bare) && !(plan.counts && plan.from > 0);
    const ending = tab => {
      const closes = this.closes(tab.id, cx);
      return h_flex().id("tab-end").relative().h(32).flex_none().items_center().on_hover((on, cx) => this.hover(tab, on, cx))
        .child(slash().when(closes, el => el.opacity(0)))
        .child(item(tab, active))
        // Its middle over the slash's, and last: it lies on the start of the tab.
        .when(closes, el => el.child(this.closeButton(t, tab.id, shown.length === 1).absolute().left(-2.5).top(2)));
    };
    const item = (c, i) => {
      const lead = leadOf(c);
      const name = label(c, lead);
      const state = stateOfTab(c.id, allPanes);
      const handles = el => el
        .on_mouse_down("left", (e, cx) => { cx.stop_propagation(); this.pressed = c.id; if (e.click_count === 2) run("tab.rename", { id: c.id }); })
        .on_mouse_up("left", () => {
          const from = this.pressed; this.pressed = null;
          if (from && from !== c.id && shown.some(tab => tab.id === from)) run("tab.move", { id: from, index: i + 1 });
          // Only a press that began on a tab: one on its close button is that button's.
          else if (from) run("tab.select", { id: c.id });
        })
        .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "menu", kind: "popup", width: FIT, props: { tab: "tab", target: { id: c.id, space: space.id } } }); });
      // One tab is just the end of the breadcrumb: its pane already shows its state.
      // So is the one a narrow bar has room for.
      const only = shown.length === 1 || plan.bare;
      const cut = plan.bare ? plan.active : c.active && plan.active < this.tabWidth(c, lead, only, state) ? plan.active : null;
      // Under the pointer the tab on screen has its close button in its icon's place,
      // or in the slash's before a lone one, so nothing moves. One with neither has it
      // at its end where its name can spare that.
      const closes = c.active && !joined && this.closes(c.id, cx);
      const slot = () => div().relative().size(16).flex_none()
        .child(this.closeButton(t, c.id, shown.length === 1).absolute().left(-6).top(-6));
      const atEnd = closes && only && (cut ?? this.tabWidth(c, lead, only, state)) >= NAMED;
      return handles(h_flex().id(`tab-${c.id}`).h(32).px(PAD / 2).gap(7).items_center().text_size(14)
        .when(cut === null, el => el.flex_none()).when(cut !== null, el => el.max_w(cut).min_w(0).flex_none())
        .when(atEnd, el => el.w(cut ?? this.tabWidth(c, lead, only, state)).pr(0))
        .cursor_pointer().when(c.active, el => el.font_medium()).text_color(c.active ? t.foreground : t.dim)
        // Only what isn't read in the bar: the rest of a cut name, the project. It lies on the tab.
        .when(cut !== null || !plan.project || wordWidth(name) > LONGEST * 0.95, el => el.tooltip(plan.project ? name : `${space.name} / ${name}`))
        .when(!joined, el => el.on_hover((on, cx) => this.hover(c, on, cx))))
        // Its own width, so the bar knows what fits; never the width it was cut to.
        .on_size_change((size, cx) => {
          const width = size.width / settings().zoom;
          if (atEnd || plan.bare || (cut !== null && width > cut - 1) || this.widths.get(c.id) === width) return;
          this.widths.set(c.id, width);
          this.said.set(c.id, name);
          cx.notify();
        })
        .when(!only, el => el.child(closes ? slot() : svg("mods/workspace-chrome/app-window.svg").size(16).flex_none().text_color(c.active ? t.foreground : t.dim)))
        .child(div().min_w(0).max_w(LONGEST).truncate().when(atEnd, el => el.flex_1()).child(name))
        .when(atEnd, el => el.child(slot()))
        .when(!only && Boolean(state), el => el.child(this.tabMark(t, c.id, state)));
    };
    const ids = new Set(shown.map(tab => tab.id));
    for (const id of this.widths.keys()) if (!ids.has(id)) this.widths.delete(id);
    // How many tabs are off that side; a click lists them.
    const more = (side, hidden) => div().flex_none().self_center().flex().items_center().when(side === "left", el => el.ml(6).mr(4)).when(side === "right", el => el.ml(4).mr(6))
      .child(h_flex().id(`more-${side}`).h(22).px(7).items_center().rounded(11).text_size(11.5).font_medium()
        .bg(t.raised).text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground))
        .accessibility_label(`${hidden.length} more tabs`).tooltip(`${hidden.length} more`)
        .on_mouse_down("left", (e, cx) => { this.under = under(e, { start: side === "left" }); cx.stop_propagation(); }).on_click(() => openOverlay({ mod: "sheet-tabs", kind: "popup", width: FIT, at: this.under ?? "pointer", props: { hidden } }))
        .child(side === "left" ? `‹ ${hidden.length}` : `${hidden.length} ›`));
    this.syncPanel(space, panel, body, enabled, cx);
    const windowIcon = name => svg(`mods/tabs/win-${name}.svg`).size(16);
    const captionSize = compact ? 20 : windows ? 28 : 22;
    const changes = this.changes;
    const open = view === "changes";
    if (open && !this.wasOpen && !checking()) cx.timer.after(1, cx => this.countChanges(cx));
    this.wasOpen = open;
    // One button for the panel: it closes the view that is open, whichever that is.
    // Opened it is Changes, whose head leads to Files, or Files where only that is offered.
    const offered = view ?? ["changes", "files"].find(id => enabled.includes(id));
    const [picture, word] = offered === "files" ? ["folder", "Files"] : ["mods/changes/changes.svg", "Changes"];
    const toggle = (_e, cx) => this.choosePanel(space, view ? null : offered, cx);
    const round = (id, icon, name, action, on = false) => circle(t, id, icon, name, action, { on }).on_mouse_down("left", stop);
    const captionButtons = w?.buttons ? h_flex().ml(8).gap(compact ? 4 : 8).flex_none()
      .child(caption("minimize", windowIcon("min"), "Minimize", () => run("window.minimize"), !windows, captionSize))
      .child(caption("maximize", windowIcon(w.maximized ? "restore" : "max"), w.maximized ? "Restore" : "Maximize", () => run("window.maximize"), !windows, captionSize))
      .child(caption("close-window", windowIcon("close"), "Close window", () => run("window.close"), !windows, captionSize)) : null;
    const bar = h_flex().id("sheet-tab-row").relative().size_full().min_w(0).pl(start).pr(14).items_center()
      .on_size_change(({ width }, cx) => {
        if (width === this.rowWidth) return;
        this.rowWidth = width;
        cx.notify();
      })
      .on_window_mouse_move(e => { if (e.pressed_button !== "left") this.pressed = null; })
      .on_mouse_up("left", () => { this.pressed = null; })
      .on_scroll_wheel(e => this.wheel(e))
      .when(Boolean(sidebar?.hidden), el => el.child(round("restore-sidebar", "sidebar", "Show sidebar", toggleSidebar).mr(6)))
      .when(crumbed, el => el.child(h_flex().id("sheet-crumb").flex_none().when(held, el => el.max_w(plan.project)).gap(7).items_center()
        .text_size(14).text_color(t.dim).tooltip(space.name)
        .on_size_change((size, cx) => {
          const width = size.width / settings().zoom;
          if ((held && width > plan.project - 1) || (this.crumb?.name === space.name && this.crumb.width === width)) return;
          this.crumb = { name: space.name, width };
          cx.notify();
        })
        .child(svg("mods/workspace-chrome/folder.svg").size(16).flex_none().text_color(t.dim))
        .child(div().min_w(0).max_w(PROJECT).truncate().child(space.name)))
        .when(!joined, el => el.child(slash())))
      .when(plan.counts && plan.from > 0, el => el.child(more("left", shown.slice(0, plan.from).map(tab => tab.id).reverse())))
      .child(h_flex().id("tab-strip").flex_initial().min_w(plan.bare ? Math.min(plan.active, HELD) + (joined ? 14 : 0) : 0).h_full().items_center().overflow_hidden()
        .children(joined ? [ending(shown[active])] : shown.slice(plan.from, plan.to + 1).map((tab, i) => item(tab, plan.from + i))))
      .when(plan.counts && plan.to < shown.length - 1, el => el.child(more("right", shown.slice(plan.to + 1).map(tab => tab.id))))
      // With no space open there is nothing here to add to or to compare: the
      // window says what to do next, and only its own buttons stay.
      .when(plan.add && Boolean(space), el => el.child(h_flex().id("tab-new").h(32).px(PAD / 2).gap(7).flex_none().items_center().rounded(8).cursor_pointer()
        .tab_index(0).focus_ring(t.ring, -2).active(s => s.opacity(0.7)).text_size(14).text_color(t.dim)
        .role("button").accessibility_label("New").tooltip("New").on_mouse_down("left", stop)
        .on_click(() => run("mod.open", { name: "new-menu" }))
        .child(svg("mods/workspace-chrome/plus.svg").size(16).flex_none().text_color(t.dim))
        .when(plan.said, el => el.child("New"))))
      .child(div().flex_1())
      .child(h_flex().flex_none().gap(4).items_center()
        .when(told > 0, el => el.child(this.waitingPill(t, waiting)))
        .when(Boolean(space) && Boolean(offered) && !crowded, el => el.child(open && changes?.files && roomy
          ? this.totalsPill(t, changes, toggle).on_mouse_down("left", stop)
          : round(`panel-${offered}`, picture, word, toggle, Boolean(view))))
        .when(Boolean(captionButtons) && !headed, el => el.child(captionButtons)));
    if (!headed) return bar;
    const note = view === "files" ? changesAt().cwd?.split(/[\\/]/).pop() : undefined;
    return h_flex().size_full().min_w(0).child(div().flex_1().min_w(0).h_full().child(bar))
      // With the line that divides the panel from the terminals.
      .child(div().w(panelWidth() + 1).flex_none().h_full().border_l(1).border_color(t.hairline ?? t.border)
        .child(panelHead(t, view, note, captionButtons)));
  }
}
