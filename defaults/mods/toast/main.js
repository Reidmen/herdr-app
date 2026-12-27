// How notifications look. Anything can post one with notify({ title, body,
// level, icon, action }); replace this mod to restyle them all. Click to
// run its action (e.g. go to the agent) and dismiss it. Herdr brings the
// whole card in and draws its ground, so nothing here moves or fills.

import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { props, closeOverlay, run, settings, theme } from "herdr";
import { circle, pill } from "./button.js";
import { logIn } from "./login.js";
import { LOST, STATES, hue, plain, stateMark } from "./reason.js";

// What only tells something leads with a dot; what failed with the glyph every error has.
const DOT = { warning: "working", success: "done", info: "accent" };

// How much of what an agent asks a card says: four lines or so. The rest is a click away.
const ASKED = 150;

// Herdr's own alerts carry a state: the agent's mark, its name, the glyph and
// word its row shows, and Review, which only opens the terminal. What it asks is
// what the card is for: it has the card's width under them, and wraps.
function alert(t, p) {
  const open = () => {
    if (p.action?.name) run(p.action.name, p.action.args ?? {});
    closeOverlay(p.overlay);
  };
  const program = p.program;
  const mark = !program?.icon ? null
    : program.tint ? svg(program.icon).size(24).flex_none().text_color(t.foreground)
      : image(program.icon).size(24).flex_none();
  const review = pill(t, "toast-review", "eye", "Review", (_e, cx) => { cx.stop_propagation(); open(); }, { kind: "main" });
  return v_flex()
    .id("toast")
    .w_full()
    .flex_none()
    .py(10)
    .pl(18)
    .pr(10)
    .gap(4)
    .cursor_pointer()
    .on_click(open)
    .child(h_flex().w_full().gap(12).items_center()
      // The mark is 24 in a column of 20, as in the guide.
      .when(Boolean(mark), (el) => el.child(div().w(20).h(20).flex_none().relative().child(div().absolute().left(0).top(-2).child(mark))))
      .child(v_flex()
        .flex_1()
        .min_w_0()
        .child(div().truncate().text_size(16).line_height("21.6px").font_medium().text_color(t.foreground).child(p.name ?? p.title))
        .child(h_flex().h(19).children([stateMark(t, p.state, { size: 14 })].filter(Boolean))))
      .child(review))
    // Under the name, to the card's own edge.
    .when(Boolean(p.request), (el) => el.child(div().id("toast-request").pl(mark ? 32 : 0).pr(8).text_size(12).line_height("18px").text_color(t.muted)
      .font_family(settings()?.font_family ?? "JetBrains Mono").child(plain(p.request, ASKED))));
}

export default class Toast extends View {
  render() {
    const t = theme();
    const p = props() ?? {};
    if (p.state) return alert(t, p);
    // The machine that refused the key: Herdr names it, and a mod may pass on the core's own words.
    const login = p.login ?? /^([a-z0-9][a-z0-9_.-]{0,31}) needs login; run hc machine login \1$/.exec(p.body ?? "")?.[1];
    const body = login ? `${login} ${LOST.refused}.` : p.body;
    // An error stays until it was seen, so it can be put away.
    const failed = p.level === "error";
    const text = (value) => p.fitHeight
      ? div().child(value)
      : div().truncate().child(typeof value === "string" ? value.split("\n", 1)[0] : value);
    return h_flex()
      .id("toast")
      .relative()
      .when(p.fitHeight, (el) => el.w_full().min_h(64).flex_none().py(12))
      .when(!p.fitHeight, (el) => el.size_full())
      .pl(18)
      .pr(failed ? 34 : 18)
      .gap(12)
      .items_center()
      .cursor_pointer()
      .on_click(() => {
        if (p.action?.name) run(p.action.name, p.action.args ?? {});
        closeOverlay(p.overlay);
      })
      .child(p.icon ? image(p.icon).size(16).flex_none()
        : failed ? svg(STATES.error.icon).size(16).flex_none().text_color(hue(t, STATES.error.color))
          : div().size(8).rounded(4).flex_none().bg(t[DOT[p.level] ?? "accent"] ?? t.blocked))
      .child(
        v_flex()
          .flex_1()
          .overflow_hidden()
          .gap(2)
          .child(text(p.title ?? "").font_medium().text_size(14).text_color(t.foreground))
          .when(Boolean(body), (el) => el.child(text(body).text_size(13).text_color(t.muted)))
          .when(Boolean(login), (el) => el.child(h_flex().pt(6)
            .child(pill(t, "toast-login", "key-round", "Log in", (_e, cx) => { cx.stop_propagation(); logIn(login); closeOverlay(p.overlay); }, { kind: "main", small: true })))),
      )
      .when(failed, (el) => el.child(circle(t, "toast-hide", "x", "Hide this notice",
        (_e, cx) => { cx.stop_propagation(); closeOverlay(p.overlay); }, { size: 20, glyph: 16 }).absolute().right(8).top(8)));
  }
}
