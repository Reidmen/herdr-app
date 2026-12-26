// "Copy" turns to "Copied" with a tick, then back: one rule for every button
// that copies. Mods that have one carry copies of shared/copied.js.
import { pill } from "./button.js";

export const COPIED_MS = 1800;

export class Copied {
  // timer: cx.timer of the view's init.
  constructor(timer) {
    this.timer = timer;
    this.text = null;
  }

  copy(text, cx) {
    cx.write_to_clipboard(text);
    this.text = text;
    this.back?.cancel?.();
    this.back = this.timer?.after(COPIED_MS, (cx) => {
      this.text = null;
      cx.notify();
    });
    cx.notify();
  }

  pill(t, id, text, label = "Copy", options = {}) {
    const done = this.text === text;
    return pill(t, id, "copy", done ? "Copied" : label, (_e, cx) => { cx.stop_propagation?.(); this.copy(text, cx); }, { ...options, done });
  }
}
