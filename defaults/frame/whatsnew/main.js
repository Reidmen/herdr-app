// One window for this launch's unpresented spotlights. The app supplies the
// release range; only entries shown in full here count as presented.
import { View } from "gpui-kit";
import { v_flex } from "gpui-base";
import { theme, props, closeOverlay, presentUpdateNotes, run, updates, checking, nextCommand } from "herdr";
import { pill } from "./button.js";
import { versionHeader, releaseItems } from "./release-notes.js";
import { windowActions, windowBody, windowTitle } from "./window-frame.js";

export default class WhatsNew extends View {
  init(_props, cx) {
    this.notes = props()?.notes ?? [];
    presentUpdateNotes(this.notes.filter(n => n.spotlight).map(n => n.version));
    this.handle = cx.focus_handle();
    this.handle.focus();
    cx.timer.after(600, () => this.handle.focus());
    // Asked for again while it is open: Herdr brings it to the front, and it takes the keyboard.
    if (!checking()) cx.spawn(async () => { for (;;) if (await nextCommand() === "focus") this.handle.focus(); });
  }

  done() {
    closeOverlay(props().overlay);
  }

  releaseNotes(t) {
    const body = v_flex().w_full().gap(28);
    for (const [i, note] of this.notes.entries()) {
      const current = updates().notes?.find(n => n.version === note.version) ?? note;
      const entry = v_flex().w_full().gap(12);
      if (i > 0) entry.pt(28).border_t(1).border_color(t.border);
      entry
        .child(versionHeader(t, note))
        .child(releaseItems(t, current, { width: this.notesWidth, onSizeChange: (size, cx) => { this.notesWidth = size.width; cx.notify(); } }));
      body.child(entry);
    }
    return body;
  }

  render() {
    const t = theme();
    return v_flex()
      .id("whatsnew").track_focus(this.handle).size_full().bg(t.popover)
      .on_key_down((e, cx) => {
        // On a button of its own Enter is that button's.
        if (e.key === "escape" || (e.key === "enter" && this.handle.is_focused())) {
          this.done();
          cx.stop_propagation();
        }
      })
      .child(windowTitle(t, "wn-close", "What's new", () => this.done()))
      .child(windowBody("wn-body", this.releaseNotes(t)))
      .child(windowActions(t, [
        pill(t, "wn-feedback", "messages-square", "Send feedback", () => { this.done(); run("app.feedback"); }),
        pill(t, "wn-done", "check", "Got it", () => this.done(), { kind: "main" }),
      ]));
  }
}
