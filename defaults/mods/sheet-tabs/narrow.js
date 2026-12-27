// A narrow window folds the sidebar, once: beside 290 of it two panes have 250
// each. It is put back when the window grows, as long as nobody touched it since.
// What the person does with it in between is theirs, and stays.
import { shared, setShared } from "herdr";
import { DEFAULT_SIDEBAR_WIDTH, expanded, foldSidebar, railWidth, resizeSidebar, showSidebar, sidebarMode } from "./sidebar.js";

// Logical px, zoom taken out. Between the two nothing changes, so a window dragged
// along the edge doesn't fold and unfold.
export const NARROW = 900, WIDE = 940;
// A window still being opened or dragged passes through sizes it won't keep.
const SETTLE = 150;
// A command that didn't change the layout by then won't.
const LANDS = 1000;

// Whose choice the sidebar is while the window is narrow, per layout; false while
// it is wide. Kept on disk like the layout's own clicks, so a restart goes on from it.
// { by: "window", did: "rail" | "hide", px, from } or { by: "person" }.
export const narrowKey = (name = shared("layout")) => JSON.stringify(["sidebar.narrow", name]);

const PERSON = { by: "person" };
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const holds = (node, mod) => Boolean(node?.content?.mod?.startsWith(mod)) || (node?.children ?? []).some((child) => holds(child, mod));
// Whether it is still as the window left it. A folded one may also be hidden and
// shown by its key: that is another choice, and the fold is undone all the same.
const untouched = (sidebar, record) => (record.did === "hide" ? Boolean(sidebar.hidden) : sidebar.size?.px === record.px);

export class NarrowWindow {
  // Commands land after this draw: nothing is judged by a layout that is behind.
  #wait(key, landed, cx) {
    const wait = this.waiting = { key, landed };
    cx.timer.after(LANDS, (cx) => {
      if (this.waiting !== wait) return;
      this.waiting = null;
      cx.notify();
    });
  }

  // The Sidebar button's setting was changed and the sidebar follows it: a fold of
  // the window's stays the window's.
  follow(did, sidebar, cx) {
    const key = narrowKey(), record = shared(key);
    if (record?.by !== "window" || record.did === did) return;
    // Hidden by hand on top of the fold: that stays.
    const next = did === "hide" && sidebar.hidden ? PERSON : { ...record, did, px: railWidth() };
    setShared(key, next);
    if (next.by === "window") this.#wait(key, (sidebar) => untouched(sidebar, next), cx);
  }

  // A duplicate made while the window had the original folded is folded with it: the
  // first look at one takes the record along, so it unfolds as the original does.
  #record(key, source, sidebar) {
    const known = shared(key) ?? null;
    if (known !== null || !source) return known;
    const theirs = shared(narrowKey(source));
    const record = theirs?.by === "window" && untouched(sidebar, theirs) ? theirs : false;
    setShared(key, record);
    return record;
  }

  // Each draw: the shown layout's sidebar, how wide the window is, and the layout this
  // one is a duplicate of.
  sync(sidebar, width, cx, source = null) {
    // Only a list that has a rail to fold to, and a width to come back to.
    if (!sidebar || typeof sidebar.size?.px !== "number" || !(width > 0) || !holds(sidebar, "sheet-side")) return;
    const key = narrowKey();
    if (this.waiting?.key === key && !this.waiting.landed(sidebar)) return;
    this.waiting = null;

    let record = this.#record(key, source, sidebar);
    if (record?.by === "window" && !untouched(sidebar, record)) setShared(key, record = PERSON);

    const narrow = width < NARROW;
    // Told already, or neither narrow nor wide.
    if (narrow ? record : !record || width < WIDE) { this.due = null; return; }
    if (this.due?.narrow !== narrow) {
      const due = this.due = { narrow, ready: false };
      cx.timer.after(SETTLE, (cx) => { due.ready = true; if (this.due === due) cx.notify(); });
    }
    if (!this.due.ready) return;
    this.due = null;

    if (narrow) {
      const px = sidebar.size.px;
      // On its rail or hidden before: that was chosen.
      if (sidebar.hidden || !expanded(px)) { setShared(key, PERSON); return; }
      const fold = { by: "window", did: sidebarMode(), px: railWidth(), from: px };
      // Before the fold: one kept without its reason would never be undone.
      setShared(key, fold);
      foldSidebar(px);
      this.#wait(key, (sidebar) => untouched(sidebar, fold), cx);
      return;
    }
    setShared(key, false);
    if (record.by !== "window") return;
    if (record.did === "hide") showSidebar();
    else resizeSidebar(expanded(record.from) ? record.from : DEFAULT_SIDEBAR_WIDTH);
    this.#wait(key, (sidebar) => !untouched(sidebar, record), cx);
  }
}
