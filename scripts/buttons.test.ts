// One button: every app action in these mods is the same pill, an icon then a word.
import { test, expect } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";

const root = join(import.meta.dir, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");
// Every mod that carries button.js (scripts/copies.test.ts keeps the copies identical).
const MODS = [...new Bun.Glob("*/button.js").scanSync(join(root, "defaults/mods"))].map((path) => path.split("/")[0]).sort();
// The app's own screens carry the same pill (scripts/settings.test.ts checks their actions).
const FRAME = ["settings", "welcome", "feedback", "whatsnew"];
const copy = (mod: string) => `defaults/mods/${mod}/button.js`;
const sources = (mod: string) => [...new Bun.Glob("*.js").scanSync(join(root, "defaults/mods", mod))]
  .filter((f) => f !== "button.js").map((f) => `defaults/mods/${mod}/${f}`);

test("every copy of button.js is the same file", () => {
  const first = read(copy(MODS[0]));
  expect(MODS).toEqual(expect.arrayContaining(["changes", "confirm", "machine-add", "machine-notice", "peek", "picker", "prompt", "sheet-pane", "toast"]));
  for (const mod of MODS) expect(read(copy(mod)), mod).toBe(first);
  for (const screen of FRAME) expect(read(`defaults/frame/${screen}/button.js`), screen).toBe(first);
});

function pillCalls(path: string) {
  const file = ts.createSourceFile(path, read(path), ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const calls: ts.CallExpression[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isCallExpression(n) && n.expression.getText() === "pill") calls.push(n);
    n.forEachChild(visit);
  };
  visit(file);
  return calls;
}
const literals = (n: ts.Expression): string[] => ts.isStringLiteralLike(n) ? [n.text]
  : ts.isConditionalExpression(n) ? [...literals(n.whenTrue), ...literals(n.whenFalse)] : [];

test("each mod draws its actions with the pill, and no pill is without an icon", () => {
  for (const mod of MODS) {
    let calls = 0;
    for (const path of sources(mod)) {
      // A button of its own would be a second style.
      expect(read(path), path).not.toMatch(/(function button\(|const button = )/);
      for (const call of pillCalls(path)) {
        calls++;
        const icons = literals(call.arguments[2]);
        expect(icons.length, `${path}: ${call.getText().slice(0, 80)}`).toBeGreaterThan(0);
        for (const icon of icons) expect(existsSync(join(root, "defaults", icon.includes("/") ? icon : `mods/workspace-chrome/${icon}.svg`)), `${path}: ${icon}`).toBe(true);
      }
    }
    // A mod may carry it for a tint or a circle alone.
    if (sources(mod).some((path) => /\bpill\b.*from "\.\/button\.js"/.test(read(path)))) expect(calls, mod).toBeGreaterThan(0);
  }
});

type El = { tag: string; calls: [string, any[]][] };
function el(tag: string): any {
  const node: El = { tag, calls: [] };
  const proxy: any = new Proxy(node, {
    get(target, key: string) {
      if (key in target) return (target as any)[key];
      return (...args: any[]) => {
        if (key === "when") { if (args[0]) args[1](proxy); }
        else target.calls.push([key, args]);
        return proxy;
      };
    },
  });
  return proxy;
}
const arg = (n: any, name: string) => n.calls.find(([k]: [string]) => k === name)?.[1][0];
const kids = (n: any) => n.calls.filter(([k]: [string]) => k === "child").map(([, a]: [string, any[]]) => a[0]);
// A state style as the calls it declares.
const styled = (n: any, state: string) => { const s = el("style"); arg(n, state)?.(s); return s.calls; };

const source = read(copy(MODS[0])).replace(/^import .*;\n/gm, "").replace(/^export /gm, "");
const { pill, circle, alpha } = new Function("div", "svg", "h_flex", "Button", `${source}\nreturn { pill, circle, alpha };`)(
  () => el("div"),
  (path: string) => { const s = el("svg"); s.calls.push(["path", [path]]); return s; },
  () => el("h_flex"), { new: (id: string) => el("Button").id(id) },
);
const theme = { control: "#dddddd", control_hover: "#cccccc", disabled: "#777777", error_surface: "#330000", border: "#999999", done: "#00d492", muted: "#555555", solid: "#0000ff", solid_foreground: "#ffffff", raised: "#eeeeee", foreground: "#111111", accent: "#123456", ring: "#654321", blocked: "#ffb900", error: "#ff6467" };

test("a pill is 32 high, icon then word, with pressed, focus and off looks", () => {
  let pressed = 0;
  const action = () => pressed++;
  const b = pill(theme, "go", "eye", "Review", action);
  expect([b.tag, arg(b, "h"), arg(b, "rounded"), arg(b, "accessibility_label")]).toEqual(["Button", 32, 16, "Review"]);
  expect(arg(kids(b)[0], "path")).toBe("mods/workspace-chrome/eye.svg");
  expect(arg(kids(b)[0], "size")).toBe(16);
  expect(kids(b)[1]).toBe("Review");
  expect(arg(b, "on_click")).toBe(action);
  expect(styled(b, "active")).toEqual([["opacity", [0.7]]]);
  // The ring is drawn outside, so it never touches the fill.
  expect(b.calls.find(([k]: [string]) => k === "focus_ring")?.[1]).toEqual([theme.ring]);
  expect(arg(b, "border_color")).toBe("#00000000");

  // Off: an outline and grey words, not a faded pill.
  const off = pill(theme, "go", "eye", "Review", action, { off: true, small: true });
  expect([arg(off, "h"), arg(off, "opacity"), arg(off, "disabled"), arg(off, "on_click")]).toEqual([28, undefined, true, undefined]);
  // Retry goes off while it dials: the keyboard stays on it.
  expect(arg(off, "focus_ring")).toBe(theme.ring);
  expect([arg(off, "bg"), arg(off, "border_color"), arg(off, "text_color")]).toEqual(["#00000000", theme.border, theme.disabled]);
  expect(arg(kids(off)[0], "size")).toBe(16);
});

test("the pill a view moved to wears the ring a focused one has", () => {
  const ring = kids(pill(theme, "x", "x", "X", () => {}, { focused: true, passive: true }))[2];
  expect(["left", "top", "right", "bottom"].map((side) => arg(ring, side))).toEqual([-5, -5, -5, -5]);
  expect([arg(ring, "rounded"), arg(ring, "border_color")]).toEqual([20, theme.ring]);
});

test("only a neutral pill changes its ground under the pointer, and hover and press take 100 ms", () => {
  const hover = (kind: string) => styled(pill(theme, "x", "x", "X", () => {}, { kind }), "hover");
  expect(hover("neutral")).toEqual([["bg", [theme.control_hover]]]);
  expect([hover("main"), hover("danger")]).toEqual([[], []]);
  const moves = pill(theme, "x", "x", "X", () => {}).calls.filter(([k]: [string]) => k === "transition").map(([, a]: [string, any[]]) => a);
  expect(moves).toEqual([["opacity", 100], ["background", 100]]);
});

test("a done pill keeps its icon and gains a green tick after the word", () => {
  const b = pill(theme, "copy", "copy", "Copied", () => {}, { done: true });
  const [icon, word, tick] = kids(b);
  expect([arg(icon, "path"), word]).toEqual(["mods/workspace-chrome/copy.svg", "Copied"]);
  expect([arg(tick, "path"), arg(tick, "text_color")]).toEqual(["mods/workspace-chrome/tick.svg", theme.done]);
});

test("a circle is an icon with a name: a tooltip, the pill's ring and press, no ground of its own", () => {
  const action = () => {};
  const b = circle(theme, "more", "ellipsis", "More", action);
  expect([b.tag, arg(b, "size"), arg(b, "rounded"), arg(b, "tooltip"), arg(b, "accessibility_label")]).toEqual(["Button", 32, 16, "More", "More"]);
  expect([arg(b, "bg"), arg(b, "text_color"), arg(kids(b)[0], "size")]).toEqual(["#00000000", theme.muted, 20]);
  expect([styled(b, "active"), arg(b, "focus_ring"), arg(b, "on_click")]).toEqual([[["opacity", [0.7]]], theme.ring, action]);
  // The tooltip answers a hover; a style that wants a ground gives one.
  expect(styled(b, "hover")).toEqual([]);
  expect(styled(circle(theme, "more", "ellipsis", "More", action, { over: "#abcdef" }), "hover")).toEqual([["bg", ["#abcdef"]]]);
  const small = circle(theme, "more", "ellipsis", "More", action, { size: 28, glyph: 16, on: true });
  expect([arg(small, "size"), arg(small, "rounded"), arg(small, "bg"), arg(small, "text_color")]).toEqual([28, 14, theme.raised, theme.foreground]);
  const off = circle(theme, "more", "ellipsis", "More", action, { off: true });
  expect([arg(off, "on_click"), arg(off, "opacity"), arg(off, "text_color")]).toEqual([undefined, 0.55, theme.disabled]);
});

test("a tint keeps the alpha a theme color already has", () => {
  expect(alpha("#ff6467", 0.16)).toBe("#ff646729");
  expect(alpha("#ff646780", 0.5)).toBe("#ff646740");
  expect(alpha("#ffffff18", 1)).toBe("#ffffff18");
  // An alpha written after a color is not one when the color has its own.
  const glued: string[] = [];
  for (const path of [...new Bun.Glob("**/*.js").scanSync(join(root, "defaults"))].filter((p) => !p.startsWith("mods/win98/"))) {
    for (const [line] of read(`defaults/${path}`).matchAll(/^.*(?:\bt\.\w+\)?|\bred) \+ "[0-9a-f]{2}".*$/gm)) glued.push(`${path}: ${line.trim()}`);
  }
  expect(glued).toEqual([]);
});

test("main is the blue fill, danger the error colour on its own ground, and a passive pill never takes the keyboard", () => {
  const look = (kind: string) => { const b = pill(theme, "x", "x", "X", () => {}, { kind }); return [arg(b, "bg"), arg(b, "text_color")]; };
  expect(look("main")).toEqual([theme.solid, theme.solid_foreground]);
  expect(look("neutral")).toEqual([theme.control, theme.foreground]);
  expect(look("danger")).toEqual([theme.error_surface, theme.error]);
  // An older Herdr's theme has no finer names.
  const { control: _c, control_hover: _h, error_surface: _e, disabled: _d, ...before } = theme;
  const old = (kind: string) => arg(pill(before, "x", "x", "X", () => {}, { kind }), "bg");
  expect([old("neutral"), old("danger")]).toEqual([theme.raised, `${theme.error}29`]);
  expect(pill(theme, "x", "x", "X", () => {}, { passive: true }).tag).toBe("h_flex");
});

test("a click on a button takes the keyboard from nobody, and Tab still reaches it", () => {
  for (const b of [pill(theme, "retry", "refresh-cw", "Retry", () => {}), circle(theme, "hide", "x", "Hide", () => {}), pill(theme, "off", "x", "Off", () => {}, { off: true })]) {
    // What can be focused takes the keyboard on a press, unless the press stops there.
    const [button, press] = b.calls.find(([k]: [string]) => k === "on_mouse_down")[1];
    let stopped = 0;
    press({}, { stop_propagation: () => stopped++ });
    expect([button, stopped, b.tag, arg(b, "focus_ring")]).toEqual(["left", 1, "Button", theme.ring]);
  }
});
