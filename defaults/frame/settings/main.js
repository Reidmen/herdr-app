// Settings: a page in the window, its own list of pages in the sidebar's place.
// With { alone: true } only one page shows, beside the sidebar: that is how
// Keys opens (app.help). Esc backs out of a picker, an edit or a detail, then
// goes back to the terminal.
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, Scrollbar, ScrollHandle } from "gpui-base";
import { theme, settings, updates, props, run, closeOverlay, nextCommand, window } from "herdr";
import { alpha } from "./button.js";
import { Copied } from "./copied.js";
import { atEdge, crumbs, lights, pastLights } from "./page.js";
import { surfaces } from "./surface.js";
import { ui } from "./ui.js";
import { store } from "./store.js";
import { lookPage } from "./pages/look.js";
import { keyboardPage } from "./pages/keyboard.js";
import { inputPage } from "./pages/input.js";
import { herdEnabled, herdPage } from "./pages/herd.js";
import { alertsPage } from "./pages/alerts.js";
import { updatesPage } from "./pages/updates.js";
import { privacyPage } from "./pages/privacy.js";

// Machines first, and the guide's own pages before the others. "keyboard" is
// Input here, and Keys where it stands alone: that is what the menu and the key
// that open it so are called.
const sections = () => [
  { id: "machines", title: herdEnabled() ? "Your herd" : "Machines", icon: "server" },
  { id: "look", title: "Look", icon: "palette" },
  { id: "keyboard", title: "Input", alone: "Keys", icon: "keyboard" },
  { id: "alerts", title: "Notifications", icon: "bell" },
  { id: "updates", title: "Updates", icon: "refresh-cw" },
  { id: "privacy", title: "Privacy", icon: "lock" },
];

export default class Settings extends View {
  init(_props, cx) {
    this.person = {};
    this.stack = [];
    this.section = null;
    this.handle = cx.focus_handle();
    this.picking = null;
    this.alone = Boolean(props()?.alone);
    this.copied = new Copied(cx.timer);
    this.initLook();
    this.initHerd();
    this.selectSection(props()?.section ?? "machines", cx);
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (command === "focus") this.focus(cx);
        else if (command.startsWith("section:")) this.selectSection(command.slice(8), cx);
      }
    });
  }

  reload(cx) {
    cx.spawn(async (cx) => {
      await this.load();
      cx.notify();
    });
  }

  focus(cx) {
    this.handle.focus();
    this.reload(cx);
  }

  selectSection(asked, cx) {
    const section = sections().some((option) => option.id === asked) ? asked : "machines";
    const previous = this.section;
    this.picking = null;
    this.stack.length = 0;
    this.cancelHerdEdit();
    if (previous !== section) {
      if (previous === "machines") this.leaveHerd();
      if (previous === "updates") this.stopUpdateCheck();
      this.section = section;
      this.rootScroll?.release();
      this.rootScroll = ScrollHandle.new();
      if (section === "machines") this.enterHerd(cx);
    }
    this.focus(cx);
    cx.notify();
  }

  // Up and down walk the list of pages while nothing on a page has the keyboard.
  step(by, cx) {
    const ids = sections().map(({ id }) => id);
    this.selectSection(ids[(ids.indexOf(this.section) + by + ids.length) % ids.length], cx);
  }

  pushDevice(member, cx) {
    this.cancelHerdEdit();
    this.stack.push({ key: member.key, name: member.name });
    this.detailScroll?.release();
    this.detailScroll = ScrollHandle.new();
    this.handle.focus();
    cx.notify();
  }

  popPage(cx) {
    this.stack.pop();
    this.cancelHerdEdit();
    this.handle.focus();
    cx.notify();
  }

  dismiss(cx) {
    if (this.picking) this.picking = null;
    else if (!this.cancelHerdEdit()) {
      if (this.stack.length) this.popPage(cx);
      else this.closeWindow();
      return;
    }
    this.handle.focus();
    cx.notify();
  }

  closeWindow() {
    closeOverlay(props().overlay);
  }

  // "Settings / Machines / vps": where you are. The way back to the list of
  // pages is its first step, where the page shows alone.
  header(t, detail, title, action) {
    const { title: parent } = sections().find(({ id }) => id === this.section) ?? sections()[0];
    return crumbs(t, [
      { icon: "settings", label: "Settings", go: this.alone ? () => run("app.settings") : detail ? (cx) => this.selectSection("machines", cx) : null },
      ...(detail ? [{ label: parent, go: (cx) => this.popPage(cx) }] : []),
      { label: title },
    ], { left: this.alone && atEdge() ? pastLights() : 18, end: action });
  }

  // The list of pages, where the sidebar's rows are, in their measures.
  navigation(t, narrow) {
    const u = updates();
    const waiting = Boolean(u.app.ready || (u.app.available && !(u.mode === "auto" && u.app.downloading)) || (u.core.ready && !u.core.managed));
    const row = (id, icon, title, onClick) => h_flex().id(id).h(34).flex_none().pl(13).pr(12).gap(11).items_center()
      .rounded(10).cursor_pointer().role("button").accessibility_label(title).tab_index(0).focus_ring(t.ring, -3)
      .hover(s => s.bg(t.raised)).on_click(onClick)
      .child(svg(`mods/workspace-chrome/${icon}.svg`).size(16).flex_none().text_color(t.muted))
      .child(div().flex_1().min_w(0).truncate().text_size(13.5).text_color(t.foreground).child(title));
    return v_flex().id("st-nav").flex_none().w(narrow ? 200 : 290).h_full().min_h(0).p(8).pr(narrow ? 9 : 10).relative()
      // The page ends above an alert; the sidebar's line goes on to the window's
      // edge, where the page cuts it.
      .child(div().id("st-nav-line").absolute().top(0).right(0).bottom(-2000).w(1).bg(t.hairline))
      // The window's own buttons stay clear above it.
      .when(lights(), el => el.pt(8 + 32 / settings().zoom))
      // The way out for the pointer; Esc for the keyboard.
      .child(h_flex().id("st-leave").h(36).mb(6).flex_none().pl(14).pr(12).gap(12).items_center().rounded(10)
        .cursor_pointer().role("button").accessibility_label("Leave Settings").tab_index(0).focus_ring(t.ring, -3).tooltip("Back to the terminal · Esc")
        .text_size(13.5).text_color(t.muted).hover(s => s.text_color(t.foreground))
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(() => this.closeWindow())
        .child(svg("mods/workspace-chrome/settings.svg").size(16).flex_none().text_color(t.muted))
        .child("Settings"))
      .child(v_flex().id("st-nav-scroll").flex_1().min_h(0).gap(2).overflow_y_scroll()
        .children(sections().map(({ id, title, icon }) => row("st-s-" + id, icon, title, (_e, cx) => this.selectSection(id, cx))
          .when(id === this.section, el => el.bg(t.raised))
          .when(id === "updates" && waiting, el => el.child(div().size(7).flex_none().rounded_full().bg(t.accent))))))
      .child(row("st-feedback", "messages-square", "Send feedback", () => run("app.feedback"))
        .when(Boolean(u.app.version) && !narrow, el => el.child(div().flex_none().text_size(12.5).text_color(t.dim).child(u.app.version))));
  }

  render(cx) {
    const colors = theme();
    const t = { ...colors, ...surfaces(colors) };
    const active = Boolean(window()?.active && this.handle.is_focused());
    if (active && !this.active) this.reload(cx);
    this.active = active;
    const narrow = globalThis.window.viewport_size().width / settings().zoom < 720;
    const detail = this.stack.at(-1);
    const member = detail && !detail.machine && this.herd?.members?.find(({ key }) => key === detail.key);
    const page = detail?.machine ? this.machineDetail(t, detail.machine, updates().core.version)
      : detail ? (member ? this.deviceDetail(t, member) : this.notice(t, "This device is no longer available."))
        : this[{ keyboard: "input", machines: "machines" }[this.section] ?? this.section ?? "machines"](t, cx);
    const here = sections().find(({ id }) => id === this.section);
    const title = detail ? member?.name ?? detail.name : (this.alone && here?.alone) || here?.title || "Machines";
    const action = !detail && this.section === "machines" ? this.machineHeaderAction(t) : null;
    const scrollId = detail ? "st-detail-body" : "st-body";
    return h_flex().id("settings").track_focus(this.handle).size_full().bg(t.background)
      // Its list is narrower in a narrow window.
      .on_size_change(({ width }, cx) => { if (width !== this.width) { this.width = width; cx.notify(); } })
      .on_action("overlay.close", (_e, cx) => { this.dismiss(cx); cx.stop_propagation(); })
      .on_key_down((e, cx) => {
        if (e.key === "escape") this.dismiss(cx);
        else if (!this.alone && !this.picking && this.handle.is_focused() && (e.key === "down" || e.key === "up")) this.step(e.key === "down" ? 1 : -1, cx);
        else return;
        cx.stop_propagation();
      })
      .when(!this.alone, el => el.child(this.navigation(t, narrow)))
      .child(v_flex().id("st-content").flex_1().min_w(0).h_full()
        .child(this.header(t, detail, title, action))
        .child(div().relative().flex_1().min_h(0)
          .id("st-page")
          .on_mouse_down("left", (_e, cx) => {
            if (!this.picking && !this.renameFocused && !this.handle.is_focused()) this.focus(cx);
            cx.stop_propagation();
          })
          .child(div().id(scrollId).size_full().overflow_y_scroll().track_scroll(detail ? this.detailScroll : this.rootScroll)
            // One column for every page, 720 from the left, also where one stands alone:
            // Keys is the same list as Input.
            .child(v_flex().w_full().max_w(720).px(8).pt(20).pb(28).gap(14)
              .when(this.broken || Boolean(this.readError), el => el.child(div().mx(20).px(12).py(8).rounded(9)
                .border_1().border_color(alpha(t.error ?? t.blocked, 0.27)).bg(alpha(t.error ?? t.blocked, 0.07))
                .child(this.notice(t, this.broken ? "settings.json has errors. Check settings.error before making changes." : this.readError))))
              .child(page)))
          .child(Scrollbar.vertical(scrollId).mode("hover").absolute().inset_0())));
  }
}

Object.assign(Settings.prototype, ui, store, lookPage, keyboardPage, inputPage, herdPage, alertsPage, updatesPage, privacyPage);
