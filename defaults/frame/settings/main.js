import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, Scrollbar, ScrollHandle } from "gpui-base";
import { theme, settings, updates, props, run, closeOverlay, nextCommand, window } from "herdr";
import { alpha } from "./button.js";
import { MONO, palette, ui } from "./ui.js";
import { store } from "./store.js";
import { lookPage } from "./pages/look.js";
import { keyboardPage } from "./pages/keyboard.js";
import { inputPage } from "./pages/input.js";
import { herdEnabled, herdPage } from "./pages/herd.js";
import { alertsPage } from "./pages/alerts.js";
import { updatesPage } from "./pages/updates.js";
import { privacyPage } from "./pages/privacy.js";

// Machines first. "keyboard" keeps its old id: it is the Input page now, on
// every platform.
const sections = () => [
  { id: "machines", title: herdEnabled() ? "Your herd" : "Machines", icon: "server" },
  { id: "look", title: "Look", icon: "palette" },
  { id: "keyboard", title: "Input", icon: "keyboard" },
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

  // "Settings / Machines / vps": where you are, each step with its picture.
  header(t, padding, detail, title, action) {
    const { icon, title: parent } = sections().find(({ id }) => id === this.section) ?? sections()[0];
    const picture = (name, color) => svg(`mods/workspace-chrome/${name}.svg`).size(16).flex_none().text_color(color);
    const slash = () => div().flex_none().text_size(14).text_color(t.dim).child("/");
    return h_flex().id("st-header").h(48).flex_none().pl(padding).pr(Math.max(10, padding - 10))
      .gap(8).items_center()
      .on_mouse_down("left", (_e, cx) => this.focus(cx))
      .child(picture("settings", t.dim))
      .child(div().flex_none().text_size(14).text_color(t.muted).child("Settings"))
      .child(slash())
      .when(Boolean(detail), el => el
        .child(h_flex().id("st-device-back").flex_none().h(26).px(6).gap(6).rounded(6).items_center()
          .text_size(14).text_color(t.muted).cursor_pointer().role("button")
          .hover(s => s.bg(t.plateHover).text_color(t.foreground))
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .on_click((_e, cx) => this.popPage(cx))
          .child(picture(icon, t.dim))
          .child(parent))
        .child(slash()))
      .when(!detail, el => el.child(picture(icon, t.foreground)))
      .child(div().flex_1().min_w(0).truncate().text_size(14).font_semibold().text_color(t.foreground).child(title))
      .when(Boolean(action), el => el.child(action))
      .child(div().id("st-close").size(26).flex_none().rounded(6).flex().items_center().justify_center()
        .cursor_pointer().text_color(t.dim).hover(s => s.bg(t.plateHover).text_color(t.foreground))
        .role("button").accessibility_label("Close Settings").tooltip("Close Settings")
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click(() => this.closeWindow())
        .child(svg("mods/workspace-chrome/x.svg").size(16)));
  }

  navigation(t, compact) {
    const u = updates();
    const waiting = Boolean(u.app.ready || (u.app.available && !(u.mode === "auto" && u.app.downloading)) || (u.core.ready && !u.core.managed));
    return v_flex().id("st-nav").flex_none().w(compact ? 160 : 220).h_full().min_h(0)
      .border_r(1).border_color(t.subtleBorder)
      .child(h_flex().id("st-brand").h(48).flex_none().px(compact ? 14 : 20).items_center().justify_between().gap(8)
        .on_mouse_down("left", (_e, cx) => this.focus(cx))
        .child(h_flex().gap(11).items_center()
          .child(svg("mods/workspace-chrome/settings.svg").size(16).flex_none().text_color(t.muted))
          .child(div().text_size(14).text_color(t.muted).child("Settings")))
        .when(Boolean(u.app.version), el => el.child(div().text_size(11).font_family(MONO).text_color(t.dim).child(u.app.version))))
      .child(div().id("st-nav-scroll").flex_1().min_h(0).overflow_y_scrollbar()
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .child(v_flex().min_h_full().px(8).pb(8).gap(2).children(sections().map(({ id, title, icon }) => {
          const selected = id === this.section;
          return h_flex().id("st-s-" + id).h(34).flex_none().gap(11).px(12).items_center()
            .rounded(10).cursor_pointer()
            .when(selected, el => el.bg(t.navActive))
            .when(!selected, el => el.hover(s => s.bg(t.navHover)))
            .text_color(t.foreground)
            .on_click((_e, cx) => this.selectSection(id, cx))
            .child(svg(`mods/workspace-chrome/${icon}.svg`).size(16).flex_none().text_color(t.muted))
            .child(div().flex_1().min_w(0).truncate().text_size(14).child(title))
            .when(id === "updates" && waiting, el => el.child(div().w(7).h(7).flex_none().rounded_full().bg(t.accent)));
        }))
        .child(div().flex_1())
        .child(div().mt(8).pt(6).border_t(1).border_color(t.subtleBorder)
          .child(h_flex().id("st-feedback").h(30).px(12).gap(11).items_center().rounded(10)
            .text_size(12).text_color(t.dim).cursor_pointer().role("button")
            .hover(s => s.bg(t.navHover).text_color(t.foreground))
            .on_click(() => run("app.feedback"))
            .child(svg("mods/workspace-chrome/messages-square.svg").size(16))
            .child("Send feedback")))));
  }

  render(cx) {
    const colors = theme();
    const t = { ...colors, ...palette(colors) };
    const active = Boolean(window()?.active && this.handle.is_focused());
    if (active && !this.active) this.reload(cx);
    this.active = active;
    const { width, height } = globalThis.window.viewport_size();
    const zoom = settings().zoom;
    const compact = width / zoom < 700;
    const padding = compact ? 14 : 28;
    const detail = this.stack.at(-1);
    const member = detail && !detail.machine && this.herd?.members?.find(({ key }) => key === detail.key);
    const page = detail?.machine ? this.machineDetail(t, detail.machine, updates().core.version)
      : detail ? (member ? this.deviceDetail(t, member) : this.notice(t, "This device is no longer available."))
        : this[{ keyboard: "input", machines: "machines" }[this.section] ?? this.section ?? "machines"](t, cx);
    const title = detail ? member?.name ?? detail.name : sections().find(({ id }) => id === this.section)?.title ?? "Machines";
    const action = !detail && this.section === "machines" ? this.machineHeaderAction(t) : null;
    const scrollId = detail ? "st-detail-body" : "st-body";
    return h_flex().id("settings").track_focus(this.handle).w_full().bg(t.canvas)
      .h(Math.max(1, Math.min(740, height * 0.86 / zoom) - 2))
      .on_key_down((e, cx) => {
        if (e.key !== "escape") return;
        this.dismiss(cx);
        cx.stop_propagation();
      })
      .child(this.navigation(t, compact))
      .child(v_flex().id("st-content").flex_1().min_w(0).h_full()
        .child(this.header(t, padding, detail, title, action))
        .child(div().relative().flex_1().min_h(0)
          .id("st-page")
          .on_mouse_down("left", (_e, cx) => {
            if (!this.picking && !this.renameFocused && !this.handle.is_focused()) this.focus(cx);
            cx.stop_propagation();
          })
          .child(div().id(scrollId).size_full().overflow_y_scroll().track_scroll(detail ? this.detailScroll : this.rootScroll)
            .child(v_flex().w_full().max_w(736).mx_auto().px(padding).py(20).gap(14)
              .when(this.broken || Boolean(this.readError), el => el.child(div().px(12).py(8).rounded(8)
                .border_1().border_color(alpha(t.error ?? t.blocked, 0.27)).bg(alpha(t.error ?? t.blocked, 0.07))
                .child(this.notice(t, this.broken ? "settings.json has errors. Check settings.error before making changes." : this.readError))))
              .child(page)))
          .child(Scrollbar.vertical(scrollId).mode("always").absolute().inset_0())));
  }
}

Object.assign(Settings.prototype, ui, store, lookPage, keyboardPage, inputPage, herdPage, alertsPage, updatesPage, privacyPage);
