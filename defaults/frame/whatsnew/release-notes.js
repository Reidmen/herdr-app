import { div, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { settings } from "herdr";

export function versionHeader(t, note) {
  const [year, month, day] = note.date.split("-");
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const date = year && months[Number(month) - 1] && Number(day)
    ? `${months[Number(month) - 1]} ${Number(day)}` : note.date;
  return h_flex().gap(8).items_center().text_size(14).line_height("18.9px").text_color(t.dim)
    .child(`Herdr ${note.version}`).child(div().text_size(12.5).child(date));
}

// What a release brought, one under the other: its picture, a name and what it
// does. No boxes: space sets them apart. Then what it fixed, a line each.
export function releaseItems(t, note, { width = 0, onSizeChange } = {}) {
  const body = v_flex().id(`release-items-${note.version}`).w_full().gap(20);
  if (onSizeChange) body.on_size_change(onSizeChange);
  const mediaWidth = width / settings().zoom;
  const picture = (media) => image(media.path).w_full().h(Math.max(1, mediaWidth) * media.height / media.width).flex_none().rounded(14);
  const said = (text) => div().max_w(660).text_size(13).line_height("19px").text_color(t.muted).child(text);
  const heading = (text) => div().text_size(14).line_height("20px").font_medium().text_color(t.foreground).child(text);
  for (const item of note.items.filter((item) => !item.fixed)) {
    body.child(v_flex().w_full().gap(2)
      .children(item.media.map((media) => div().w_full().pb(10).child(picture(media))))
      .when(Boolean(item.headline), (el) => el.child(heading(item.headline)))
      .when(Boolean(item.detail), (el) => el.child(said(item.detail))));
  }
  const fixes = note.items.filter((item) => item.fixed);
  if (fixes.length) {
    body.child(v_flex().w_full().gap(6).child(heading("Also fixed"))
      .children(fixes.map((item) => v_flex().w_full().gap(10)
        .child(said([item.headline, item.detail].filter(Boolean).join(" ")))
        .children(item.media.map(picture)))));
  }
  return body;
}
