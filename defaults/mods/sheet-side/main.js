import { View, div } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle } from "gpui-base";
import { agents, checking, hc, layout, nextCommand, openOverlay, props, run, setShared, settings, shared, spaces, theme, window } from "herdr";
import { AgentList, SHELF_ROW } from "./agents.js";
import { SidebarMenu, icon, waitingUpdate } from "./menus.js";
import { circle, pill } from "./button.js";
import { machineName } from "./here.js";
import { back } from "./list-keys.js";
import { FIT, under } from "./menu-panel.js";
import { shortcut } from "./shortcut.js";
import { SpaceList } from "./spaces.js";
import { partShown, partStart } from "./on-screen.js";
import { SIDEBAR, DEFAULT_SIDEBAR_WIDTH, expanded, findNode, rememberWidth, toggleSidebar } from "./sidebar.js";

// More's menu goes on under New, to 7 before the sidebar's edge, as the guide has it.
const MORE = { past: 37, down: 8 };
// The sidebar's top row.
const TOP_ROW = 46;

// A personal copy of an older layout still has a Spaces block of its own over the
// agents: it draws the shelf then, and the agents' list leaves it out.
export const spacesBlock = () => partShown("spaces");

export default class SheetSide extends View {
  init(_props, cx) {
    const options = props();
    if (options?.menu) { this.menu = new SidebarMenu(options, cx); return; }
    this.part = options?.part ?? "spaces";
    const persist = !checking();
    this.handle = cx.focus_handle();
    if (persist) cx.spawn(async cx => { for (;;) if (await nextCommand() === "focus") { this.takeKeyboard(); cx.notify(); } });
    if (this.part === "spaces") {
      this.spaces = new SpaceList(cx, persist, spacesBlock);
      this.scroll = ScrollHandle.new();
      // The shelf, open for good, in a block of its own.
      this.host = new AgentList(cx, persist);
      this.host.shelves.spaces = true;
      this.host.keys = this.spaces.keys;
      this.host.show = (_id, index) => this.scroll.scroll_to_item(index);
      this.host.scrolls.spaces = this.scroll;
      this.host.origin = () => this.origin();
    } else if (this.part === "agents") {
      this.agents = new AgentList(cx, persist);
      this.agents.origin = () => this.origin();
      // The spaces are a shelf under the agents. Only the list that is on screen asks
      // git and the core: with the sidebar hidden, neither does.
      this.shelved = new SpaceList(cx, persist, () => partShown("agents") && !spacesBlock());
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

  // The window's buttons lie on the sidebar, so the list has the top row over it.
  lit() {
    return window()?.platform === "macos" && !window()?.fullscreen;
  }

  // Where this part's list begins in the window, and how wide the part is, in px at
  // zoom 1: for a menu that a key opens beside a row. null where the layout doesn't tell.
  origin() {
    const zoom = settings()?.zoom ?? 1, view = globalThis.window?.viewport_size?.();
    const at = (axis, side) => partStart(this.part, axis, view?.[side] / zoom, this.size?.[side] / zoom);
    const x = at("x", "width"), y = at("y", "height");
    if (x === null || y === null) return null;
    const row = this.lit() && !this.narrowed && (this.part === "spaces" || !spacesBlock()) ? TOP_ROW : 0;
    return { x, y: y + row + (this.part === "spaces" ? SHELF_ROW : this.hint ?? 0), width: this.size ? this.size.width / zoom : null };
  }

  // A part tells its own size, for `origin`.
  sized(el) {
    return el.on_size_change((size) => { this.size = size; });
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

  openMore(at) {
    openOverlay({ mod: "sheet-side", kind: "popup", width: FIT, at, props: { menu: "more", at } });
  }

  // More, on the top row and at the rail's end, with a dot while an update waits.
  more(t, place) {
    const waiting = Boolean(waitingUpdate());
    return this.round(t, "sheet-more", "ellipsis", "More", at => this.openMore(at), place).relative()
      .when(waiting, el => el.child(div().absolute().top(5).right(5).size(5).rounded_full().bg(t.accent)));
  }

  // A round button of the bar. A press on it never drags the window, and what it
  // opens lies under it.
  round(t, id, glyph, label, action, place) {
    return circle(t, id, glyph, label, () => action(this.under ?? "pointer"))
      .on_mouse_down("left", (e, cx) => { this.under = under(e, place); cx.stop_propagation(); });
  }

  // The top row: a quiet Search, More and New. Search goes to an agent, a tab
  // or a space; every command is on its own key.
  searchRow(t) {
    const hint = shortcut("mod.open:picker");
    return h_flex().size_full().pl(8).pr(12).pb(2).items_center().on_key_down((e, cx) => this.leave(e, cx))
      .child(h_flex().id("sheet-search").h(36).flex_1().min_w(0).pl(14).pr(12).gap(12).items_center().rounded(12)
        .track_focus(this.handle).tab_index(0).focus_ring(t.ring, -3)
        .text_size(13.5).text_color(t.muted).cursor_pointer().active(s => s.opacity(0.7))
        .role("button").accessibility_label("Search").tooltip(hint ? `Search · ${hint}` : "Search")
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(() => run("mod.open", { name: "picker" }))
        .child(icon("search", 16)).child(div().min_w(0).truncate().child("Search")))
      .child(this.more(t, MORE))
      .child(this.round(t, "sheet-new", "plus", "New", () => run("mod.open", { name: "new-menu" })));
  }

  top(t, narrow, mac) {
    const hasLights = mac && !window()?.fullscreen;
    // The toggle is in More; under window buttons the whole row moves into the list.
    if (!narrow) return hasLights ? div().size_full() : this.searchRow(t);
    const rail = h_flex().size_full().justify_center();
    // The bottom expand button stays clear of the native title bar at any zoom.
    if (hasLights && window()?.titlebar === "none") return rail;
    return rail.pt(8).items_start().child(this.round(t, "sheet-sidebar-toggle", "sidebar", "Expand sidebar", toggleSidebar));
  }

  // The machine switcher, for a personal copy with a footer block. With one computer
  // it names that, and its menu still leads to another.
  footer(t, narrow) {
    const machine = spaces().find(s => s.active)?.machine ?? null;
    const label = machineName(machine);
    const openMachines = () => openOverlay({ mod: "sheet-side", kind: "popup", width: FIT, props: { menu: "machines" } });
    const switcher = h_flex().id("sheet-machines").track_focus(this.handle).tab_index(0).focus_ring(t.ring, -2)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).items_center().rounded(8).cursor_pointer()
      .text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground))
      .accessibility_label(label).tooltip(label).on_click(openMachines);
    const row = h_flex().size_full().items_center().on_key_down((e, cx) => this.leave(e, cx));
    // Every machine is drawn as a computer, so on the rail another one is its name.
    if (narrow) return row.justify_center().child(switcher.w(40).h(28).justify_center().text_size(10)
      .child(machine ? div().min_w(0).truncate().child(machine) : icon("monitor", 16)));
    return row.px(8).border_t(1).border_color(t.hairline ?? t.border).child(switcher.h(28).min_w(0).px(12).gap(10).text_size(13)
      .child(icon("monitor", 16)).child(div().min_w(0).truncate().child(label)).child(icon("chevron-down", 16)));
  }

  revealSpace() {
    if (this.spaces.activeAt >= 0) this.scroll.scroll_to_item(this.spaces.activeAt);
  }

  cancelSpaceDrag(cx) {
    if (this.spaces.pressed === null) return;
    this.spaces.pressed = this.spaces.over = null;
    cx.notify();
  }

  // The Spaces block of a personal copy: the shelf under its own heading, or
  // the rail's marks when the sidebar is narrow.
  spaceList(t, narrow) {
    const lights = this.lit();
    const all = spaces();
    this.spaces.keys.begin();
    const part = narrow ? null : this.spaces.spaceShelf(t, this.host, { headed: false });
    const rows = narrow ? this.spaces.rail(t, all) : part?.rows.map(row => row.el) ?? [];
    const active = all.find(s => s.active)?.id;
    this.spaces.keys.end(`space ${active}`);
    if (active !== this.revealed || this.spaces.activeAt !== this.revealedAt || this.narrow !== narrow) {
      this.revealed = active;
      this.revealedAt = this.spaces.activeAt;
      this.narrow = narrow;
      this.revealSpace();
    }
    const add = this.round(t, "sheet-new-space", "plus", "New space", () => run("space.new"));
    return this.sized(this.spaces.keys.list(v_flex().id("spaces-part"))).size_full().min_h(0).text_size(13)
      .on_window_mouse_move((e, cx) => {
        if (e.pressed_button !== "left") this.cancelSpaceDrag(cx);
      })
      .when(!narrow && lights, el => el.child(div().h(TOP_ROW).flex_none().child(this.searchRow(t))))
      .child(h_flex().h(SHELF_ROW).flex_none().items_center()
        .when(narrow, el => el.justify_center())
        .when(!narrow, el => el.px(8).child(h_flex().flex_1().px(12).gap(10).text_color(t.dim)
          .child("Spaces").child(div().child(String(all.length)))))
        .child(add))
      .child(v_flex().id("sheet-spaces").flex_1().min_h(0).px(narrow ? 0 : 8)
        .overflow_y_scrollbar().mode("hover").track_scroll(this.scroll)
        .on_size_change((_size, cx) => {
          if (this.spaces.activeAt < 0) return;
          this.revealSpace();
          cx.notify();
        })
        .on_mouse_up("left", (_e, cx) => this.cancelSpaceDrag(cx))
        .children(rows));
  }

  herdDiscovery(t) {
    return v_flex().id("herd-discovery").flex_none().px(20).pt(10).pb(14).gap(6)
      .border_t(1).border_color(t.hairline ?? t.border)
      .child(h_flex().items_center().gap(8)
        .child(div().flex_1().min_w(0).font_medium().text_size(14).line_height("19px").text_color(t.foreground).child("Reach your spaces from anywhere"))
        .child(circle(t, "herd-discovery-dismiss", "x", "Dismiss herd setup", () => setShared("herd.discoveryDismissed", true), { size: 28, glyph: 16 })))
      .child(div().text_size(13).line_height("19px").text_color(t.muted).child("Pair your phone or other computers without SSH config."))
      .child(pill(t, "herd-discovery-setup", "plug", "Set up", () => run("mod.open", { name: "machine-add" }), { small: true }).self_start().mt(2));
  }

  agentList(t, narrow) {
    const block = spacesBlock();
    const lights = this.lit(), alone = !narrow && agents().length === 0;
    if (!alone) this.hint = 0;
    return this.sized(v_flex().id("agents-part")).size_full().min_h(0).text_size(13)
      .when(!narrow && lights && !block, el => el.child(div().h(TOP_ROW).flex_none().child(this.searchRow(t))))
      .when(alone, el => el.child(div().id("agents-hint").on_size_change(size => { this.hint = size.height / (settings()?.zoom ?? 1); })
        .px(20).pt(10).line_height("19px").text_color(t.muted)
        .tooltip("Older versions and agents inside tmux may not report it.")
        .child("Agents show up here once they report their status.")))
      .when(!narrow, el => el.child(div().flex_1().min_h(0).child(this.agents.drawList(t, of => (block ? null : this.shelved.spaceShelf(t, of))))))
      .when(narrow, el => el.child(this.agents.keys.list(v_flex().id("sheet-agents")).flex_1().min_h(0).pt(2)
        .overflow_y_scrollbar().mode("hover").track_scroll(this.agents.scrolls.rail)
        .children(this.agents.rail(t))))
      .when(!narrow && this.unpaired && !shared("herd.discoveryDismissed"), el => el.child(this.herdDiscovery(t)))
      // The rail has no top row: More is at its end.
      .when(narrow, el => el.child(h_flex().h(44).flex_none().items_center().justify_center()
        .child(this.more(t, { start: true }))))
      .when(narrow && lights, el => el.child(h_flex().h(44).flex_none().items_center().justify_center()
        .child(this.round(t, "sheet-agents-expand", "sidebar", "Expand sidebar", toggleSidebar))));
  }

  render() {
    const t = theme();
    if (this.menu) return this.menu.render(t);
    const root = layout();
    const node = findNode(root, SIDEBAR.id);
    const width = node?.size?.px ?? DEFAULT_SIDEBAR_WIDTH;
    const narrow = this.narrowed = !expanded(width);
    if (this.part === "top") rememberWidth(root, node);
    switch (this.part) {
      case "top": return this.top(t, narrow, window()?.platform === "macos");
      case "foot": return this.footer(t, narrow);
      case "agents": return this.agents ? this.agentList(t, narrow) : div().size_full();
      default: return this.spaces ? this.spaceList(t, narrow) : div().size_full();
    }
  }
}
