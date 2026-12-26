// Holds each component to the design guide's values: height, padding, corner,
// text size, weight and theme name, in one table. A size changed in a component
// fails here until the table says why. Native parts have their own tables:
// src/ui.rs (pills, frames), src/pane_strip.rs (the line under a pane),
// src/pane_note.rs (the note over it).
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");
const onyx = JSON.parse(read("defaults/themes/onyx.json")).colors;
const chalk = JSON.parse(read("defaults/themes/chalk.json")).colors;

type El = { tag: string; args: unknown[]; calls: [string, any[]][] };
function el(tag: string, ...args: unknown[]): any {
  const node: El = { tag, args, calls: [] };
  const proxy: any = new Proxy(node, {
    get(target, key: string) {
      if (key in target) return (target as any)[key];
      return (...a: any[]) => {
        if (key === "when") { if (a[0]) a[1](proxy); }
        else target.calls.push([key, a]);
        return proxy;
      };
    },
  });
  return proxy;
}
const last = (n: any, name: string) => n.calls.findLast(([k]: [string]) => k === name)?.[1][0];
const kids = (n: any): any[] => n.calls.filter(([k]: [string]) => k === "child").map(([, a]: [string, any[]]) => a[0]);
const gpui = {
  div: () => el("div"), h_flex: () => el("h_flex"), v_flex: () => el("v_flex"), svg: (p: string) => el("svg", p),
  Button: { new: (id: string) => el("Button", id) },
};
function load(path: string, result: string): any {
  const text = read(path).replace(/^import [\s\S]*?;\n/gm, "").replace(/^export /gm, "");
  return new Function(...Object.keys(gpui), `${text}\nreturn ${result};`)(...Object.values(gpui));
}

// What a drawn box measures, its line included, as the guide's CSS does.
function look(t: any, box: any) {
  const line = last(box, "border_1") === undefined && !box.calls.some(([k]: [string]) => k === "border_1") ? 0 : 1;
  const named = (value: string) => (value === "#00000000" ? "none" : Object.keys(t).find((k) => t[k] === value) ?? value);
  const side = (name: string) => { const v = last(box, name) ?? last(box, "px"); return v === undefined ? undefined : v + line; };
  const icon = kids(box).find((k) => k?.tag === "svg");
  return {
    height: last(box, "h") ?? last(box, "size"), left: side("pl"), right: side("pr"), gap: last(box, "gap"), corner: last(box, "rounded"),
    icon: icon && last(icon, "size"), text: last(box, "text_size"),
    weight: box.calls.find(([k]: [string]) => /^font_(medium|semibold|bold)$/.test(k))?.[0].slice(5) ?? "regular",
    ground: named(last(box, "bg")), line: named(last(box, "border_color")), ink: named(last(box, "text_color")),
  };
}

const B = load("shared/button.js", "{ pill, circle }");
const M = load("shared/motion.js", "{ GLYPH, SHELF, TOAST, CONFIRM }");
const R = load("shared/reason.js", "{ stateMark }");
// Every theme color under its own value, so a table row can name it.
const t = Object.fromEntries(Object.keys(onyx).map((name, i) => [name, `#${(i + 1).toString(16).padStart(6, "0")}`]));
const pill = (options = {}) => look(t, B.pill(t, "id", "eye", "Review", () => {}, options));
const circle = (options = {}) => look(t, B.circle(t, "id", "ellipsis", "More", () => {}, options));

const PILL = { height: 32, left: 12, right: 15, gap: 8, corner: 16, icon: 16, text: 13, weight: "semibold", line: "none" };
const SMALL = { height: 28, left: 9, right: 12, gap: 6, corner: 14, icon: 16, text: 12.5, weight: "semibold", line: "none" };
const CIRCLE = { height: 32, corner: 16, icon: 20, ground: "none", line: "none", ink: "muted" };

// component, what it draws, what the guide has. The guide's rule for each is `.desktop .abtn`
// (artifact.html 382 to 405), `.hbtn` (407 to 417) and the state table's `.tr-s`.
const TABLE: [string, () => Record<string, unknown>, Record<string, unknown>][] = [
  ["pill, neutral", () => pill(), { ...PILL, ground: "control", ink: "foreground" }],
  ["pill, main", () => pill({ kind: "main" }), { ...PILL, ground: "solid", ink: "solid_foreground" }],
  ["pill, danger", () => pill({ kind: "danger" }), { ...PILL, ground: "error_surface", ink: "error" }],
  ["pill, off", () => pill({ off: true }), { ...PILL, ground: "none", line: "border", ink: "disabled" }],
  ["pill, done", () => pill({ done: true }), { ...PILL, right: 32, ground: "control", ink: "foreground" }],
  ["pill, small", () => pill({ small: true }), { ...SMALL, ground: "control", ink: "foreground" }],
  ["pill, small and done", () => pill({ small: true, done: true }), { ...SMALL, right: 32, ground: "control", ink: "foreground" }],
  ["circle", () => circle(), CIRCLE],
  ["circle, in a pane header", () => circle({ size: 28, glyph: 16 }), { ...CIRCLE, height: 28, corner: 14, icon: 16 }],
  ["circle, on", () => circle({ on: true }), { ...CIRCLE, ground: "raised", ink: "foreground" }],
  ["state", () => look(t, R.stateMark(t, "permission")), { gap: 5, icon: 16, text: 13, weight: "semibold", ink: "blocked" }],
  ["state, working", () => look(t, R.stateMark(t, "working")), { gap: 5, icon: 16, text: 13, weight: "semibold", ink: "working" }],
  ["the tick of a done pill", () => { const tick = kids(B.pill(t, "id", "copy", "Copied", () => {}, { done: true }))[2]; return { size: last(tick, "size"), right: last(tick, "right") + 1, ink: Object.keys(t).find((k) => t[k] === last(tick, "text_color")) }; },
    { size: 11, right: 13, ink: "done" }],
  ["motion", () => ({ glyph: M.GLYPH.duration, shelf: M.SHELF.duration, toast: M.TOAST.duration, confirm: M.CONFIRM.duration }), { glyph: 180, shelf: 180, toast: 220, confirm: 240 }],
];

test.each(TABLE)("%s is drawn as the guide has it", (_name, draw, guide) => {
  const drawn = draw();
  expect(Object.fromEntries(Object.keys(guide).map((key) => [key, drawn[key]]))).toEqual(guide);
});

// theme name, the guide's variable, dark and light (artifact.html 314 to 344 and 777).
const COLORS: [string, string, string, string][] = [
  ["background", "--page", "#0a0a0a", "#fcfcfc"],
  ["popover", "--card", "#111111", "#ffffff"],
  ["raised", "--card-2", "#1a1b1b", "#f0f0f2"],
  ["border", "--line", "#262727", "#d9d9de"],
  ["hairline", "--line-soft", "#191919", "#e4e4e7"],
  ["muted", "--fg-2", "#a3a3a3", "#5b5b64"],
  ["dim", "--fg-3", "#9da1aa", "#62636c"],
  ["solid", "--dk-go", "#346bf1", "#1b4ed8"],
  ["control", "--dk-fill", "#292a2a", "#eeeef1"],
  ["control_hover", "--dk-fill-2", "#313232", "#e6e6ea"],
  ["disabled", "--dk-dim", "#8a8a8a", "#6f6f79"],
  ["ring", "--dk-ring", "#7ea2f8", "#1b4ed8"],
  ["float", "--float", "#262626", "#ffffff"],
  ["float_border", "--float-line", "#454545", "#d4d4d8"],
  ["error", "--err", "#ff6467", "#c10007"],
  ["error_surface", "--err-bg", "#301214", "#fcebec"],
  ["blocked", "--need", "#ffb900", "#b34900"],
];

test.each(COLORS)("%s is the guide's %s in both themes", (name, _variable, dark, light) => {
  const ground = (file: string) => JSON.parse(read(`defaults/themes/${file}.json`)).background;
  expect(name === "background" ? [ground("onyx"), ground("chalk")] : [onyx[name], chalk[name]]).toEqual([dark, light]);
});
