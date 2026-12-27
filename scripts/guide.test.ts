// Holds each component to the design guide's values: height, padding, corner,
// text size, weight and theme name, in one table. A size changed in a component
// fails here until the table says why. Native parts have their own tables:
// src/ui.rs (pills, frames), src/pane_strip.rs (the line under a pane),
// src/pane_note.rs (the note over it).
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { loadMod } from "./mods.ts";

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
const M = load("shared/motion.js", "{ GLYPH, SHELF }");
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
  ["motion", () => ({ glyph: M.GLYPH.duration, shelf: M.SHELF.duration }), { glyph: 180, shelf: 180 }],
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

// ---- rows, menus, New, the bar and the peek card, drawn by their mods.
// Each value was read from the guide's computed styles (.desktop .tr, .shelf,
// .mi, kbd, .srch, .crumb, .pane-h, .q-float).

const NOW = Date.now();
const claude = { name: "Claude Code", key: "claude", agent: true, icon: "icons/claude.svg", tint: true };
function drawn(mod: string, name: string, agent: { state: string; kind?: string; msg?: string }, more: Record<string, unknown> = {}) {
  const space = { id: "s", name: "lumen-api", active: true, machine: null, folder: "/w", tabs: [{ id: "c1", name: "agents", named: true, active: true }, { id: "c2", name: "docs", named: true }] };
  const t1 = { address: "t1", title: "Flaky test", state: "live", turn: 1, labels: {}, program: claude, report: agent };
  return loadMod(`defaults/mods/${mod}`, name, {
    ...gpui, View: class {}, image: (p: string) => el("image", p), ScrollHandle: { new: () => ({ scroll_to_item() {} }) }, Keeper: class { count() {} }, Button: gpui.Button,
    theme: () => t, settings: () => ({ zoom: 1 }), shared: (k: string) => (k === "machine.here" ? "studio" : null), setShared() {}, props: () => ({ pane: "p1", terminal: "t1", overlay: "o" }),
    agents: () => [{ address: "t1", pane: "p1", tab: "c1", space: "s", space_name: "lumen-api", program: claude, title: "Flaky test", pane_name: null, seq: 1, since: NOW, status: agent.state, focused: true }],
    terminals: () => [t1], panes: () => [{ pane: "p1", tab: "c1", terminal: "t1", program: claude, title: "Flaky test", focused: true, cwd: "/w" }],
    spaces: () => [space], machines: () => [{ name: null, layout: "ready" }], focused: () => ({ pane: "p1", agent: "t1" }), layoutOptions: () => ({}), layout: () => null,
    keys: () => [], window: () => ({ visible: true }), checking: () => true, home: () => "/home/me", run() {}, openOverlay() {}, closeOverlay() {}, setAgentOrder() {}, hc() {}, updates: () => ({ app: {}, mode: "auto" }),
    knownAgents: async () => [], PathBuilder: { fill: () => ({ move_to() { return this; }, line_to() { return this; }, close() { return this; }, build() {} }) }, Background: { linear_gradient() {} },
    globalThis: { window: { paint_path: () => el("path") } }, localStorage: { getItem: () => null, setItem() {} }, ...more,
  });
}
const nodes = (n: any): any[] => (n && typeof n === "object" && n.calls ? [n, ...n.calls.flatMap(([k, a]: [string, any[]]) => (k === "child" ? nodes(a[0]) : k === "children" ? a[0].flatMap(nodes) : []))] : []);
const byId = (n: any, id: string) => nodes(n).find((k) => last(k, "id") === id || (k.tag === "Button" && k.args[0] === id));
const saying = (n: any, word: string) => nodes(n).find((k) => kids(k).includes(word));
const weightOf = (n: any) => n.calls.findLast(([k]: [string]) => /^font_(medium|semibold|bold)$/.test(k))?.[0].slice(5) ?? "regular";
const cx: any = { timer: { every() {}, after() {} }, focus_handle: () => ({ focus() {}, is_focused: () => false }), spawn() {}, notify() {} };
const inkOf = (n: any) => Object.keys(t).find((k) => t[k] === last(n, "text_color"));

const M3 = loadMod("defaults/mods/menu/menu-panel.js", "{ menuRow, menuPanel, menuLine, keycap, under }", { ...gpui, image: gpui.svg, settings: () => ({}) });
const item = { label: "Rename pane", icon: "pencil", hint: "F2", action() {} };
// An agent the person stopped: its turn is marked, so it reads Idle.
const stopped = { terminals: () => [{ address: "t1", title: "Flaky test", state: "live", turn: 1, labels: { "herdr.stopped": "1" }, program: claude, report: { state: "idle" } }] };
const list = (agent: any, more = {}) => { const L = drawn("sheet-side/agents.js", "AgentList", agent, more); return new L(cx, false).drawList(t); };
const asking = { state: "blocked", kind: "permission", msg: "Edit tests/test_retry.py" };

const SURFACES: [string, () => Record<string, unknown>, Record<string, unknown>][] = [
  ["menu row", () => { const r = M3.menuRow(t, item, false, () => {}); return { ...look(t, r), word: last(kids(r)[0], "px") + 10 + 16 + 1 + 10 + 0 }; },
    { height: 32, left: 10, right: 10, gap: 10, corner: 9, text: 13.5, weight: "regular", ink: "foreground", word: 38 }],
  ["menu row, danger", () => look(t, M3.menuRow(t, { ...item, danger: true }, false, () => {})), { ink: "error" }],
  ["menu row in New", () => look(t, M3.menuRow(t, item, false, () => {}, { side: 20, corner: 0 })), { height: 32, left: 20, right: 20, gap: 10 }],
  ["the ring of a menu row", () => { const r = kids(M3.menuRow(t, item, true, () => {})).at(-1); return { inset: last(r, "left"), corner: last(r, "rounded"), line: Object.keys(t).find((k) => t[k] === last(r, "border_color")) }; },
    { inset: 1, corner: 11, line: "ring" }],
  ["menu panel", () => { const p = M3.menuPanel(t, "m", { handle: {}, on: () => false, hold: (items: any[]) => items }, [item], () => {}, () => {}); return { pad: last(p, "p"), least: last(p, "min_w") + 2, ground: Object.keys(t).find((k) => t[k] === last(p, "bg")) }; },
    { pad: 6, least: 230, ground: "popover" }],
  ["menu line", () => { const l = M3.menuLine(t); return { side: last(l, "mx"), above: last(l, "my"), height: last(l, "h") }; }, { side: 12, above: 5, height: 1 }],
  ["key cap", () => { const k = M3.keycap(t, "F2"); return { ...look(t, k), side: last(k, "px") }; }, { height: 19, side: 6, corner: 5, text: 11, weight: "semibold", ink: "muted", ground: "popover", line: "border" }],
  ["row", () => { const r = byId(list({ state: "error" }), "agent-t1"); return { ...look(t, r), pad: last(r, "py"), lines: kids(r).map((k) => last(k, "h")) }; },
    { left: 12, right: 12, gap: 2, corner: 10, pad: 9, lines: [20, 17] }],
  ["row, asking", () => { const r = byId(list(asking), "agent-t1"); return { height: last(r, "min_h"), ground: Object.keys(t).find((k) => t[k] === last(r, "bg")), request: last(saying(r, asking.msg), "text_size") }; },
    { height: 80, ground: "selected", request: 12 }],
  ["row's name", () => { const n = saying(list({ state: "error" }), "Flaky test"); return { text: last(n, "text_size"), weight: weightOf(n), ink: inkOf(n) }; }, { text: 14, weight: "medium", ink: "foreground" }],
  ["row's place", () => { const n = saying(byId(list({ state: "error" }), "agent-t1"), "lumen-api"); return { found: Boolean(n), text: last(kids(byId(list({ state: "error" }), "agent-t1"))[1], "text_size") }; }, { found: true, text: 13 }],
  ["shelf", () => look(t, byId(list({ state: "error" }), "agent-shelf-idle")), { height: 32, left: 12, right: 12, gap: 10, text: 13, ink: "dim", weight: "regular" }],
  ["Search", () => { const S = drawn("sheet-side/main.js", "SheetSide", asking); return look(t, byId(new S().searchRow(t), "sheet-search")); }, { height: 36, gap: 12, icon: 16, text: 13.5, ink: "muted" }],
  ["project", () => { const T = drawn("sheet-tabs/main.js", "Tabs", asking); const v = new T(); v.init({}, cx); return look(t, byId(v.render(cx), "sheet-crumb")); }, { gap: 7, icon: 16, text: 14, ink: "dim", weight: "regular" }],
  ["tab on screen", () => { const T = drawn("sheet-tabs/main.js", "Tabs", asking); const v = new T(); v.init({}, cx); return look(t, byId(v.render(cx), "tab-c1")); }, { height: 32, left: 8.5, right: 8.5, gap: 7, icon: 16, text: 14, ink: "foreground", weight: "medium" }],
  ["another tab", () => { const T = drawn("sheet-tabs/main.js", "Tabs", asking); const v = new T(); v.init({}, cx); return look(t, byId(v.render(cx), "tab-c2")); }, { ink: "dim", weight: "regular" }],
  ["pane name", () => { const P = drawn("sheet-pane/main.js", "Pane", asking); const n = saying(new P().render(), "Flaky test"); return { text: last(n, "text_size"), weight: weightOf(n), ink: inkOf(n) }; }, { text: 13, weight: "medium", ink: "foreground" }],
  ["More in a pane header", () => { const P = drawn("sheet-pane/main.js", "Pane", asking); return look(t, byId(new P().render(), "ph-more-p1")); }, { height: 28, corner: 14, icon: 20, ink: "muted", ground: "none" }],
  ["pane state, after Send Esc", () => {
    const at = NOW - 1000, P = drawn("sheet-pane/main.js", "Pane", { state: "idle" }, { ...stopped, shared: (k: string) => (k === "esc.sent" ? { t1: { at, turn: 0 } } : null) });
    const view = new P(), n = nodes(view.render()), word = n.find((k) => kids(k).includes("Stopped"));
    // Drawn again each second, or it would never give way to Idle.
    return { word: Boolean(word), again: view.counting, icon: n.some((k) => k.tag === "svg" && String(k.args[0]).endsWith("/circle.svg")), ink: inkOf(word), weight: weightOf(word) };
  }, { word: true, again: true, icon: true, ink: "idle", weight: "regular" }],
  ["pane state, idle", () => { const P = drawn("sheet-pane/main.js", "Pane", { state: "idle" }, stopped); const n = saying(new P().render(), "Idle"); return { text: last(n, "text_size"), ink: inkOf(n), weight: weightOf(n) }; }, { text: 13, ink: "idle", weight: "semibold" }],
  ["row, idle", () => { const r = list({ state: "idle" }, { ...stopped, localStorage: { getItem: () => "true", setItem() {} } }), n = saying(r, "Flaky test"); return { ink: inkOf(n), weight: weightOf(n), age: Boolean(saying(r, "now")) }; }, { ink: "dim", weight: "regular", age: true }],
  ["the place of a menu under its button", () => { const e = { bounds: { x: 1106, y: 86, width: 28, height: 28 } }; return { pane: M3.under(e), top: M3.under({ bounds: { x: 213, y: 6, width: 32, height: 32 } }, { past: 37, down: 8 }) }; },
    { pane: { x: 1134, y: 116, align: "right" }, top: { x: 282, y: 46, align: "right" } }],
  ["peek", () => { const P = drawn("peek/main.js", "Peek", { state: "working" }); const p = new P().render(); return { ...look(t, p), words: nodes(p).flatMap(kids).filter((k) => typeof k === "string") }; },
    { left: 16, gap: 8, ground: "popover", words: ["Flaky test", "Working", "Show"] }],
];

test.each(SURFACES)("%s is drawn as the guide has it", (_name, draw, guide) => {
  const now = draw();
  expect(Object.fromEntries(Object.keys(guide).map((key) => [key, now[key]]))).toEqual(guide);
});

test("New is the guide's sheet: 400 wide, 52 from the top, dimmed, its rows in order and nothing else", () => {
  const overlay = JSON.parse(read("defaults/mods/new-menu/mod.json")).overlay;
  expect(overlay).toMatchObject({ at: "top", offset: 52, width: 400, radius: 24, dim: true });
  const New = drawn("new-menu/main.js", "NewMenu", asking, { keys: () => [{ section: "global", action: "tab.new", keys: "ctrl-shift-t" }] });
  const menu = Object.assign(new New(), { keys: { on: () => false }, agents: [{ key: "claude", name: "Claude Code", run: ["claude"], installed: true, icon: "icons/claude.svg" }, { key: "codex", name: "Codex", installed: false }] });
  const words = nodes(menu.render()).flatMap(kids).filter((k) => typeof k === "string");
  expect(words).toEqual(["New", "studio", "/w", "Terminal", "Claude Code", "New tab", "Ctrl ⇧ T", "New space", "New worktree", "Open worktree"]);
  const title = saying(menu.render(), "New");
  expect([last(title, "text_size"), weightOf(title)]).toEqual([18, "bold"]);
});

test("the frame is the guide's: the bars 46, a pane header 40 with its line, 290 for the list", () => {
  const layout = JSON.parse(read("defaults/layouts/main.json"));
  const node = (at: any, id: string): any => (at.id === id ? at : (at.children ?? []).map((c: any) => node(c, id)).find(Boolean));
  expect([node(layout, "sidebar-top").size.px, node(layout, "tabs").size.px]).toEqual([46, 46]);
  const pane = node(layout, "main").content.pane;
  // The pane's own line of 1 lies over its header.
  expect(pane.header.height + 1).toBe(40);
  // No pane is dimmed: one that isn't in use has a greyer name.
  expect(pane.veil).toBeUndefined();
});
