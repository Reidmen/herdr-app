// The notice at the lower right when a machine can't be reached: the machine
// with what broke, one sentence, one pill. It floats over the work area and
// draws nothing while every machine answers. What it knows of the machines is
// what the layout's bar keeps in shared "machines.listed" (keeper.js).
import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { agents, focused, hc, machines, run, setShared, shared, spaces, theme, window, checking } from "herdr";
import { STATES, hue, machineOf } from "./reason.js";
import { circle, pill } from "./button.js";
import { logIn } from "./login.js";
import { tellApart } from "./machine.js";
import { cards, clock, notices, sums, words } from "./notices.js";

const icons = "mods/workspace-chrome/";
// What Herdr leaves above and below a floating block (floats.rs).
const FRAME = 5;
// A name longer than this leaves no room for the words after it.
const LONG = 16;

// Whether a notice here stays until something is done: Herdr keeps such a one over the
// row that is typed in. That a machine is back is gone in a moment.
function tellStays(stays) {
  const kept = shared("notices.stays") ?? {};
  if (Boolean(kept["machine-notice"]) !== stays) setShared("notices.stays", { ...kept, "machine-notice": stays });
}

export default class MachineNotice extends View {
  init(_props, cx) {
    this.seen = {};
    this.retrying = {}; // name -> true while a Retry is in flight
    this.tried = {}; // name -> when the last Retry found it still away
    this.hidden = {}; // name -> the state whose notice was put away
    if (checking()) return;
    // A notice comes and goes with time too.
    cx.timer.every(1000, (cx) => { if (window()?.visible && Object.keys(this.seen).length) cx.notify(); });
  }

  // Dial now, without waiting for the core's next try. The card says so while it
  // dials, and when it was in vain.
  retry(name, cx) {
    if (this.retrying[name]) return;
    this.retrying[name] = true;
    cx.notify();
    cx.spawn(async (cx) => {
      let reached = false;
      try {
        reached = (await hc(["exec", "--on", name, "true"])).code === 0;
      } catch {} finally {
        delete this.retrying[name];
        if (reached) delete this.tried[name];
        else this.tried[name] = Date.now();
        cx.notify();
      }
    });
  }

  // names: every machine the card is about. A login is one machine's at a time.
  action(t, { names, state }) {
    const [name] = names;
    if (state === "connected") return null;
    if (state === "refused") {
      return pill(t, `mn-login-${name}`, "key-round", "Log in", () => logIn(name), { kind: "main" });
    }
    // While the core dials there is nothing to press.
    return pill(t, `mn-retry-${name}`, "refresh-cw", "Retry", (_e, cx) => names.forEach((one) => this.retry(one, cx)), { off: state === "reconnecting" });
  }

  // The machine with what broke on its corner, one sentence, one pill: the guide's card.
  card(t, found) {
    const { names } = found, name = names[0], many = names.length > 1;
    const notice = found.state !== "offline" ? found
      : names.every((one) => this.retrying[one]) ? { ...found, state: "reconnecting" }
        : names.every((one) => this.tried[one]) ? { ...found, tried: clock(Math.max(...names.map((one) => this.tried[one])), Date.now()) } : found;
    const [title, about] = many ? sums(notice) : words({ ...notice, name });
    // A name gives way before what is said of it, and keeps the part that tells it from another.
    const [start, end] = title.startsWith(name) && !many ? tellApart(name, (shared("machines.listed") ?? []).map((m) => m.name)) : ["", ""];
    const split = Boolean(end) || start.length > LONG;
    const part = (words) => div().min_w(0).truncate().child(words);
    const view = STATES[notice.state];
    const badge = view ? view.icon : `${icons}plug.svg`;
    const action = this.action(t, notice);
    return h_flex().id(`mn-${name}`).relative().w_full().pl(18).pr(12).gap(12).items_center()
      .child(h_flex().flex_1().min_w(0).gap(14).items_center()
        .child(div().relative().size(32).flex_none().flex().items_center().justify_center()
          .child(svg(`${icons}monitor.svg`).size(24).flex_none().text_color(t.foreground))
          // On a disc of the card's own ground, so the glyphs never touch.
          .child(div().absolute().right(-5).bottom(-5).size(18).p(1).rounded(9).bg(t.popover)
            .child(svg(badge).size(16).text_color(view && view.color !== "idle" ? hue(t, view.color) : t.muted))))
        .child(v_flex().flex_1().min_w(0).gap(3)
          .child(h_flex().id(`mn-title-${name}`).min_w(0).text_size(15).line_height("20.25px").font_semibold().text_color(t.foreground).tooltip(many ? names.join(", ") : title)
            .when(!split, (el) => el.child(part(title)))
            .when(split, (el) => el.child(part(start)).child(div().flex_none().child(`${end}\u00a0${title.slice(name.length + 1)}`))))
          .when(Boolean(about), (el) => el.child(div().truncate().text_size(14).line_height("20.3px").text_color(t.muted).child(about)))))
      .when(Boolean(action), (el) => el.child(action))
      // In the card's corner, clear of the drawn parts: a notice that covers a terminal can be put away.
      .when(notice.state !== "connected", (el) => el.child(circle(t, `mn-hide-${name}`, "x", "Hide this notice",
        (_e, cx) => { for (const one of names) this.hidden[one] = found.state; cx.notify(); }, { size: 20, glyph: 16 })
        .absolute().right(2).top(-10)));
  }

  render() {
    const t = theme();
    const holds = (name) => spaces().some((s) => s.machine === name) || agents().some((a) => machineOf(a.address) === name);
    const all = notices(this.seen, shared("machines.listed") ?? [], machines(), Date.now(), holds);
    // A notice put away returns when something else is wrong.
    for (const name of Object.keys(this.hidden)) {
      if (all.find((n) => n.name === name)?.state !== this.hidden[name]) delete this.hidden[name];
    }
    for (const name of Object.keys(this.tried)) if (all.find((n) => n.name === name)?.state !== "offline") delete this.tried[name];
    const shown = all.filter((n) => !this.hidden[n.name]);
    tellStays(shown.some((n) => n.state !== "connected"));
    if (!shown.length) return div();
    // Tab reaches its buttons; Escape gives the keyboard back to the terminal.
    return v_flex().id("machine-notice").w(378).py(12 - FRAME).gap(12)
      .on_key_down((e, cx) => {
        if (e.key !== "escape") return;
        cx.stop_propagation();
        const pane = focused()?.pane;
        if (pane) run("pane.focus", { pane });
      })
      .children(cards(shown).map((n) => this.card(t, n)));
  }
}
