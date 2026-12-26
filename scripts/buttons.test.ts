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
  expect(MODS).toEqual(expect.arrayContaining(["changes", "confirm", "machine-add", "machine-notice", "pane", "peek", "picker", "prompt", "sheet-pane", "terminals-pane", "toast"]));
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
    expect(calls, mod).toBeGreaterThan(0);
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

const source = read(copy(MODS[0])).replace(/^import .*;\n/gm, "").replace("export function pill", "function pill");
const pill = new Function("svg", "h_flex", "Button", `${source}\nreturn pill;`)(
  (path: string) => { const s = el("svg"); s.calls.push(["path", [path]]); return s; },
  () => el("h_flex"), { new: (id: string) => el("Button").id(id) },
);
const theme = { solid: "#0000ff", solid_foreground: "#ffffff", raised: "#eeeeee", foreground: "#111111", accent: "#123456", ring: "#654321", blocked: "#ffb900", error: "#ff6467" };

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
  expect(styled(b, "focus")).toEqual([["border_color", [theme.ring]]]);

  const off = pill(theme, "go", "eye", "Review", action, { off: true, small: true });
  expect([arg(off, "h"), arg(off, "opacity"), arg(off, "disabled"), arg(off, "on_click")]).toEqual([28, 0.45, true, undefined]);
  expect(arg(kids(off)[0], "size")).toBe(16);
});

test("main is the blue fill, danger a tint of the error colour, and a toast's pill never takes the keyboard", () => {
  const look = (kind: string) => { const b = pill(theme, "x", "x", "X", () => {}, { kind }); return [arg(b, "bg"), arg(b, "text_color")]; };
  expect(look("main")).toEqual([theme.solid, theme.solid_foreground]);
  expect(look("neutral")).toEqual([theme.raised, theme.foreground]);
  expect(look("danger")).toEqual([`${theme.error}29`, theme.error]);
  expect(pill(theme, "x", "x", "X", () => {}, { passive: true }).tag).toBe("h_flex");
});
