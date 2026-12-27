// Every menu of the app: rows of an icon, a word and what stands at the end, on
// one panel, moved through with the arrows. Mods that open one carry copies of
// shared/menu-panel.js. An item is { label, icon (a name in mods/workspace-chrome/ or
// a drawing's path) or picture, action(cx) } and, where it applies: key (its own
// name, else the label), hint (its key), note (a word at the end), danger,
// off, checked, separated (a line over it), more (it opens a part under itself:
// "right" or "down"), end (an element of its own at the end).
// A row stays where it was first drawn and does what it did then, for as long as
// the menu is open: a press can't land on what took its place.
import { div, image, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { settings } from "herdr";

export const ROW = 32, PAD = 6, LINE = 11;
// A popup opened with this width is as wide as what is in it, a menu at least 230 with its frame.
export const FIT = 0;
const LEAST = 228, MOST = 420;

const drawing = (icon) => (icon.includes("/") ? icon : `mods/workspace-chrome/${icon}.svg`);
// An item's own name, never its place: a list is built again while it is open.
export const keyOf = (item) => item.key ?? item.label;
export const mono = () => settings().font_family ?? "JetBrains Mono";

// A key as it is printed on the keyboard.
export const keycap = (t, text) => h_flex().flex_none().h(19).px(6).items_center().rounded(5).border_1().border_color(t.border)
  .bg(t.popover).font_family(mono()).text_size(11).line_height("11px").font_semibold().text_color(t.muted).child(text);

export const menuLine = (t) => div().flex_none().mx(12).my(5).h(1).bg(t.border);

// The ring of a row the keyboard is on: 2 wide, inside the row.
export const ring = (t) => div().absolute().left(1).top(1).right(1).bottom(1).rounded(11).border_2().border_color(t.ring);

// on: the keyboard is on it. side: from the row's edge to its icon.
export function menuRow(t, item, on, press, { side = 10, corner = 9 } = {}) {
  const danger = t.error ?? t.blocked;
  const ink = item.off ? t.disabled ?? t.dim : item.danger ? danger : t.foreground;
  const quiet = item.danger && !item.off ? danger : item.off ? ink : t.muted;
  const picture = item.icon ? svg(drawing(item.icon)).size(16).flex_none().text_color(quiet)
    : item.picture?.icon ? (item.picture.tint ? svg(item.picture.icon).size(16).flex_none().text_color(quiet) : image(item.picture.icon).size(16).flex_none())
      : div().size(16).flex_none();
  return h_flex().id(`menu-item-${keyOf(item)}`).relative().h(ROW).px(side).gap(10).rounded(corner).items_center().flex_none()
    .text_size(13.5).text_color(ink)
    .role("menu_item").accessibility_label(item.label).when(on, (el) => el.aria_active_descendant())
    .when(!item.off, (el) => el.cursor_pointer().hover((s) => s.bg(t.raised)).on_click((_e, cx) => press(item, cx)))
    // The word stands 1 further from its icon, which has a column of 18.
    .child(div().flex_none().px(1).child(picture))
    .child(div().flex_auto().min_w(0).truncate().child(item.label))
    .when(Boolean(item.end), (el) => el.child(item.end))
    .when(Boolean(item.note), (el) => el.child(div().flex_none().text_size(12.5).text_color(t.dim).child(item.note)))
    .when(Boolean(item.hint), (el) => el.child(keycap(t, item.hint)))
    .when(Boolean(item.checked), (el) => el.child(svg(drawing("check")).size(16).flex_none().text_color(t.muted)))
    .when(Boolean(item.more), (el) => el.child(svg(drawing(`chevron-${item.more}`)).size(16).flex_none().text_color(t.dim)))
    .when(on, (el) => el.child(ring(t)));
}

// Where the keyboard is in a menu: on no row until a key moves it there. It
// stays with its item; when that is off, it is on none.
export class MenuKeys {
  constructor(cx) {
    this.at = null;
    this.drawn = null; // the rows as they were first drawn
    this.handle = cx.focus_handle();
    this.handle.focus();
  }

  // The rows to draw for `items`: those of the first time, in their order, with
  // what is said of them now, under the lines that were over them. One that no
  // longer applies is off in its place; one that came since waits for the next
  // time the menu opens.
  hold(items) {
    this.drawn ??= items.length ? items : null;
    const now = new Map(items.map((item) => [keyOf(item), item]));
    return (this.drawn ?? []).map((item) => ({ ...(now.get(keyOf(item)) ?? { ...item, off: true, hint: "" }), separated: item.separated }));
  }

  item(items) {
    return items.find((item) => keyOf(item) === this.at && !item.off) ?? null;
  }

  on(item) {
    return keyOf(item) === this.at && !item.off;
  }

  move(items, step) {
    const open = items.filter((item) => !item.off);
    if (!open.length) return null;
    const from = open.findIndex((item) => keyOf(item) === this.at);
    const to = from < 0 ? (step > 0 ? 0 : open.length - 1) : (from + step + open.length) % open.length;
    this.at = keyOf(open[to]);
    return items.indexOf(open[to]);
  }

  // The keys every menu answers to. items: the rows as drawn. choose(item, cx)
  // and close(cx) are the menu's own. True when the key was one of them.
  press(e, items, choose, close, cx, moved = () => {}) {
    const open = items.filter((item) => !item.off);
    if (e.key === "escape") close(cx);
    else if (e.key === "down" || (e.key === "tab" && !e.modifiers?.shift)) moved(this.move(items, 1));
    else if (e.key === "up" || e.key === "tab") moved(this.move(items, -1));
    else if ((e.key === "home" || e.key === "end") && open.length) {
      this.at = keyOf(open.at(e.key === "home" ? 0 : -1));
      moved(items.indexOf(this.item(items)));
    } else if (e.key === "enter" || e.key === "space") {
      if (this.item(items)) choose(this.item(items), cx);
    } else return false;
    cx.stop_propagation();
    cx.notify();
    return true;
  }
}

// The panel. after(item): more elements under a row. onKey runs before the
// menu's own keys and says true when it took one. tall: the most rows shown at once.
export function menuPanel(t, id, keys, items, choose, close, { after = () => [], onKey = () => false, scroll = null, tall = 14 } = {}) {
  const press = (item, cx) => { keys.at = keyOf(item); choose(item, cx); cx.notify(); };
  items = items.length ? keys.hold(items) : [];
  // What it was opened on went while it was open: that is said, and Escape closes it.
  if (!items.length) items = [{ label: "No longer there", icon: "circle", off: true }];
  return v_flex().id(id).track_focus(keys.handle).role("menu").min_w(LEAST).max_w(MOST).min_h(0).p(PAD).bg(t.popover)
    .when(Boolean(scroll) && items.length > tall, (el) => el.h(tall * ROW + 2 * PAD).overflow_y_scrollbar().mode("hover").track_scroll(scroll))
    .on_key_down((e, cx) => {
      if (onKey(e, cx)) { cx.stop_propagation(); cx.notify(); return; }
      keys.press(e, items, choose, close, cx, (to) => { if (to !== null) scroll?.scroll_to_item(to); });
    })
    // One child for each item, so the list scrolls to an item by its place.
    .children(items.map((item, i) => v_flex().flex_none().when(Boolean(item.separated) && i > 0, (el) => el.child(menuLine(t)))
      .child(menuRow(t, item, keys.on(item), press)).children(after(item))));
}

// Under the button that was pressed, by its mouse event, and ending where it ends:
// a menu there covers neither the button nor what stands beside it. past: how far
// it goes on past the button's end. down: how far under it. start: it begins
// where the button does.
export const under = ({ bounds } = {}, { past = 0, down = 2, start = false } = {}) => {
  if (!bounds) return "pointer";
  const y = bounds.y + bounds.height + down;
  return start ? { x: bounds.x, y } : { x: bounds.x + bounds.width + past, y, align: "right" };
};
