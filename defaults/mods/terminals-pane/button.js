// The pill an app action is drawn as: an icon, then a verb, 32 high (28 inside
// a row). Every mod that needs one carries this same file (scripts/buttons.test.ts
// keeps the copies identical), so change them together.
import { svg } from "gpui-kit";
import { h_flex, Button } from "gpui-base";

// icon: a name in mods/workspace-chrome/, or a drawing's whole path.
// kind: "main" (the one blue action), "neutral" or "danger".
// off: shown but not pressable. selected: a choice that is on.
// passive: never takes the keyboard, for a toast over a terminal.
export function pill(t, id, icon, label, action, { kind = "neutral", small = false, off = false, selected = false, passive = false } = {}) {
  const danger = t.error ?? t.blocked;
  const [fill, ink] = kind === "main" ? [t.solid, t.solid_foreground]
    : kind === "danger" ? [`${danger.slice(0, 7)}29`, danger]
      : [t.raised, t.foreground];
  const height = small ? 28 : 32;
  return (passive ? h_flex().id(id) : Button.new(id).flex().disabled(off))
    .flex_shrink(0).h(height).pl(small ? 10 : 14).pr(small ? 12 : 18).gap(small ? 6 : 8)
    .items_center().justify_center().rounded(height / 2).whitespace_nowrap()
    .border_2().border_color(selected ? t.accent : "#00000000")
    .bg(fill).text_color(ink).text_size(small ? 12 : 13).font_semibold()
    .accessibility_label(label)
    .when(off, (el) => el.opacity(0.45))
    .when(!off, (el) => el.cursor_pointer()
      .hover((s) => s.opacity(0.88))
      .active((s) => s.opacity(0.7))
      .focus((s) => s.border_color(t.ring))
      .on_click(action))
    .child(svg(icon.includes("/") ? icon : `mods/workspace-chrome/${icon}.svg`).size(16).flex_shrink(0).text_color(ink))
    .child(label);
}
