import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";

export const keyboardPage = {
  keyboard(t) {
    const choices = [
      ["auto", "Automatic (Alt on US keyboards)"],
      ["on", "Alt"],
      ["off", "Types characters"],
      ["left", "Left Option is Alt"],
      ["right", "Right Option is Alt"],
    ];
    const rows = choices.map(([value, label]) => {
      const on = (this.person.option_as_alt ?? "auto") === value;
      const choose = (_e, cx) => this.change((p) => { p.option_as_alt = value; }, cx, "option");
      return h_flex().id(`st-option-${value}`).h(34).px(20).gap(10).items_center().rounded(10)
        .role("radio_button").accessibility_label(label).aria_selected(on).tab_index(0).focus_ring(t.ring, -3)
        .cursor_pointer().hover((s) => s.bg(t.raised)).on_click(choose)
        .child(div().w(18).flex_none().flex().justify_center().child(svg(`mods/workspace-chrome/${on ? "circle-check-filled" : "circle"}.svg`).size(16).text_color(on ? t.foreground : t.dim)))
        .child(div().text_size(13.5).text_color(t.foreground).child(label));
    });
    if (this.settingsErrors?.option) rows.push(div().px(20).py(8).child(this.notice(t, this.settingsErrors.option)));
    return this.group(t, "Option key", rows, "Use Option for terminal shortcuts or to type accents and special characters.");
  },
};
