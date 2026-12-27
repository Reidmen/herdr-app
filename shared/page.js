// The frame of a page: a screen in the window (an overlay of `kind: "page"`),
// not a dialog on it. A line of steps says where you are, as the breadcrumb of
// a terminal does. The pages of the app carry copies of shared/page.js.
import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { layout, run, settings, window } from "herdr";

const drawing = (icon) => (icon.includes("/") ? icon : `mods/workspace-chrome/${icon}.svg`);

// The window's own buttons lie on the page's corner where the system draws none.
export const lights = () => {
  const w = window();
  return w?.platform === "macos" && w.titlebar === "none" && !w.fullscreen;
};

// Whether a page beside the sidebar has nothing left of it, so the lights are on it.
export function atEdge() {
  const find = (node) => node?.id === "sidebar" ? node : (node?.children ?? []).reduce((found, child) => found ?? find(child), null);
  const sidebar = find(layout());
  return !sidebar || Boolean(sidebar.hidden);
}

export function windowButtons(t) {
  const w = window();
  if (!w?.buttons) return null;
  const windows = w.platform === "windows";
  const caption = (id, icon, name, command) => div().id(`page-${id}`).size(windows ? 28 : 22).flex_none().flex().items_center().justify_center()
    .rounded(windows ? 6 : 11).text_color(t.muted).cursor_pointer().when(!windows, (el) => el.bg(t.raised)).hover((s) => s.text_color(t.foreground))
    .role("button").accessibility_label(name).tooltip(name)
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(() => run(command))
    .child(svg(`mods/tabs/win-${icon}.svg`).size(16));
  return h_flex().flex_none().gap(8)
    .child(caption("minimize", "min", "Minimize", "window.minimize"))
    .child(caption("maximize", w.maximized ? "restore" : "max", w.maximized ? "Restore" : "Maximize", "window.maximize"))
    .child(caption("close-window", "close", "Close window", "window.close"));
}

// steps: { icon?, label, go?(cx) }, the last is where you are.
export function crumbs(t, steps, { left = 18, end = null } = {}) {
  const row = h_flex().id("page-crumbs").w_full().flex_none().h(46).pl(left).pr(14).gap(9).items_center().text_size(14).text_color(t.dim);
  steps.forEach(({ icon, label, go }, i) => {
    const last = i === steps.length - 1;
    const ink = last ? t.foreground : t.dim;
    if (i) row.child(div().flex_none().opacity(0.7).child("/"));
    const step = h_flex().id(`page-step-${i}`).gap(7).items_center().rounded(6).text_color(ink)
      .when(last, (el) => el.min_w(0).font_medium()).when(!last, (el) => el.flex_none())
      .when(Boolean(icon), (el) => el.child(svg(drawing(icon)).size(16).flex_none().text_color(ink)))
      .child(div().min_w(0).truncate().child(label));
    row.child(go && !last ? step.cursor_pointer().role("link").accessibility_label(label).tab_index(0).focus_ring(t.ring)
      .hover((s) => s.text_color(t.foreground)).on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click((_e, cx) => go(cx)) : step);
  });
  const buttons = windowButtons(t);
  return row.child(div().flex_1()).when(Boolean(end), (el) => el.child(end)).when(Boolean(buttons), (el) => el.child(buttons));
}

// Room for the lights left of the first step, at any zoom.
export const pastLights = () => (lights() ? Math.max(18, 84 / (settings()?.zoom ?? 1)) : 18);
