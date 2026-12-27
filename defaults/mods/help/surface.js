// The colors of a page. A theme's own names, wherever they can be read on its
// ground; where they can't (a layout's theme may keep a terminal's background
// that carries no words), a readable mix of its ground and its ink. The pages
// of the app carry copies of shared/surface.js.
import { alpha } from "./button.js";

function rgb(hex) {
  const value = hex.slice(1, 7);
  return [0, 2, 4].map((offset) => parseInt(value.slice(offset, offset + 2), 16));
}

function mix(from, to, amount) {
  const end = rgb(to);
  return "#" + rgb(from).map((value, i) => Math.round(value + (end[i] - value) * amount).toString(16).padStart(2, "0")).join("");
}

function luminance(color) {
  const [r, g, b] = rgb(color).map((value) => {
    const channel = value / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

const between = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
export const contrast = (a, b) => between(luminance(a), luminance(b));

export function surfaces(t) {
  if (!t.background || !t.foreground) return {}; // no theme: `herdr-app check`
  const canvas = [t.background, t.popover, t.surface].find((color) => color && contrast(t.foreground, color) >= 4.5) ?? t.background;
  const dark = luminance(canvas) < 0.179;
  const ink = dark ? "#ffffff" : "#000000";
  const own = canvas === t.background;
  // A theme's ground is its own only with the parts that were made for it.
  const part = (color, amount) => (own && color ? color : mix(canvas, contrast(t.foreground, canvas) >= 4.5 ? t.foreground : ink, amount));
  const raised = part(t.raised, 0.06);
  const popover = own ? t.popover ?? raised : canvas;
  const readable = (color) => {
    const grounds = [canvas, raised, popover];
    for (let step = 0; color && step < 10; step++) {
      const candidate = step === 0 ? color.slice(0, 7) : mix(color, ink, step / 10);
      if (grounds.every((ground) => contrast(candidate, ground) >= 4.5)) return candidate;
    }
    return ink;
  };
  const red = t.error ?? t.blocked;
  return {
    background: canvas, popover, raised,
    foreground: readable(t.foreground), muted: readable(t.muted), dim: readable(t.dim ?? t.muted), danger: readable(red),
    border: part(t.border, 0.14), hairline: part(t.hairline ?? t.border, 0.09),
    control: part(t.control ?? t.raised, 0.12), control_hover: part(t.control_hover ?? t.raised, 0.17),
    float_border: part(t.float_border ?? t.border, 0.24),
    dangerWash: alpha(red, 0.086),
  };
}
