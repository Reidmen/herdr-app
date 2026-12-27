// One place in a list for the keyboard. A list is one stop for Tab and
// `pane.go`; the arrows move between its rows, and the row that has the
// keyboard shows it with the ring every control has. Rows are named, never
// counted: they move while the list is read.
import { run } from "herdr";

// A press on what the keyboard can reach moves the keyboard there. Not here: a
// click opens a shelf or shows a helper, and what is typed next is still for the
// terminal that had it.
const leaves = el => ["left", "right", "middle"].reduce((el, button) => el.on_mouse_down(button, (_e, cx) => cx.stop_propagation()), el);
// Back to the pane the person was in, wherever the list lies beside it.
export const back = () => run("pane.focus", {});

export class ListKeys {
  constructor(cx) {
    this.handle = cx.focus_handle?.() ?? null;
    this.timer = cx.timer;
    this.at = null; // the row that has the keyboard, or gets it next
    this.items = [];
  }

  focused() {
    return Boolean(this.handle?.is_focused?.());
  }

  // Before the rows are drawn, and after.
  begin() {
    this.before = this.items.findIndex(item => item.id === this.at);
    this.items = [];
  }

  end(first = null) {
    this.first = first;
    // Asked twice: a frame given up for being slow takes its request with it.
    if (this.follow > 0) { this.follow -= 1; this.item()?.show?.(); }
    if (this.items.some(item => item.id === this.at)) return;
    // The row went (its agent ended, its shelf closed): the next one stands there.
    const next = this.before >= 0 ? this.items[Math.min(this.before, this.items.length - 1)] : null;
    this.at = (next ?? this.items.find(item => item.id === first) ?? this.items[0])?.id ?? null;
    if (this.at !== null && this.focused()) this.timer?.after?.(1, cx => cx.notify());
  }

  // The list around the rows. It holds the keyboard too, so a row that is
  // scrolled out of sight for a frame doesn't lose it.
  list(el) {
    return leaves(this.handle ? el.track_focus(this.handle) : el).on_key_down((e, cx) => this.press(e, cx));
  }

  // A row as drawn. item: { id, press, menu(at), open (a fold: true, false), show() }.
  // Enter and Space press it as a click does.
  reach(t, el, item, corner = 10) {
    this.items.push(item);
    if (item.id !== this.at || !this.handle) return el;
    // Its own handlers for a press come after this one and are asked first.
    // The ring of a list's row lies inside it, on a corner of 12.
    return leaves(el.track_focus(this.handle)).tab_index(0).focus_ring(t.ring, -3).when(this.focused(), row => row.rounded(corner >= 10 ? 12 : corner));
  }

  // The keyboard comes in at the row on screen, where there is one, and back
  // from a row's menu at that row.
  focus(id = this.first) {
    if (!this.away && this.items.some(item => item.id === id)) this.at = id;
    this.away = false;
    this.follow = 2;
    this.handle?.focus();
  }

  item() {
    return this.items.find(item => item.id === this.at) ?? null;
  }

  press(e, cx) {
    const m = e.modifiers ?? {};
    if (m.control || m.alt || m.platform) return;
    const from = this.items.findIndex(item => item.id === this.at), item = this.items[from];
    const to = { down: from + 1, up: from - 1, home: 0, end: this.items.length - 1 }[e.key];
    if (to !== undefined) {
      const next = this.items[Math.max(0, Math.min(this.items.length - 1, to))];
      if (next) { this.at = next.id; this.follow = 2; }
    } else if (e.key === "right" && item?.open === false) item.press(cx);
    else if (e.key === "left" && item?.open === true) item.press(cx);
    else if (e.key === "escape") back();
    else if (e.key === "right") run("pane.go", { direction: "right" });
    else if ((e.key === "menu" || (e.key === "f10" && m.shift)) && item?.menu) { this.away = true; item.menu(item.at?.()); }
    else return;
    cx.stop_propagation();
    cx.notify();
  }
}
