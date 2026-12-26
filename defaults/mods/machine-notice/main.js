// The notice at the lower right when a machine can't be reached: the machine
// with what broke, one sentence, one pill. It floats over the work area and
// draws nothing while every machine answers.
import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { hc, machines, run, setShared, shared, theme, window, checking } from "herdr";
import { STATES, hue, linksOf } from "./reason.js";
import { pill } from "./button.js";
import { notices, words } from "./notices.js";

const icons = "mods/workspace-chrome/";

export default class MachineNotice extends View {
  init(_props, cx) {
    this.listed = [];
    this.seen = {};
    this.retrying = {}; // name -> true while a Retry is in flight
    this.hidden = {}; // name -> the state whose notice was put away
    if (checking()) return;
    this.look(cx);
    cx.timer.every(1000, (cx) => {
      this.ticks = (this.ticks ?? 0) + 1;
      // While something is wrong, look often; else now and then.
      const often = Object.keys(this.seen).length > 0 || machines().some((m) => m.name && m.layout !== "ready");
      if (window()?.visible && this.ticks % (often ? 2 : 10) === 0) this.look(cx);
      if (Object.keys(this.seen).length) cx.notify();
    });
  }

  look(cx) {
    if (this.looking) return;
    this.looking = true;
    cx.spawn(async (cx) => {
      try {
        const r = await hc(["machine", "ls", "--json"]);
        if (r.code === 0) {
          this.listed = JSON.parse(r.stdout).machines ?? [];
          // The rows and pane headers say why a machine is away from this.
          const links = linksOf({ machines: this.listed });
          if (JSON.stringify(links) !== JSON.stringify(shared("machines.link") ?? {})) setShared("machines.link", links);
          cx.notify();
        }
      } catch {} finally {
        this.looking = false;
      }
    });
  }

  // Dial now, without waiting for the core's next try.
  retry(name, cx) {
    if (this.retrying[name]) return;
    this.retrying[name] = true;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await hc(["exec", "--on", name, "true"]);
      } catch {} finally {
        delete this.retrying[name];
        this.look(cx);
        cx.notify();
      }
    });
  }

  action(t, { name, state }) {
    if (state === "connected") return null;
    if (state === "refused") {
      return pill(t, `mn-login-${name}`, "key-round", "Log in", () => {
        run("terminal.open", { argv: ["hc", "machine", "login", name], name: `Log in to ${name}` });
      }, { kind: "main", passive: true });
    }
    const busy = Boolean(this.retrying[name]);
    return pill(t, `mn-retry-${name}`, "refresh-cw", busy ? "Retrying" : "Retry", (_e, cx) => this.retry(name, cx), { off: busy, passive: true });
  }

  card(t, notice) {
    const [title, about] = words(notice);
    const view = STATES[notice.state];
    const badge = view ? view.icon : `${icons}plug.svg`;
    const action = this.action(t, notice);
    return h_flex().id(`mn-${notice.name}`).w_full().pl(16).pr(8).gap(16).items_center()
      .child(h_flex().w(36).h(32).flex_shrink(0).items_end()
        .child(svg(`${icons}monitor.svg`).size(24).text_color(t.foreground))
        .child(div().ml(-4).child(svg(badge).size(16).text_color(view && view.color !== "idle" ? hue(t, view.color) : t.muted))))
      .child(v_flex().flex_1().min_w(0).gap(2)
        .child(div().truncate().text_size(14).font_semibold().text_color(t.foreground).child(title))
        .when(Boolean(about), (el) => el.child(div().truncate().text_size(12).text_color(t.muted).child(about))))
      .when(Boolean(action), (el) => el.child(action))
      .when(notice.state !== "connected", (el) => el.child(div().id(`mn-hide-${notice.name}`).size(24).flex_shrink(0).rounded(12)
        .flex().items_center().justify_center().cursor_pointer().role("button")
        .accessibility_label("Hide this notice").tooltip("Hide this notice").hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => { this.hidden[notice.name] = notice.state; cx.notify(); })
        .child(svg(`${icons}x.svg`).size(16).text_color(t.dim))));
  }

  render() {
    const t = theme();
    const all = notices(this.seen, this.listed, machines(), Date.now());
    // A notice put away returns when something else is wrong.
    for (const name of Object.keys(this.hidden)) {
      if (all.find((n) => n.name === name)?.state !== this.hidden[name]) delete this.hidden[name];
    }
    const shown = all.filter((n) => !this.hidden[n.name]);
    if (!shown.length) return div();
    return v_flex().id("machine-notice").w(380).py(10).gap(10).children(shown.map((n) => this.card(t, n)));
  }
}
