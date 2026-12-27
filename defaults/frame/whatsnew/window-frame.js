// The frame of a window that floats over the app (an overlay of `kind:
// "window"`): its title, which moves it, a way out, the page and what can be
// done. It speaks as a dialog does. The app's own windows carry copies of
// shared/window-frame.js.
import { div } from "gpui-kit";
import { h_flex, v_flex, Scrollbar } from "gpui-base";
import { circle } from "./button.js";

// Only the title moves the window, and only it shows the grab hand. lead: a
// mark before it. note: a quiet word after it. leave: what the way out is called.
export function windowTitle(t, id, title, close, { lead = null, note = null, leave = "Close" } = {}) {
  return h_flex().flex_none().h(60).pl(22).pr(14).gap(10).items_center().cursor_grab()
    .when(Boolean(lead), (el) => el.child(lead))
    .child(div().min_w(0).truncate().text_size(18).line_height("23px").font_bold().text_color(t.foreground).child(title))
    .when(Boolean(note), (el) => el.child(div().flex_none().text_size(13).text_color(t.dim).child(note)))
    .child(div().flex_1())
    .child(circle(t, id, "x", leave, close, { glyph: 16, over: t.raised }));
}

// What the window is about. Its bar always shows: a page taller than the window should look it.
export function windowBody(id, content) {
  return div().relative().flex_1().min_h(0).on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .child(div().id(id).size_full().overflow_y_scroll()
      // Padding inside, not on the scroll area: there it counts as content, and
      // a page that fits still shows a bar.
      .child(v_flex().w_full().px(22).pt(4).pb(20).child(content)))
    .child(Scrollbar.vertical(id).mode("always").absolute().inset_0());
}

// Its pills, at the end; what leads them stands before.
export function windowActions(t, pills, lead = null) {
  return h_flex().flex_none().px(22).py(14).gap(8).items_center().border_t(1).border_color(t.border)
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .when(Boolean(lead), (el) => el.child(lead)).child(div().flex_1()).children(pills);
}
