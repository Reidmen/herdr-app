// Send feedback: a window over the live app, so that what went wrong stays in view.
import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex, Button, InputState, TextareaState, Textarea } from "gpui-base";
import { theme, props, settings, closeOverlay, feedbackPreview, feedbackPasteImage, feedbackPickImages, feedbackAttachImages, feedbackClearImages, sendFeedback } from "herdr";
import { pill } from "./button.js";
import { field } from "./controls.js";
import { windowActions, windowTitle } from "./window-frame.js";

const MAX_SHOTS = 3;

export default class Feedback extends View {
  init(_props, cx) {
    this.message = TextareaState.new({ value: props()?.message ?? "", placeholder: "What happened? What did you expect?", rows: 4 });
    this.email = InputState.new({ placeholder: "you@example.com" });
    this.message.on("change", (_e, cx) => { this.error = null; cx.notify(); });
    this.email.on("change", (_e, cx) => { this.error = null; cx.notify(); });
    // A paste with no text: a screenshot, if the clipboard holds one.
    this.message.on("paste_other", (_e, cx) => {
      if (this.shots.length >= MAX_SHOTS) this.error = "Up to 3 screenshots.";
      else this.add([feedbackPasteImage()].filter(Boolean));
      cx.notify();
    });
    feedbackClearImages();
    this.shots = [];
    this.sending = false;
    this.sent = false;
    this.error = null;
    this.handle = cx.focus_handle();
    this.message.focus();
  }

  close() { closeOverlay(props()?.overlay); }

  /** Takes `{ path }`s up to the limit; the first `{ error }` is shown. */
  add(results) {
    this.error = null;
    for (const r of results) {
      if (r.error) this.error = r.error;
      else if (this.shots.length >= MAX_SHOTS) this.error = "Up to 3 screenshots.";
      else this.shots.push(r.path);
    }
  }

  pick(cx) {
    cx.spawn(async (cx) => {
      try { this.add(await feedbackPickImages()); }
      catch (e) { this.error = String(e.message ?? e); }
      cx.notify();
    });
  }

  shots_row(t) {
    const thumb = (path, i) => div().id(`shot-${i}`).relative().h(72).rounded(9).overflow_hidden().border_1().border_color(t.border)
      .child(image(path).h(72))
      .child(Button.new(`shot-x-${i}`).absolute().top(4).right(4).size(24).rounded(12).bg(t.popover).text_color(t.foreground)
        .flex().items_center().justify_center().cursor_pointer().focus_ring(t.ring)
        .accessibility_label("Remove screenshot").tooltip("Remove screenshot")
        .on_click((_e, cx) => { this.shots.splice(i, 1); this.error = null; cx.notify(); }).child(svg("mods/workspace-chrome/x.svg").size(16)));
    return h_flex().w_full().gap(8).items_center()
      .children(this.shots.map(thumb))
      .when(this.shots.length < MAX_SHOTS, (el) => el.child(this.button(t, "feedback-add", "plus", "Add screenshot", (_e, cx) => this.pick(cx))));
  }

  button(t, id, icon, label, action, primary = false, disabled = false) {
    return pill(t, id, icon, label, action, { kind: primary ? "main" : "neutral", off: disabled });
  }

  send(body, cx) {
    if (this.sending || this.sent) return;
    this.sending = true;
    this.error = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try { this.error = await sendFeedback(body, this.shots); this.sent = !this.error; }
      catch (e) { this.error = String(e.message ?? e); }
      this.sending = false;
      cx.notify();
    });
  }

  render(cx) {
    const t = theme();
    const preview = feedbackPreview(this.message.value(), this.email.value(), this.shots.length);
    const body = preview.body;
    const disabled = !preview.available || this.sending || !this.message.value().trim();
    // What a field is for, and in grey what to know about it.
    const part = (title, about, content) => v_flex().w_full().flex_none().gap(8)
      .child(v_flex().w_full()
        .child(div().text_size(14).line_height("20px").font_medium().text_color(t.foreground).child(title))
        .child(div().text_size(12.5).line_height("17px").text_color(t.dim).child(about)))
      .child(content);
    const note = (text, color) => div().text_size(13).line_height("19px").text_color(color).child(text);
    return v_flex().id("feedback").track_focus(this.handle).w_full().min_h(0).h(650).bg(t.popover)
      .on_drop((e, cx) => {
        if (this.sending || this.sent) return;
        if (this.shots.length >= MAX_SHOTS) this.error = "Up to 3 screenshots.";
        else this.add(feedbackAttachImages(e.paths.slice(0, MAX_SHOTS - this.shots.length)));
        cx.notify();
      })
      .on_key_down((e, cx) => { if (e.key === "escape") { this.close(); cx.stop_propagation(); } })
      .child(windowTitle(t, "feedback-close", "Send feedback", () => this.close()))
      .child(v_flex().id("feedback-body").on_mouse_down("left", (_e, cx) => cx.stop_propagation()).flex_1().flex_shrink(1).min_h(0).overflow_y_scrollbar().px(22).pt(4).pb(20).gap(20)
        .when(!preview.available, (el) => el.child(note("This build was made from source and doesn't send feedback. Use a release build.", t.blocked)))
        .when(props()?.from === "agent", (el) => el.child(note("Drafted by an agent: read it before sending.", t.blocked)))
        .when(this.sent, (el) => el.child(div().text_size(14).line_height("20px").text_color(t.foreground).child("Sent. Thanks for helping us improve Herdr.")))
        .when(!this.sent, (el) => el
          .child(part("Your message", "Up to 4000 characters. Paste or drop screenshots, up to 3.", v_flex().w_full().gap(8)
            .child(Textarea.new(this.message).w_full().h(130).px(12).py(10).rounded(9).border_2().border_color("#00000000").focus((s) => s.border_color(t.ring))
              .bg(t.raised).text_size(14).text_color(t.foreground))
            .child(this.shots_row(t))))
          .child(part("Email", "Only if you want a reply.", field(t, this.email)))
          .child(part("What we send", "Exactly this, and the screenshots above. No logs or install ID.", v_flex().w_full().px(12).py(10).rounded(9).bg(t.raised)
            .children(JSON.stringify(body, null, 2).split("\n").map((line) => div().text_size(12).line_height("17px").font_family(settings()?.font_family ?? "JetBrains Mono").text_color(t.muted).child(line)))))))
      .when(Boolean(this.error), (el) => el.child(div().flex_none().px(22).pb(12).child(note(this.error, t.error ?? t.blocked))))
      .child(windowActions(t, [
        this.button(t, "feedback-cancel", this.sent ? "check" : "x", this.sent ? "Done" : "Cancel", () => this.close()),
        ...(this.sent ? [] : [this.button(t, "feedback-send", "arrow-right", this.sending ? "Sending\u2026" : "Send", (_e, cx) => this.send(body, cx), true, disabled)]),
      ]));
  }
}
