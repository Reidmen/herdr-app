// What appears or changes moves to its place: opacity, left and top only, eased
// out, run natively by GPUI (which shows it in place under reduced motion).
// The sidebar, the pane headers, the toast and the close question carry
// identical copies (scripts/motion.test.ts).

export const GLYPH = { duration: 180, easing: "ease-out" };
export const SHELF = { duration: 180, easing: "ease-out" };
export const TOAST = { duration: 220, easing: "ease-out" };
export const CONFIRM = { duration: 240, easing: "ease-out" };

// GPUI animates a change it has seen: what is new is drawn at its start, and
// shown in its place on the next frame. timer: cx.timer of the view's init.
export class Entrances {
  constructor(timer) {
    this.timer = timer;
    this.seen = new Map();
  }

  // What `name` shows now. n counts its changes (0: the first, which is not
  // news), and here turns true a frame after a change.
  of(name, key) {
    let entry = this.seen.get(name);
    if (!entry) this.seen.set(name, entry = { key, n: 0, here: true });
    else if (entry.key !== key) {
      entry.key = key;
      entry.n += 1;
      this.enter(entry);
    }
    return entry;
  }

  // Something shown for the first time that should still arrive: a toast, a dialog.
  arrive() {
    const entry = { here: true };
    this.enter(entry);
    return entry;
  }

  enter(entry) {
    if (!this.timer?.after) return;
    entry.here = false;
    this.timer.after(16, cx => {
      entry.here = true;
      cx.notify();
    });
  }
}
