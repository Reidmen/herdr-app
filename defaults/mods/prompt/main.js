// A text prompt. Enter saves, Esc cancels.
import { View, div } from "gpui-kit";
import { v_flex, h_flex, InputState } from "gpui-base";
import { run, props, closeOverlay, theme } from "herdr";
import { pill } from "./button.js";
import { field } from "./controls.js";

export default class Prompt extends View {
  init(_props, cx) {
    this.text = props()?.value ?? "";
    this.input = InputState.new({ value: this.text, placeholder: "Name" });
    if (this.text) this.input.set_selected_range({ start: 0, end: this.text.length });
    this.input.on("change", (_e, cx) => { this.text = this.input.value(); cx.notify(); });
    this.input.on("submit", () => this.submit());
    this.typing = true;
    this.input.on("focus", (_e, cx) => { this.typing = true; cx.notify(); });
    this.input.on("blur", (_e, cx) => { this.typing = false; cx.notify(); });
    this.input.focus();
    this.handle = cx.focus_handle();
  }

  submit() {
    const p = props();
    closeOverlay(p.overlay);
    run(p.command.name, { ...(p.command.args ?? {}), name: this.text });
  }

  key(e, cx) {
    if (e.key === "escape") { closeOverlay(props().overlay); cx.stop_propagation(); }
  }

  render() {
    const t = theme();
    const p = props() ?? {};
    return v_flex().id("prompt").track_focus(this.handle).on_key_down((e, cx) => this.key(e, cx))
      .w_full().min_h(0).p(22).text_color(t.foreground)
      .child(div().flex_none().text_size(18).line_height("24.3px").font_bold().child((p.title ?? "").replace(/^./, (c) => c.toUpperCase())))
      .when(Boolean(p.hint), (el) => el.child(div().flex_none().pt(8).text_size(14).line_height("20.3px").text_color(t.muted).child(p.hint.replace(/^./, (c) => c.toUpperCase()))))
      .child(div().flex_none().pt(10).child(field(t, this.input)))
      .child(h_flex().flex_none().pt(18).gap(6)
        .child(pill(t, "pm-cancel", "x", "Cancel", () => closeOverlay(p.overlay)).flex_1().min_w(0))
        .child(pill(t, "pm-save", "check", "Save", () => this.submit(), { kind: "main" }).flex_1().min_w(0)));
  }
}
