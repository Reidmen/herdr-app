import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { alpha, pill } from "./button.js";

export const MONO = "JetBrains Mono";

function rgb(hex) {
  const value = hex.slice(1, 7);
  return [0, 2, 4].map(offset => parseInt(value.slice(offset, offset + 2), 16));
}

function mix(from, to, amount) {
  const end = rgb(to);
  return "#" + rgb(from).map((value, i) =>
    Math.round(value + (end[i] - value) * amount).toString(16).padStart(2, "0")
  ).join("");
}

function luminance(color) {
  const [r, g, b] = rgb(color).map(value => {
    const channel = value / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a, b) {
  const light = Math.max(a, b);
  const dark = Math.min(a, b);
  return (light + 0.05) / (dark + 0.05);
}

// Keep the surface and text colors in sync with machine-add, which loads separately.
export function palette(t) {
  // Some layouts use a terminal background that cannot carry chrome text.
  const foregroundLuminance = luminance(t.foreground);
  const base = [t.background, t.popover, t.surface].find(color =>
    color && contrast(foregroundLuminance, luminance(color)) >= 4.5
  ) ?? t.background;
  const dark = luminance(base) < 0.179;
  const tintInk = contrast(foregroundLuminance, luminance(base)) >= 4.5
    ? t.foreground : dark ? "#ffffff" : "#000000";
  const tint = amount => mix(base, tintInk, amount);
  const canvas = dark ? base : tint(0.033);
  const card = dark ? tint(0.055) : base;
  const canvasLuminance = luminance(canvas);
  const cardLuminance = luminance(card);
  const ink = cardLuminance < 0.179 ? "#ffffff" : "#000000";
  const readable = color => {
    if (!color) return ink;
    for (let step = 0; step < 10; step++) {
      const candidate = step === 0 ? color : mix(color, ink, step / 10);
      const light = luminance(candidate);
      if (contrast(light, canvasLuminance) >= 4.5 && contrast(light, cardLuminance) >= 4.5) return candidate;
    }
    return ink;
  };
  const foreground = readable(t.foreground);
  const muted = readable(t.muted);
  const dim = readable(tint(dark ? 0.55 : 0.61));
  // Red for danger; amber stays for what waits on the person.
  const red = t.error ?? t.blocked;
  const danger = readable(red);
  const plate = tint(dark ? 0.11 : 0.055);
  const plateHover = tint(dark ? 0.17 : 0.095);
  const rail = dark ? mix(base, "#000000", 0.18) : mix(tint(0.045), "#b8ad9b", 0.04);
  return {
    rail, canvas, card, plate, plateHover, foreground, muted, dim, danger,
    border: tint(dark ? 0.13 : 0.15),
    subtleBorder: tint(dark ? 0.08 : 0.10),
    navActive: dark ? tint(0.11) : card,
    rowHover: tint(dark ? 0.085 : 0.035),
    navHover: tint(dark ? 0.065 : 0.08),
    switchOff: tint(dark ? 0.2 : 0.32),
    switchOffHover: tint(dark ? 0.25 : 0.37),
    dangerFill: mix(red, "#000000", 0.38),
    dangerWash: alpha(red, 0.086),
  };
}

export const ui = {
  notice(t, message) {
    return div().text_size(12.5).text_color(t.danger).child(message);
  },

  confirmStrip(t, id, message, cancel, confirm) {
    return h_flex().id(id).w_full().gap(12).justify_between().items_center().flex_wrap()
      .child(message ? div().flex_grow(1).flex_basis(185).min_w(0)
        .text_size(12).line_height("17px").text_color(t.muted).child(message) : div().flex_grow(1))
      .child(h_flex().flex_none().gap(8).items_center()
        .child(this.button(t, id + "-cancel", "Cancel", cancel, "secondary", "x"))
        .child(this.button(t, id + "-confirm", "Confirm", confirm, "confirm")));
  },

  heading(t, title, hint) {
    return h_flex().items_center().justify_between().gap(8).flex_wrap().px(2).pb(6)
      .child(div().text_size(12).line_height("16px").font_medium().text_color(t.dim).child(title))
      .when(hint !== undefined, el => el.child(div().text_size(11.5).text_color(t.dim).child(String(hint))));
  },

  caption(t, text) {
    return div().px(2).pt(8).text_size(12).line_height("17px").text_color(t.muted).child(text);
  },

  rows(t, rows) {
    return v_flex().w_full().children(rows.map((row, i) => i ? row.border_t(1).border_color(t.subtleBorder) : row));
  },

  card(t, rows) {
    return this.rows(t, rows).rounded(8).border_1().border_color(t.subtleBorder).bg(t.card);
  },

  group(t, title, rows, caption, hint) {
    return v_flex().w_full()
      .child(this.heading(t, title, hint))
      .child(this.card(t, rows))
      .when(Boolean(caption), el => el.child(this.caption(t, caption)));
  },

  pill(t, label, tone = "muted") {
    const color = tone === "accent" ? t.accent : tone === "warn" ? t.blocked : t.muted;
    const bg = tone === "warn" ? alpha(t.blocked, 0.1) : tone === "accent" ? alpha(t.accent, 0.1) : t.plate;
    return div().flex_none().px(6).py(1).rounded(4).bg(bg)
      .text_size(10.5).font_medium().text_color(color).child(label);
  },

  iconBox(t, name) {
    return div().size(20).flex_none().flex().items_center().justify_center()
      .child(svg(`mods/workspace-chrome/${name}.svg`).size(16).text_color(t.dim));
  },

  row(t, title, about, control, errorKey) {
    const error = this.settingsErrors?.[errorKey];
    return h_flex().w_full().min_h(44).px(14).py(9).gap(12).items_center().flex_wrap()
      .child(v_flex().flex_grow(1).flex_basis(130).min_w(0).gap(2)
        .child(div().text_size(13).font_medium().text_color(t.foreground).child(title))
        .when(Boolean(about), el => el.child(div().text_size(11.5).line_height("16px").text_color(t.muted).child(about)))
        .when(Boolean(error), el => el.child(this.notice(t, error))))
      .when(Boolean(control), el => el.child(div().flex_none().max_w_full().child(control)));
  },

  // The app's one pill (button.js). "confirm" and "danger" are the red tint.
  button(t, id, label, onClick, kind = "secondary", icon = "check", small = true) {
    const look = kind === "primary" ? "main" : kind === "danger" || kind === "confirm" ? "danger" : "neutral";
    return pill(t, id, icon, label, onClick, { kind: look, small, off: !onClick });
  },

  primaryButton(t, id, label, onClick, icon) {
    return this.button(t, id, label, onClick, "primary", icon, false);
  },

  // A list row: an icon, the name, a grey second line only if there is one,
  // then what it says now and a chevron when there is somewhere to go.
  line(t, id, { icon, title, about, value, mark, onClick }) {
    return h_flex().id(id).w_full().min_h(about ? 44 : 34).px(8).gap(11).items_center().rounded(8)
      .when(Boolean(onClick), el => el.role("button").cursor_pointer().hover(s => s.bg(t.rowHover)).on_click(onClick))
      .child(svg(icon).size(16).flex_none().text_color(t.muted))
      .child(v_flex().flex_1().min_w(0)
        .child(div().truncate().text_size(14).font_medium().text_color(t.foreground).child(title))
        .when(Boolean(about), el => el.child(div().truncate().text_size(12).text_color(t.dim).child(about))))
      .when(Boolean(value), el => el.child(div().flex_none().max_w(280).truncate().text_size(12).text_color(t.dim).child(value)))
      .when(Boolean(mark), el => el.child(mark))
      .child(svg("mods/workspace-chrome/chevron-right.svg").size(16).flex_none()
        .text_color(onClick ? t.dim : "#00000000"));
  },

  stepper(t, id, value, onMinus, onPlus) {
    const end = (key, name, action) =>
      div().id(`${id}-${key}`).accessibility_label(name).tooltip(name).w(28).h(28).flex().items_center().justify_center()
        .cursor_pointer().text_size(15).text_color(t.dim)
        .hover(s => s.bg(t.plateHover).text_color(t.foreground))
        .on_click(action).child(svg(`mods/workspace-chrome/${key}.svg`).size(16));
    return h_flex().items_center().rounded(7).border_1().border_color(t.border).bg(t.plate).overflow_hidden()
      .child(end("minus", "Decrease", onMinus))
      .child(div().w(54).text_size(12).font_family(MONO).text_color(t.foreground)
        .border_x(1).border_color(t.subtleBorder).flex().justify_center().child(value))
      .child(end("plus", "Increase", onPlus));
  },

  toggle(t, id, on, onClick) {
    return div().id(id).w(36).h(20).rounded_full().p(2).flex()
      .bg(on ? t.accent : t.switchOff)
      .when(on, el => el.justify_end())
      .when(Boolean(onClick), el => el.cursor_pointer().on_click(onClick)
        .when(!on, track => track.hover(s => s.bg(t.switchOffHover))))
      .when(!onClick, el => el.opacity(0.55))
      .child(div().size(16).rounded_full().bg(on ? t.accent_foreground : "#ffffff"));
  },

  segmented(t, id, options, current, select) {
    return h_flex().p(2).gap(2).rounded(8).border_1().border_color(t.subtleBorder).bg(t.rail)
      .children(options.map(([value, label]) => {
        const selected = current === value;
        return div().id(`${id}-${label}`).px(10).h(24).flex().items_center().rounded(6)
          .text_size(12.5).font_medium().text_color(selected ? t.foreground : t.muted).cursor_pointer()
          .when(selected, el => el.bg(t.plate).border_1().border_color(t.border))
          .hover(s => s.bg(t.plateHover).text_color(t.foreground))
          .on_click((_e, cx) => select(value, cx)).child(label);
      }));
  },
};
