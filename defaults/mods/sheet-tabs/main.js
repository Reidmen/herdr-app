import { View, div, svg, image, PathBuilder, Background } from "gpui-kit";
import { Button, h_flex, v_flex, ScrollHandle } from "gpui-base";
import { spaces, panes, focused, agents, terminals, machines, hc, setBadge, checking, run, openOverlay, closeOverlay, props, theme, window, shared, setShared, layout, layoutOptions, settings } from "herdr";
import { STATES, badgeCount, linksOf, reader, stateMark, tabState } from "./reason.js";
import { readTotals } from "./totals.js";
import { telling as titleSays } from "./name.js";
import { SIDEBAR, DEFAULT_SIDEBAR_WIDTH, expanded, findNode, railWidth, sidebarMode, sidebarWidthKey, resizeSidebar, rememberWidth, toggleSidebar, hideSidebar, showSidebar } from "./sidebar.js";


// Same as the agents mod: drops a status glyph, keeps a leading bracket or quote.
const clean = (s) => (s ?? "").replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}]+/u, "").replace(/^\[ [!.] \] /, "").trim();
const TAB_HEIGHT = 35;
// Flat joins the tabs to a breadcrumb and drops the card under them.
const flat = () => layoutOptions().style === "flat";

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
  // In Flat a tab nobody named is called what its pane header and row say.
  if (flat() && !tab.named) return lead?.name || (lead?.program?.agent && titleSays(lead)) || base;
  if (!lead?.program?.agent) return base;
  const live = clean(lead.title);
  // clean() would strip a path's leading ~ or /: test the title with only its status glyph gone.
  const path = /^[~/]|^[A-Za-z]:\\/.test((lead.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const telling = live && live !== lead.terminal && live !== prog && !path && !live.includes("@") && live.toLowerCase() !== lead.program.key;
  return (tab.name === prog || !tab.named) && telling ? live : base;
}

// Black or white text, whichever reads better on a program's background.
function inkOn(hex) {
  const lin = v => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  const [r, g, b] = [1, 3, 5].map(i => lin(parseInt(hex.slice(i, i + 2), 16)));
  const light = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return (light + 0.05) / 0.05 >= 1.05 / (light + 0.05) ? "#000000" : "#ffffff";
}

function mix(background, foreground, weight) {
  return "#" + [1, 3, 5].map(i => {
    const base = parseInt(background.slice(i, i + 2), 16);
    const ink = parseInt(foreground.slice(i, i + 2), 16);
    return Math.round(base + (ink - base) * weight).toString(16).padStart(2, "0");
  }).join("");
}

function shownPanel(panel, body) {
  return panel && !panel.hidden ? body?.active ?? null : null;
}

function savedPanels() {
  try {
    const panels = JSON.parse(localStorage.getItem("panels") ?? "{}");
    if (panels && typeof panels === "object" && !Array.isArray(panels)) return panels;
  } catch {}
  return {};
}

export default class Tabs extends View {
  init(_props, cx) {
    // Opened as the popup listing tabs scrolled out of view.
    if (props()?.hidden) {
      this.menu = { ids: props().hidden, at: 0, focus: cx.focus_handle(), scroll: ScrollHandle.new() };
      this.menu.focus.focus();
      return;
    }
    this.pressed = null;
    this.scroll = ScrollHandle.new();
    this.swipe = { acc: 0, steps: 0, at: 0, last: 0 };
    this.shown = [];
    this.widths = new Map();
    this.edges = { left: [], right: [] };
    // This bar is always there, so it asks why a machine is away, for every surface.
    if (!checking()) cx.timer.every(3000, cx => this.askLinks(cx));
    if (!checking()) cx.timer.every(1000, cx => this.countChanges(cx));
  }

  // Flat's "2 files +24 -6". Asked again every few seconds, less often where git is slow.
  countChanges(cx) {
    if (!flat() || window()?.visible === false) return;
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

  // `hc machine ls` names the reason (reconnecting, needs a login) that machines() doesn't.
  askLinks(cx) {
    const known = shared("machines.link");
    if (!machines().some(m => m.name && m.layout === "unavailable")) {
      if (known && Object.keys(known).length) setShared("machines.link", {});
      return;
    }
    if (this.asking) return;
    this.asking = true;
    cx.spawn(async () => {
      try {
        const result = await hc(["machine", "ls", "--json"]);
        const next = result.code === 0 ? linksOf(JSON.parse(result.stdout)) : null;
        if (next && JSON.stringify(next) !== JSON.stringify(shared("machines.link"))) setShared("machines.link", next);
      } catch {}
      this.asking = false;
    });
  }

  // What each surface of this bar reads a tab's state from. The app's badge is
  // set here too: the bar is drawn also while the sidebar is hidden.
  states() {
    const listed = agents(), all = terminals();
    const look = reader(listed, all, machines(), shared("machines.link"), Date.now());
    const need = badgeCount(listed, all, look);
    if (need !== this.badge && !checking()) {
      this.badge = need;
      setBadge(need ? String(need) : null);
    }
    return (tabId, inTabs) => tabState(look, all, inTabs.filter(p => p.tab === tabId && p.terminal).map(p => p.terminal));
  }

  // A tab's state: the glyph alone, named for whoever can't see it.
  tabMark(t, id, state, ink) {
    return div().id(`tab-state-${id}`).flex_none().accessibility_label(STATES[state].word)
      .child(stateMark(t, state, { word: null, ink }));
  }

  // The scroll position only settles after layout: look once things have moved.
  measure(cx) {
    if (!this.shown.length || this.measuring) return;
    this.measuring = cx.timer.after(30, cx => {
      this.measuring = null;
      // Size observers schedule a fresh measurement when the strip gets space.
      const next = this.hidden(), key = e => `${e.left}|${e.right}`;
      if (key(next) !== key(this.edges)) { this.edges = next; cx.notify(); }
    });
  }

  // Tabs at least partly scrolled out of view on each side, nearest first.
  hidden() {
    const off = this.scroll.offset().x, view = this.scroll.viewport_size().width;
    const left = [], right = [];
    if (view <= 0) return { left, right };
    let x = 0;
    for (const { id } of this.shown) {
      const w = this.widths.get(id);
      if (w === undefined) return this.edges;
      if (x < off - 1) left.unshift(id);
      else if (x + w > off + view + 1) right.push(id);
      x += w;
    }
    return { left, right };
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

  syncSidebar(sidebar) {
    const previous = this.sidebarMode;
    const mode = this.sidebarMode = sidebarMode();
    if (!sidebar) return;

    const width = sidebar.size?.px ?? DEFAULT_SIDEBAR_WIDTH;
    // Only on a switch from rail, or while hidden: a visible sidebar being dragged narrow is the user's.
    if (mode === "hide" && !expanded(width) && (previous === "rail" || sidebar.hidden)) {
      if (previous === "rail" && !sidebar.hidden) hideSidebar();
      const remembered = shared(sidebarWidthKey());
      resizeSidebar(expanded(remembered) ? remembered : DEFAULT_SIDEBAR_WIDTH);
    } else if (mode === "rail" && previous === "hide" && sidebar.hidden) {
      if (expanded(width)) setShared(sidebarWidthKey(), width);
      resizeSidebar(railWidth());
      showSidebar();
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

  renderMenu(t) {
    const close = () => closeOverlay(props().overlay);
    const allPanes = panes();
    const tabs = (spaces().find(s => s.active)?.tabs ?? []).filter(tab => this.menu.ids.includes(tab.id));
    const pick = tab => { close(); run("tab.select", { id: tab.id }); };
    const stateOfTab = this.states();
    return v_flex().id("hidden-tabs").track_focus(this.menu.focus).w_full().min_h(0).p(5).bg(t.popover).text_size(12.8)
      .when(tabs.length > 9, el => el.h(300).overflow_y_scrollbar().mode("hover").track_scroll(this.menu.scroll))
      .on_key_down((e, cx) => {
        if (e.key === "escape") close();
        else if ((e.key === "up" || e.key === "down") && tabs.length) {
          this.menu.at = (this.menu.at + (e.key === "down" ? 1 : tabs.length - 1)) % tabs.length;
          if (tabs.length > 9) this.menu.scroll.scroll_to_item(this.menu.at);
        }
        else if (e.key === "enter") { if (tabs[this.menu.at]) pick(tabs[this.menu.at]); }
        else return;
        cx.stop_propagation();
        cx.notify();
      })
      .children(tabs.map((tab, i) => {
        const state = stateOfTab(tab.id, allPanes);
        const lead = allPanes.find(p => p.tab === tab.id && p.program?.agent) ?? allPanes.find(p => p.tab === tab.id);
        const program = lead?.program;
        return h_flex().id(`hidden-tab-${tab.id}`).h(31).px(8).gap(9).rounded(7).items_center().flex_none()
          .text_color(t.foreground).when(i === this.menu.at, el => el.bg(t.selected)).hover(s => s.bg(t.hover)).cursor_pointer()
          .on_click(() => pick(tab))
          .child(div().size(16).flex_none().when(Boolean(program?.icon), el => el.child(program.tint ? svg(program.icon).size(16).text_color(t.muted) : image(program.icon).size(16))))
          .child(div().flex_1().min_w(0).truncate().child(label(tab, lead)))
          .when(Boolean(state), el => el.child(this.tabMark(t, tab.id, state)));
      }));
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
    this.syncSidebar(sidebar);
    // With the sidebar gone the sheet would touch the window's edge: give it the same margin as on the right.
    const leftMargin = findNode(root, "sheet-left-margin");
    if (leftMargin && Boolean(leftMargin.hidden) === Boolean(sidebar?.hidden))
      run(sidebar?.hidden ? "layout.show" : "layout.hide", { id: "sheet-left-margin" });
    // Old saved rails and a dragged-narrow sidebar can be smaller than the window buttons.
    const lightsPadding = w?.platform === "macos" && w.titlebar === "none" && !w.fullscreen && root?.traffic_lights
      ? Math.max(0, (root.traffic_lights[0] + 64) / settings().zoom - (sidebar?.hidden ? 0 : sidebar?.size?.px ?? 0))
      : 0;
    if (selected !== this.selected || active !== this.selectedIndex) {
      this.selected = selected;
      this.selectedIndex = active;
      if (active >= 0) this.scroll.scroll_to_item(active);
    }
    const enabled = shared("workspace.panels") ?? ["files", "changes"];
    const windows = w?.platform === "windows";
    const rowWidth = (this.rowWidth ?? Infinity) / settings().zoom;
    const captions = w?.buttons ? 3 * (windows ? 28 : 22) + 2 * 8 + 16 : 0;
    const restore = sidebar?.hidden ? 28 : 0;
    const compact = rowWidth - Math.max(11, lightsPadding) - 12 - captions - restore - 28 < 90;
    const left = Math.max(compact ? 4 : 11, lightsPadding);
    const right = compact ? 4 : 12;
    const captionWidth = w?.buttons && compact ? 3 * 20 + 2 * 4 : captions;
    const tabRoom = rowWidth - left - right - restore - captionWidth - 28;
    // Keep room for the active tab before giving any of it to the panels.
    const panelWidths = (enabled.includes("files") ? 66 : 0) + (enabled.includes("changes") ? 88 : 0);
    const iconWidths = enabled.filter(panel => panel === "files" || panel === "changes").length * 34;
    const panelLabels = tabRoom >= 110 + panelWidths;
    const panelIcons = panelLabels || tabRoom >= 110 + iconWidths;
    const tabWidth = tabRoom - (panelLabels ? panelWidths : panelIcons ? iconWidths : 0);
    const narrowTab = tabWidth < 145;

    const isFlat = flat();
    const stop = (_e, cx) => cx.stop_propagation();
    const button = (id, icon, label, action, round = false, size = round ? 22 : 28) => div().id(id).size(size).flex_none().flex().items_center().justify_center()
      .rounded(round ? size / 2 : 6).when(round, el => el.bg(t.raised)).text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground))
      .accessibility_label(label).tooltip(label).on_mouse_down("left", stop).on_click(action).child(icon);
    // A full-screen program that paints its own background (black, say) fills the sheet under the
    // active tab: the tab takes that color too, so it still reads as part of the sheet.
    const onSheet = allPanes.filter(p => p.tab === selected);
    const sheetColor = (onSheet.find(p => p.zoomed) ?? (onSheet.length === 1 ? onSheet[0] : null))?.program_background ?? null;
    const sheetInk = sheetColor && inkOn(sheetColor);
    const closeInk = sheetColor && mix(sheetColor, sheetInk, 0.78);
    const foot = side => svg(`mods/sheet-tabs/foot-${side}.svg`).size(9).absolute().bottom(0).text_color(sheetColor ?? t.background);
    const item = (c, i) => {
      const lead = allPanes.find(p => p.tab === c.id && p.program?.agent) ?? allPanes.find(p => p.tab === c.id);
      const program = lead?.program;
      const name = label(c, lead);
      const programSheet = c.active && sheetColor;
      const ink = c.active ? sheetInk ?? t.foreground : t.muted;
      const squeeze = c.active && narrowTab;
      const state = stateOfTab(c.id, allPanes);
      const handles = el => el
        .on_mouse_down("left", (e, cx) => { cx.stop_propagation(); this.pressed = c.id; if (e.click_count === 2) run("tab.rename", { id: c.id }); })
        .on_mouse_up("left", () => {
          const from = this.pressed; this.pressed = null;
          if (from && from !== c.id && shown.some(tab => tab.id === from)) run("tab.move", { id: from, index: i + 1 });
          else run("tab.select", { id: c.id });
        })
        .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "menu", kind: "popup", width: 260, props: { tab: "tab", target: { id: c.id, space: space.id } } }); });
      // A slot measures itself, so tabs scrolled out of view can be counted.
      const slot = el => el.on_size_change((size, cx) => {
        this.widths.set(c.id, size.width / settings().zoom);
        // A rename or status dot on this or an earlier tab can push the active one out.
        if (i <= active) { this.scroll.scroll_to_item(active); cx.notify(); }
        this.measure(cx);
      });
      if (isFlat) {
        // One tab is just the end of the breadcrumb: its pane already shows its state.
        const only = shown.length === 1;
        const word = handles(h_flex().id(`tab-${c.id}`).h(32).px(9).gap(8).rounded(8).items_center().flex_none().text_size(14)
          .cursor_pointer().when(c.active, el => el.font_medium()).text_color(c.active ? t.foreground : t.muted)
          .hover(s => s.bg(t.hover)).tooltip(name))
          .when(!only, el => el.child(svg("mods/workspace-chrome/app-window.svg").size(16).flex_none().text_color(c.active ? t.foreground : t.dim)))
          .child(div().min_w(0).max_w(170).truncate().child(name))
          .when(Boolean(c.zoomed), el => el.child(svg("mods/pane/zoom.svg").size(16).flex_none().text_color(t.accent)))
          .when(!only && Boolean(state), el => el.child(this.tabMark(t, c.id, state)));
        return slot(h_flex().id(`tab-slot-${c.id}`).h_full().items_center().flex_none()).child(word);
      }
      const tab = handles(h_flex().id(`tab-${c.id}`).h(TAB_HEIGHT).px(squeeze ? 4 : 13).gap(squeeze ? 4 : 7).rounded_t(9).items_center().flex_none().text_size(12.5)
        .when(c.active, el => el.bg(sheetColor ?? t.background).font_medium()
          .when(Number.isFinite(tabWidth), tab => tab.max_w(Math.max(0, tabWidth - (compact ? 0 : 18))).tooltip(name)))
        .when(!programSheet, el => el.hover(s => s.bg(t.hover)))
        .text_color(ink))
        .when(Boolean(program?.icon), el => el.child(div().flex_none().opacity(c.active ? 1 : 0.6)
          .child(program.tint ? svg(program.icon).size(16).text_color(ink) : image(program.icon).size(16))))
        .child(div().min_w(0).max_w(170).truncate().child(name))
        .when(!squeeze && Boolean(c.zoomed), el => el.child(svg("mods/pane/zoom.svg").size(16).flex_none().text_color(t.accent)))
        // On a program's own background the glyph takes the tab's ink.
        .when(!squeeze && Boolean(state), el => el.child(this.tabMark(t, c.id, state, programSheet ? ink : undefined)))
        .when(c.active && !squeeze, el => el.child(div().id(`close-${c.id}`).flex_none().text_color(closeInk ?? t.dim).hover(s => s.text_color(ink))
          .accessibility_label("Close tab").tooltip("Close tab")
          .on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); run("tab.close", { id: c.id }); }).child(svg("mods/workspace-chrome/x.svg").size(16))));
      return slot(h_flex().id(`tab-slot-${c.id}`).relative().h(TAB_HEIGHT).items_start().flex_none()
        .when(c.active && !compact, el => el.px(9)))
        .child(tab)
        .when(c.active && !compact, el => el.child(foot("left").left(0)))
        .when(c.active && !compact, el => el.child(foot("right").right(0)));
    };
    this.shown = shown;
    const ids = new Set(shown.map(tab => tab.id));
    for (const id of this.widths.keys()) if (!ids.has(id)) this.widths.delete(id);
    if (!shown.length) {
      this.measuring?.cancel();
      this.measuring = null;
      this.edges = { left: [], right: [] };
    }
    const shape = `${[...ids]}|${selected}|${this.rowWidth}`;
    if (shape !== this.shape) { this.shape = shape; this.measure(cx); }
    const hiddenLeft = this.edges.left.filter(id => ids.has(id)), hiddenRight = this.edges.right.filter(id => ids.has(id));
    // How many tabs are off that side; a click lists them.
    const more = (side, hidden) => div().h(TAB_HEIGHT).self_end().flex_none().flex().items_center().when(side === "left", el => el.mr(4)).when(side === "right", el => el.ml(4).mr(6))
      .child(h_flex().id(`more-${side}`).h(22).px(7).items_center().rounded(11).text_size(11.5).font_medium()
        .bg(t.raised).text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground))
        .accessibility_label(`${hidden.length} more tabs`).tooltip(`${hidden.length} more`)
        .on_mouse_down("left", stop).on_click(() => openOverlay({ mod: "sheet-tabs", kind: "popup", width: 220,
          height: Math.min(310, hidden.length * 31 + 10), props: { hidden } }))
        .child(side === "left" ? `‹ ${hidden.length}` : `${hidden.length} ›`));
    const rect = PathBuilder.fill().move_to("0%", "0%").line_to("100%", "0%").line_to("100%", "100%").line_to("0%", "100%").close().build();
    const fade = side => div().absolute().top(0).h_full().w(36).when(side === "left", el => el.left(0)).when(side === "right", el => el.right(0))
      .child(globalThis.window.paint_path(rect, Background.linear_gradient(side === "left" ? 270 : 90, `${t.chrome}00`, t.chrome)).absolute().top(0).left(0).size_full());
    const panel = findNode(root, "panel"), body = findNode(root, "panel-body");
    this.syncPanel(space, panel, body, enabled, cx);
    const panelButton = (id, label, icon) => {
      const on = panel && !panel.hidden && body?.active === id;
      return h_flex().id(`panel-${id}`).h(28).px(9).gap(6).flex_none().items_center().rounded(7)
        .accessibility_label(label).tooltip(label)
        .text_size(12.5).when(on, el => el.bg(t.selected)).text_color(on ? t.foreground : t.muted)
        .hover(s => s.bg(t.hover)).on_mouse_down("left", stop)
        .on_click((_e, cx) => this.choosePanel(space, on ? null : id, cx)).child(svg(icon).size(16)).when(panelLabels, el => el.child(label));
    };
    const windowIcon = name => svg(`mods/tabs/win-${name}.svg`).size(16);
    const captionSize = compact ? 20 : windows ? 28 : 22;
    if (isFlat) {
      const changes = this.changes;
      const on = id => Boolean(panel && !panel.hidden && body?.active === id);
      const toggle = id => (_e, cx) => this.choosePanel(space, on(id) ? null : id, cx);
      const circle = (id, label, icon, action, selected) => div().id(id).size(32).flex_none().flex().items_center().justify_center()
        .rounded(16).text_color(selected ? t.foreground : t.muted).when(selected, el => el.bg(t.selected))
        .hover(s => s.bg(t.hover).text_color(t.foreground)).cursor_pointer()
        .accessibility_label(label).tooltip(label).on_mouse_down("left", stop).on_click(action).child(svg(icon).size(20));
      const label = changes && `${changes.files} ${changes.files === 1 ? "file" : "files"}`;
      // Changed files say how much changed; with none, the button alone.
      const changesButton = () => {
        if (!changes?.files) return circle("panel-changes", "Changes", "mods/changes/changes.svg", toggle("changes"), on("changes"));
        const said = `Changes: ${label}, ${changes.add} added, ${changes.del} removed`;
        return h_flex().id("panel-changes").h(28).px(10).gap(7).flex_none().items_center().rounded(14).cursor_pointer()
          .bg(on("changes") ? t.selected : t.raised).hover(s => s.bg(t.selected)).text_size(13).text_color(t.foreground)
          .accessibility_label(said).tooltip(said).on_mouse_down("left", stop).on_click(toggle("changes"))
          .child(svg("mods/changes/changes.svg").size(16).flex_none())
          .child(div().font_semibold().child(label))
          .child(h_flex().gap(5).font_family(settings().font_family ?? "JetBrains Mono").text_size(12)
            .child(div().text_color(t.done).child(`+${changes.add}`))
            .child(div().text_color(t.error ?? t.blocked).child(`-${changes.del}`)));
      };
      const start = sidebar?.hidden ? Math.max(8, lightsPadding) : Math.max(18, lightsPadding);
      return h_flex().id("sheet-tab-row").relative().size_full().min_w(0).pl(start).pr(14).items_center()
        .on_size_change(({ width }, cx) => {
          if (width === this.rowWidth) return;
          this.rowWidth = width;
          cx.notify();
        })
        .on_window_mouse_move(e => { if (e.pressed_button !== "left") this.pressed = null; })
        .on_mouse_up("left", () => { this.pressed = null; })
        .on_scroll_wheel((e, cx) => { this.wheel(e); this.measure(cx); })
        .when(Boolean(sidebar?.hidden), el => el.child(circle("restore-sidebar", "Show sidebar", "mods/workspace-chrome/sidebar.svg", toggleSidebar).mr(6)))
        // The project gives way to its tabs in a narrow window.
        .when(Boolean(space), el => el.child(h_flex().id("sheet-crumb").flex_initial().min_w(40).gap(8).items_center()
          .text_size(14).text_color(t.muted).tooltip(space.name)
          .child(svg("mods/workspace-chrome/folder.svg").size(16).flex_none().text_color(t.dim))
          .child(div().min_w(0).max_w(200).truncate().child(space.name)))
          .child(div().flex_none().pl(9).text_size(14).text_color(t.dim).child("/")))
        .when(hiddenLeft.length > 0, el => el.child(more("left", hiddenLeft).self_center()))
        .child(div().relative().flex_initial().min_w(0).h_full()
          .child(h_flex().id("tab-scroll").h_full().items_center().overflow_x_scroll().track_scroll(this.scroll)
            .on_size_change((_size, cx) => { if (active >= 0) { this.scroll.scroll_to_item(active); cx.notify(); } this.measure(cx); })
            .children(shown.map(item)))
          .when(hiddenLeft.length > 0, el => el.child(fade("left")))
          .when(hiddenRight.length > 0, el => el.child(fade("right"))))
        .when(hiddenRight.length > 0, el => el.child(more("right", hiddenRight).self_center()))
        .child(h_flex().id("tab-new").h(32).px(9).gap(7).flex_none().items_center().rounded(8).cursor_pointer()
          .text_size(14).text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground))
          .accessibility_label("New tab").tooltip("New tab").on_mouse_down("left", stop)
          .on_click(() => openOverlay({ mod: "new-menu", kind: "popup", width: 250, height: 512 }))
          .child(svg("mods/workspace-chrome/plus.svg").size(16).flex_none().text_color(t.dim))
          .when(tabRoom >= 260, el => el.child("New")))
        .child(div().flex_1())
        .child(h_flex().flex_none().gap(4).items_center()
          .when(enabled.includes("changes"), el => el.child(changesButton()))
          .when(enabled.includes("files"), el => el.child(circle("panel-files", "Files", "mods/workspace-chrome/files.svg", toggle("files"), on("files"))))
          .when(w?.buttons, el => el.child(h_flex().ml(8).gap(compact ? 4 : 8).flex_none()
            .child(button("minimize", windowIcon("min"), "Minimize", () => run("window.minimize"), !windows, captionSize))
            .child(button("maximize", windowIcon(w.maximized ? "restore" : "max"), w.maximized ? "Restore" : "Maximize", () => run("window.maximize"), !windows, captionSize))
            .child(button("close-window", windowIcon("close"), "Close window", () => run("window.close"), !windows, captionSize)))));
    }
    return h_flex().id("sheet-tab-row").relative().size_full().min_w(0).pl(left).pr(right)
      .on_size_change(({ width }, cx) => {
        if (width === this.rowWidth) return;
        this.rowWidth = width;
        cx.notify();
      })
      .on_window_mouse_move(e => { if (e.pressed_button !== "left") this.pressed = null; })
      .on_mouse_up("left", () => { this.pressed = null; })
      .on_scroll_wheel((e, cx) => { this.wheel(e); this.measure(cx); })
      .when(Boolean(sidebar?.hidden), el => el.child(h_flex().h(TAB_HEIGHT).self_end().flex_none().items_center()
        .child(Button.new("restore-sidebar").size(28).flex_none().flex().items_center().justify_center().rounded(6)
          .text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground)).focus(s => s.bg(t.selected))
          .accessibility_label("Show sidebar").tooltip("Show sidebar").on_mouse_down("left", stop)
          .on_click(toggleSidebar).child(svg("mods/workspace-chrome/sidebar.svg").size(16)))))
      .when(hiddenLeft.length > 0, el => el.child(more("left", hiddenLeft)))
      .child(div().relative().flex_initial().min_w(0).h_full()
        .child(h_flex().id("tab-scroll").h_full().items_end().overflow_x_scroll().track_scroll(this.scroll)
          .on_size_change((_size, cx) => { if (active >= 0) { this.scroll.scroll_to_item(active); cx.notify(); } this.measure(cx); })
          .children(shown.map(item)))
        .when(hiddenLeft.length > 0, el => el.child(fade("left")))
        .when(hiddenRight.length > 0, el => el.child(fade("right"))))
      .when(hiddenRight.length > 0, el => el.child(more("right", hiddenRight)))
      .child(div().h(TAB_HEIGHT).self_end().flex_none().flex().items_center()
        .child(button("tab-new", svg("mods/workspace-chrome/plus.svg").size(16), "New tab", () => openOverlay({ mod: "new-menu", kind: "popup", width: 250, height: 512 }))))
      .child(div().flex_1())
      .child(h_flex().h(TAB_HEIGHT).self_end().flex_none().items_center()
        .when(panelIcons && enabled.includes("files"), el => el.child(panelButton("files", "Files", "mods/workspace-chrome/files.svg")))
        .when(panelIcons && enabled.includes("changes"), el => el.child(panelButton("changes", "Changes", "mods/changes/changes.svg")))
        .when(w?.buttons, el => el.child(h_flex().ml(compact ? 0 : 16).gap(compact ? 4 : 8).flex_none()
          .child(button("minimize", windowIcon("min"), "Minimize", () => run("window.minimize"), !windows, captionSize))
          .child(button("maximize", windowIcon(w.maximized ? "restore" : "max"), w.maximized ? "Restore" : "Maximize", () => run("window.maximize"), !windows, captionSize))
          .child(button("close-window", windowIcon("close"), "Close window", () => run("window.close"), !windows, captionSize)))));
  }
}
