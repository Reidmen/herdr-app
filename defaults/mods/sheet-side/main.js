import { View, div, image } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle } from "gpui-base";
import { agents, checking, hc, layout, nextCommand, openOverlay, props, run, setShared, shared, spaces, theme, updates, window } from "herdr";
import { AgentList, callers, flat, groupedBySpace } from "./agents.js";
import { SidebarMenu, icon } from "./menus.js";
import { circle } from "./button.js";
import { machineName } from "./here.js";
import { back } from "./list-keys.js";
import { FIT, under } from "./menu-panel.js";
import { shortcut } from "./shortcut.js";
import { SpaceList } from "./spaces.js";
import { SIDEBAR, DEFAULT_SIDEBAR_WIDTH, expanded, findNode, sidebarMode, rememberWidth, toggleSidebar } from "./sidebar.js";

// More's menu goes on under New, to 7 before the sidebar's edge, as the guide has it.
const MORE = { past: 37, down: 8 };

export default class SheetSide extends View {
  init(_props, cx) {
    const options = props();
    if (options?.menu) { this.menu = new SidebarMenu(options, cx); return; }
    this.part = options?.part ?? "spaces";
    const persist = !checking();
    this.handle = cx.focus_handle();
    if (persist) cx.spawn(async cx => { for (;;) if (await nextCommand() === "focus") { this.takeKeyboard(); cx.notify(); } });
    if (this.part === "spaces") {
      this.spaces = new SpaceList(cx, persist);
      this.scroll = ScrollHandle.new();
    } else if (this.part === "agents") {
      this.agents = new AgentList(cx, persist);
      // Flat has no Spaces block: its spaces are a shelf under the agents.
      this.shelved = new SpaceList(cx, persist, flat);
      if (shared("herd.enabled") && persist && !shared("herd.discoveryDismissed")) {
        const refresh = cx => {
          if (!window()?.visible || this.loadingHerd || this.herdUnsupported || shared("herd.discoveryDismissed")) return;
          this.loadingHerd = true;
          cx.spawn(async cx => {
            try {
              const result = await hc(["--json", "network", "status"]);
              let status = null;
              try { status = JSON.parse(result.stdout || result.stderr); } catch {}
              if (result.code !== 0) {
                const kind = status?.error?.kind;
                if (!status || ["usage", "unknown_method", "method_not_found"].includes(kind)) {
                  this.herdUnsupported = true;
                }
                return;
              }
              this.unpaired = status.joined === false && status.sync_state !== "removed";
              if (status.joined) setShared("herd.discoveryDismissed", true);
              cx.notify();
            } catch {} finally { this.loadingHerd = false; }
          });
        };
        refresh(cx);
        cx.timer.every(60000, refresh);
      }
    }
  }

  // `pane.go` moved here: the list has the keyboard, or this part's first button.
  takeKeyboard() {
    const list = this.part === "agents" ? this.agents.keys : this.part === "spaces" ? this.spaces.keys : null;
    if (list) list.focus();
    else this.handle.focus();
  }

  // The keys of a part with buttons: the arrows leave it for the list beside it,
  // Esc for the pane the person was in.
  leave(e, cx) {
    const to = { down: "down", up: "up", right: "right", escape: "back" }[e.key];
    if (!to || e.modifiers?.alt || e.modifiers?.control || e.modifiers?.platform) return;
    if (to === "back") back();
    else run("pane.go", { direction: to });
    cx.stop_propagation();
  }

  button(t, id, glyph, label, action, size = 16) {
    return h_flex().id(id).size(26).flex_none().items_center().justify_center().rounded(7).tab_index(0).focus_ring(t.ring, -2)
      .active(s => s.opacity(0.7)).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground)).cursor_pointer().accessibility_label(label).tooltip(label)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(action).child(icon(glyph, size));
  }

  search(t, width) {
    const hint = shortcut("app.palette");
    return h_flex().id("sheet-search").track_focus(this.handle).tab_index(0).focus_ring(t.ring, -2).h(28).flex_1().min_w(0).items_center().px(9).gap(8).rounded(7)
      .bg(t.hover).text_color(t.dim).hover(s => s.bg(t.selected).text_color(t.foreground)).cursor_pointer()
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(() => run("app.palette"))
      .child(image("frame/welcome/herdr.png").size(16).rounded(4).flex_none())
      .child(div().flex_1().min_w(0).truncate().text_size(12.5).child("Search or run"))
      .when(Boolean(hint) && width >= 210, el => el.child(div().flex_none().text_size(11).child(hint)));
  }

  openMore(at) {
    openOverlay({ mod: "sheet-side", kind: "popup", width: FIT, at, props: { menu: "more" } });
  }

  // A round button of the bar. A press on it never drags the window, and what it
  // opens lies under it.
  round(t, id, glyph, label, action, place) {
    return circle(t, id, glyph, label, () => action(this.under ?? "pointer"))
      .on_mouse_down("left", (e, cx) => { this.under = under(e, place); cx.stop_propagation(); });
  }

  // Flat's top row: a quiet Search, More and New. Search goes to an agent, a tab
  // or a space; every command is on its own key.
  flatTop(t) {
    const hint = shortcut("mod.open:picker");
    const { app, mode } = updates();
    const waiting = Boolean(app.ready || (app.available && !(mode === "auto" && app.downloading)));
    return h_flex().size_full().pl(8).pr(12).pb(2).items_center().on_key_down((e, cx) => this.leave(e, cx))
      .child(h_flex().id("sheet-search").h(36).flex_1().min_w(0).pl(14).pr(12).gap(12).items_center().rounded(12)
        .track_focus(this.handle).tab_index(0).focus_ring(t.ring, -3)
        .text_size(13.5).text_color(t.muted).cursor_pointer().active(s => s.opacity(0.7))
        .role("button").accessibility_label("Search").tooltip(hint ? `Search · ${hint}` : "Search")
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(() => run("mod.open", { name: "picker" }))
        .child(icon("search", 16)).child(div().min_w(0).truncate().child("Search")))
      .child(this.round(t, "sheet-more", "ellipsis", "More", at => this.openMore(at), MORE).relative()
        .when(waiting, el => el.child(div().absolute().top(5).right(5).size(5).rounded_full().bg(t.accent))))
      .child(this.round(t, "sheet-new", "plus", "New", () => run("mod.open", { name: "new-menu" })));
  }

  top(t, narrow, mac, width) {
    const label = narrow ? "Expand sidebar" : sidebarMode() === "hide" ? "Hide sidebar" : "Fold sidebar";
    const toggle = this.button(t, "sheet-sidebar-toggle", "sidebar", label,
      toggleSidebar);
    const hasLights = mac && !window()?.fullscreen;
    if (narrow) {
      // The bottom expand button stays clear of the native title bar at any zoom.
      const rail = h_flex().size_full().justify_center();
      // Flat's rail draws it in the same circle as More at its end.
      if (hasLights && window()?.titlebar === "none") return rail;
      if (flat()) return rail.pt(8).items_start().child(this.round(t, "sheet-sidebar-toggle", "sidebar", label, toggleSidebar));
      return rail.pt(11).items_center().child(toggle);
    }

    // Flat keeps the toggle in More; under window buttons its whole row moves into the list.
    if (flat()) return hasLights ? div().size_full() : this.flatTop(t);
    // The window buttons take this row's left side, so the search field sits under them.
    // pt(11): the row's middle meets the tab labels' (46 - 35/2), one line across the top.
    if (hasLights) return h_flex().size_full().pt(11).pr(8).items_center().justify_end().child(toggle);
    return h_flex().size_full().pt(11).pl(10).pr(8).gap(3).items_center().child(this.search(t, width)).child(toggle);
  }

  // "Agents 12": the window has no status row to count them. Grouped by space, no
  // group says how many need you or failed, so the heading does.
  agentsTitle(t) {
    const list = agents();
    const { asks, errors } = groupedBySpace() ? callers(list) : { asks: 0, errors: 0 };
    return h_flex().gap(6).items_center().child("Agents")
      .when(list.length > 0, el => el.child(div().text_color(t.dim).opacity(0.8).child(String(list.length))))
      .when(asks > 0, el => el.child(div().text_color(t.blocked).child(`${asks} ${asks === 1 ? "needs" : "need"} you`)))
      .when(errors > 0, el => el.child(div().text_color(t.error ?? t.blocked).child(`${errors} ${errors === 1 ? "error" : "errors"}`)));
  }

  heading(t, title) {
    return h_flex().h(30).flex_none().px(8).items_center().justify_between()
      .text_size(11.5).font_medium().text_color(t.dim).child(title);
  }

  footer(t, narrow) {
    const machine = spaces().find(s => s.active)?.machine ?? null;
    const label = machineName(machine);
    const openMachines = () => openOverlay({ mod: "sheet-side", kind: "popup", width: FIT, props: { menu: "machines" } });
    const { app, mode } = updates();
    const settings = this.button(t, "sheet-settings", "settings", "Settings", () => run("app.settings"))
      .relative().when(Boolean(app.ready || (app.available && !(mode === "auto" && app.downloading))), el => el.child(div().absolute().top(3).right(3).size(5).rounded_full().bg(t.accent)));
    if (narrow) return h_flex().size_full().items_center().justify_center()
      // Every machine is drawn as a computer, so on the rail another one is its name.
      .on_key_down((e, cx) => this.leave(e, cx)).child(h_flex().id("sheet-machines").track_focus(this.handle).tab_index(0).focus_ring(t.ring, -2).on_mouse_down("left", (_e, cx) => cx.stop_propagation()).w(22).h(26).flex_none().items_center().justify_center().rounded(7)
        .text_size(10).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground)).cursor_pointer()
        .accessibility_label(label).tooltip(label).on_click(openMachines)
        .child(machine ? div().min_w(0).truncate().child(machine) : icon("monitor", 16)))
      .child(settings.w(22));

    // A hairline like the one over Agents: a long list ends here instead of running into the footer.
    return h_flex().size_full().px(8).items_center().justify_between().border_t(1).border_color(t.border).on_key_down((e, cx) => this.leave(e, cx))
      .child(h_flex().id("sheet-machines").track_focus(this.handle).tab_index(0).focus_ring(t.ring, -2).on_mouse_down("left", (_e, cx) => cx.stop_propagation()).h(28).min_w(0).px(8).gap(9).items_center().rounded(7)
        .text_size(12.5).text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground)).cursor_pointer().on_click(openMachines)
        .child(icon("monitor", 16))
        .child(div().min_w(0).truncate().child(label)).child(icon("chevron-down", 16)))
      .child(settings);
  }

  revealSpace() {
    if (this.spaces.activeAt >= 0) this.scroll.scroll_to_item(this.spaces.activeAt);
  }

  cancelSpaceDrag(cx) {
    if (this.spaces.pressed === null) return;
    this.spaces.pressed = this.spaces.over = null;
    cx.notify();
  }

  spaceList(t, narrow, mac, width) {
    const searchRow = mac && !narrow && !window()?.fullscreen;
    const allSpaces = spaces();
    this.spaces.keys.begin();
    const spaceRows = this.spaces.rows(t, narrow, allSpaces);
    const active = allSpaces.find(s => s.active)?.id;
    this.spaces.keys.end(`space ${active}`);
    if (active !== this.revealed || this.spaces.activeAt !== this.revealedAt || this.narrow !== narrow) {
      this.revealed = active;
      this.revealedAt = this.spaces.activeAt;
      this.narrow = narrow;
      this.revealSpace();
    }
    return this.spaces.keys.list(v_flex().id("spaces-part")).size_full().min_h(0).text_size(13)
      .on_window_mouse_move((e, cx) => {
        if (e.pressed_button !== "left") this.cancelSpaceDrag(cx);
      })
      .when(searchRow, el => el.child(h_flex().flex_none().px(8).child(this.search(t, width))))
      .child(this.heading(t, narrow ? "" : "Spaces").mt(1).mx(narrow ? 0 : 8)
        .when(narrow, el => el.justify_center().px(0))
        .child(this.button(t, "sheet-new-space", "plus", "New space", () => run("space.new"))))
      .child(v_flex().id("sheet-spaces").flex_1().min_h(0).px(narrow ? 0 : 8)
        .overflow_y_scrollbar().mode("hover").track_scroll(this.scroll)
        .on_size_change((_size, cx) => {
          if (this.spaces.activeAt < 0) return;
          this.revealSpace();
          cx.notify();
        })
        .on_mouse_up("left", (_e, cx) => this.cancelSpaceDrag(cx))
        .children(spaceRows));
  }

  herdDiscovery(t) {
    return v_flex().id("herd-discovery").flex_none().mx(8).mb(7).p(8).gap(4).rounded(8)
      .bg(t.raised).border_1().border_color(t.border)
      .child(h_flex().items_start().gap(5)
        .child(div().flex_1().min_w(0).font_medium().text_size(12).text_color(t.foreground).child("Reach your spaces from anywhere"))
        .child(this.button(t, "herd-discovery-dismiss", "x", "Dismiss herd setup", () => setShared("herd.discoveryDismissed", true)).size(19)))
      .child(div().text_size(11.5).line_height("15px").text_color(t.muted).child("Pair your phone or other computers without SSH config."))
      .child(div().id("herd-discovery-setup").self_start().px(7).py(3).rounded(5).bg(t.hover).text_size(11.5)
        .text_color(t.foreground).cursor_pointer().hover(s => s.bg(t.selected))
        .on_click(() => run("mod.open", { name: "machine-add" })).child("Set up"));
  }

  agentList(t, narrow) {
    const grouped = groupedBySpace();
    // Flat has one order and no title over the rows that need you.
    const isFlat = flat();
    const sort = this.button(t, "sheet-agent-sort", "arrow-down-wide-narrow",
      `Sort agents: ${grouped ? "Grouped by space" : "Priority"}`,
      () => openOverlay({ mod: "agents", kind: "popup", width: FIT, props: { sortMenu: true } }));
    const mac = window()?.platform === "macos";
    const lights = mac && !window()?.fullscreen;
    const list = isFlat && !narrow;
    return v_flex().size_full().min_h(0).text_size(13)
      .when(list && lights, el => el.child(div().h(46).flex_none().child(this.flatTop(t))))
      .when(!narrow && !isFlat, el => el.child(this.heading(t, this.agentsTitle(t)).mx(8).mt(6).child(sort)))
      .when(!narrow && agents().length === 0, el => el.child(div()
        .when(isFlat, line => line.px(20).pt(10).text_size(13).line_height("19px").text_color(t.muted))
        .when(!isFlat, line => line.px(16).text_size(12).line_height("18px").text_color(t.dim))
        .tooltip("Older versions and agents inside tmux may not report it.")
        .child("Agents show up here once they report their status.")))
      .when(list, el => el.child(div().flex_1().min_h(0).child(this.agents.flatList(t, of => this.shelved.flatShelf(t, of)))))
      .when(!list, el => el.child(this.agents.keys.list(v_flex().id("sheet-agents")).flex_1().min_h(0).px(narrow ? 0 : 8).when(isFlat, rail => rail.pt(2))
        .overflow_y_scrollbar().mode("hover")
        .children(this.agents.rows(t, narrow))))
      .when(!narrow && this.unpaired && !shared("herd.discoveryDismissed"), el => el.child(this.herdDiscovery(t)))
      // Flat's rail has no footer: More is at its end.
      .when(narrow && isFlat, el => el.child(h_flex().h(44).flex_none().items_center().justify_center()
        .child(this.round(t, "sheet-more", "ellipsis", "More", at => this.openMore(at), { start: true }))))
      .when(narrow && (!isFlat || lights), el => el.child(h_flex().h(28).flex_none().items_center().justify_center()
        .child(div().id("sheet-agents-expand").text_color(t.dim).hover(s => s.text_color(t.foreground)).accessibility_label("Expand sidebar").tooltip("Expand sidebar")
          .on_click(toggleSidebar).child(icon("chevron-right", 16)))));
  }

  render() {
    const t = theme();
    if (this.menu) return this.menu.render(t);
    const root = layout();
    const node = findNode(root, SIDEBAR.id);
    const width = node?.size?.px ?? DEFAULT_SIDEBAR_WIDTH;
    const narrow = !expanded(width);
    if (this.part === "top") rememberWidth(root, node);
    switch (this.part) {
      case "top": return this.top(t, narrow, window()?.platform === "macos", width);
      case "foot": return this.footer(t, narrow);
      case "agents": return this.agents ? this.agentList(t, narrow) : div().size_full();
      default: return this.spaces ? this.spaceList(t, narrow, window()?.platform === "macos", width) : div().size_full();
    }
  }
}
