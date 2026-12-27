// The icon rules of the shipped mods: one drawing per meaning (notes/icons.json),
// a name and a tooltip on every control without words, three sizes, and menu
// rows that start with the icon of their action.
import { test, expect } from "bun:test";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { loadMod } from "./mods.ts";
import ts from "typescript";

const root = join(import.meta.dir, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");
type Entry = { id: string; file: string | null; source: string; answers_kind: string; guess_alone: boolean; };
const map: Entry[] = JSON.parse(read("notes/icons.json"));
const byFile = Map.groupBy(map.filter((e) => e.file), (e) => e.file!);
const byId = new Map(map.map((e) => [e.id, e]));

// Meanings the guide's map draws with one drawing on purpose.
const SHARED = [
  ["machines", "server"],
  ["pane", "split-right"],
  ["shell", "ask-run"],
  ["file", "ask-read"],
  ["reconnecting", "retry"],
  ["allow", "selected"],
  ["decline", "close", "dismiss"],
  ["rename", "ask-edit"],
  // The guide draws both worktree rows with the branch (6077 of the guide).
  ["branch", "new-worktree", "worktree"],
  // A direction is one arrow, wherever it takes you.
  ["next", "go-right"],
  ["open-row", "next-item"],
  ["back", "previous-item"],
];
// Pictures that are not icons: tab feet and a layout's preview picture.
const SHAPES = ["defaults/mods/sheet-tabs/foot-left.svg", "defaults/mods/sheet-tabs/foot-right.svg", "defaults/mods/sheet-tabs/preview.svg"];
// Drawings Herdr shipped before the one set. A person's own mod, or an edited
// copy of a shipped one, may still point at them, so they stay; nothing shipped
// draws them.
const LEGACY = [
  "defaults/frame/palette/command.svg",
  "defaults/frame/settings/bell.svg",
  "defaults/frame/settings/keyboard.svg",
  "defaults/frame/settings/palette.svg",
  "defaults/frame/settings/refresh.svg",
  "defaults/frame/settings/server.svg",
  "defaults/frame/settings/shield.svg",
  "defaults/frame/settings/smartphone.svg",
  "defaults/frame/welcome/arrow-right.svg",
  "defaults/frame/welcome/bot.svg",
  "defaults/frame/welcome/check.svg",
  "defaults/frame/welcome/folder.svg",
  "defaults/frame/welcome/layers.svg",
  "defaults/frame/welcome/messages.svg",
  "defaults/frame/welcome/terminal.svg",
  "defaults/mods/files/chevron-down.svg",
  "defaults/mods/files/chevron-right.svg",
  "defaults/mods/files/file.svg",
  "defaults/mods/files/folder.svg",
  "defaults/mods/pane/close.svg",
  "defaults/mods/pane/unzoom.svg",
  "defaults/mods/terminals-bar/command.svg",
  "defaults/mods/terminals-bar/plus.svg",
  "defaults/mods/terminals-bar/stack.svg",
  "defaults/mods/terminals-bar/win-close.svg",
  "defaults/mods/terminals-bar/win-max.svg",
  "defaults/mods/terminals-bar/win-min.svg",
  "defaults/mods/terminals-bar/win-restore.svg",
  "defaults/mods/workspace-chrome/archive.svg",
  "defaults/mods/workspace-chrome/branch.svg",
  "defaults/mods/workspace-chrome/circle-check.svg",
  "defaults/mods/workspace-chrome/folder-git-2.svg",
  "defaults/mods/workspace-chrome/folder-plus.svg",
  "defaults/mods/workspace-chrome/git-branch-plus.svg",
  "defaults/mods/workspace-chrome/git-compare.svg",
  "defaults/mods/workspace-chrome/panel-bottom.svg",
  "defaults/mods/workspace-chrome/panel-left.svg",
  "defaults/mods/workspace-chrome/panel-right.svg",
  "defaults/mods/workspace-chrome/square-pen.svg",
  "defaults/mods/workspace-chrome/terminal.svg",
];
// Windows 98 is a theme with its own complete pixel set.
const OWN_SET = "defaults/mods/win98";

function walk(dir: string, suffix: string): string[] {
  return readdirSync(join(root, dir), { withFileTypes: true }).flatMap((e) => {
    const path = `${dir}/${e.name}`;
    if (path === OWN_SET) return [];
    return e.isDirectory() ? walk(path, suffix) : path.endsWith(suffix) ? [path] : [];
  });
}
const svgs = [...walk("defaults/mods", ".svg"), ...walk("defaults/frame", ".svg")];
const sources = [...walk("defaults/mods", ".js"), ...walk("defaults/frame", ".js")]
  .filter((p) => !p.endsWith("release-notes.js"))
  .map((path) => ({ path, file: ts.createSourceFile(path, read(path), ts.ScriptTarget.Latest, true, ts.ScriptKind.JS) }));

function visit(node: ts.Node, fn: (n: ts.Node) => void) {
  fn(node);
  node.forEachChild((c) => visit(c, fn));
}

test("every shipped drawing has a meaning, and every meaning's file exists", () => {
  expect(svgs.filter((p) => !byFile.has(p) && !SHAPES.includes(p) && !LEGACY.includes(p))).toEqual([]);
  expect([...byFile.keys()].filter((p) => !existsSync(join(root, p)))).toEqual([]);
  for (const e of map) expect(["who", "happening", "needs_me", "can_do", "did"], e.id).toContain(e.answers_kind);
});

test("legacy aliases stay, and no shipped code draws one", () => {
  expect(LEGACY.filter((p) => !existsSync(join(root, p)))).toEqual([]);
  expect(LEGACY.filter((p) => byFile.has(p))).toEqual([]);
  const used = sources.flatMap(({ path }) => LEGACY.filter((p) => read(path).includes(p.replace("defaults/", ""))).map((p) => `${path}: ${p}`));
  expect(used).toEqual([]);
});

test("one meaning has one file, and one file has one meaning", () => {
  expect(new Set(map.map((e) => e.id)).size).toBe(map.length);
  const shared = [...byFile.values()].filter((v) => v.length > 1).map((v) => v.map((e) => e.id).sort());
  const key = (groups: string[][]) => groups.map((g) => [...g].sort().join("+")).sort();
  expect(key(shared)).toEqual(key(SHARED));
  // Two files with the same shapes are a second drawing of one thing.
  const shape = (p: string) => read(p).replace(/<!--[\s\S]*?-->/g, "").replace(/^[\s\S]*?<svg[^>]*>/, "").replace(/<\/svg>[\s\S]*$/, "").replace(/\s+/g, "");
  // The map's "run" and "shell" keep the program table's file; nothing else may repeat.
  const same = Map.groupBy([...byFile.keys()], shape);
  expect([...same.values()].filter((v) => v.length > 1)).toEqual([]);
});

test("every state reads by its shape alone", () => {
  const states = ["permission", "question", "sign-in", "needs-you", "working", "done", "error", "idle", "offline", "reconnecting"];
  const files = states.map((id) => byId.get(id)!.file!);
  expect(new Set(files).size).toBe(states.length);
  // The asking states, done and error are filled glyphs; quiet ones are outlines.
  for (const id of states.slice(0, 4).concat("done", "error")) expect(read(byId.get(id)!.file!), id).toContain('fill="currentColor"');
});

// ---- the marks and glyphs the guide draws

const programs = JSON.parse(read("defaults/programs.json")).programs as Record<string, { icon: string; tint: boolean }>;
const paths = (svg: string) => [...svg.matchAll(/<path\b[^>]*?\sd="([^"]+)"/g)].map((m) => m[1]);
const box = (svg: string) => svg.match(/viewBox="([^"]+)"/)![1];

test("agent marks are clean vectors: one-color ones take the text color, the others keep their own", () => {
  const own = ["claude", "amp"];
  const one = ["codex", "gemini", "opencode", "pi", "copilot", "cursor", "agent", "shell"];
  for (const key of [...own, ...one]) {
    const svg = read(`defaults/${programs[key].icon}`);
    expect(svg, key).not.toMatch(/<image\b|data:|<text\b|<filter\b|Gradient/);
    expect(programs[key].tint, key).toBe(one.includes(key));
    const colors = [...svg.matchAll(/\b(?:fill|stroke)="([^"]+)"/g)].map((m) => m[1]).filter((c) => c !== "none");
    expect(colors.length, key).toBeGreaterThan(0);
    expect(colors.every((c) => (c === "currentColor") === one.includes(key)), `${key}: ${colors}`).toBe(true);
  }
});

test("Codex is the knot, filling its square like the other marks", () => {
  const svg = read("defaults/icons/codex.svg");
  expect(box(svg)).toBe("100 100 411 411");
  expect(paths(svg)).toHaveLength(1);
  // One outline and the seven openings between its strands.
  expect(paths(svg)[0].match(/M/g)).toHaveLength(8);
  expect(paths(svg)[0]).toStartWith("M252.794 108.802C289.191 99.0484 326.265 110.305 351.148 135.135");
  expect(svg).toContain('fill-rule="evenodd"');
});

test("the shell is a prompt in a box, so it reads as a terminal and not as text", () => {
  const svg = read(byId.get("shell")!.file!);
  expect(paths(svg)).toEqual(["M8 9l3 3l-3 3", "M13 15l3 0", "M3 6a2 2 0 0 1 2 -2h14a2 2 0 0 1 2 2v12a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2l0 -12"]);
  expect(byId.get("ask-run")!.file).toBe(byId.get("shell")!.file);
});

// The guide's own drawings, copied once from its symbols: a shipped file may not drift from them.
const drawn: Record<string, { symbol: string; root: string; paths: string[] }> = JSON.parse(read("scripts/fixtures/guide-icons.json"));
const attrs = (tag: string) => Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
const body = (svg: string) => [...svg.matchAll(/<(?!\/|svg\b|title\b|!)[^>]*>/g)].map((m) => m[0]);

test("every drawing the guide has is shipped path for path", () => {
  expect(Object.keys(drawn).length).toBeGreaterThan(65);
  for (const e of map) if (e.source === "guide" && e.file && e.id !== "sent") expect(Object.keys(drawn), e.id).toContain(e.file);
  for (const [file, { symbol, root: paint, paths: want }] of Object.entries(drawn)) {
    const svg = read(file);
    const own = attrs(svg.match(/<svg\b[^>]*>/)![0]);
    expect(own.viewBox, file).toBe(attrs(paint).viewBox);
    const line = (d: string) => d.replace(/\s+/g, " ").trim();
    expect(paths(svg).map(line), file).toEqual(want.map((p) => line(attrs(p).d)));
    if (symbol.startsWith("m-")) continue; // An agent mark is checked for its colors above.
    for (const k of ["fill", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin"]) expect(own[k], `${file} ${k}`).toBe(attrs(paint)[k]);
    // The guide draws its stop square at 82% of its box, by a rule of its own (artifact.html:570).
    const scaled = symbol === "i-player-stop-filled" ? { transform: "translate(2.16 2.16) scale(.82)" } : {};
    expect(body(svg).map(attrs), file).toEqual(want.map((p) => ({ ...attrs(p), ...scaled })));
  }
});

test("one family: every icon in use has the same grid and stroke, and none is of the old set", () => {
  // Window buttons follow the system's thin ones; the sent tick is a mark of its own size.
  const apart = (p: string) => /\/tabs\/win-|\/tick\.svg$/.test(p);
  const programs = readdirSync(join(root, "defaults/icons")).filter((f) => f.endsWith(".svg")).map((f) => `defaults/icons/${f}`);
  const glyphs = programs.filter((p) => read(p).includes('stroke="currentColor"'));
  expect(glyphs.length).toBeGreaterThan(8);
  for (const p of [...byFile.keys(), ...programs]) expect(read(p), p).not.toContain("lucide");
  for (const p of [...glyphs, ...[...byFile.keys()].filter((p) => p.startsWith("defaults/mods/") && !apart(p))]) {
    const own = attrs(read(p).match(/<svg\b[^>]*>/)![0]);
    expect(own.viewBox, p).toBe("0 0 24 24");
    if (own.fill === "none") expect([own["stroke-width"], own["stroke-linecap"], own["stroke-linejoin"]], p).toEqual(["2", "round", "round"]);
    else expect(own.fill, p).toBe("currentColor");
  }
});

// The guide: "By its kind. Desktop when the kind is not known", and core has no kind yet.
test("no machine is drawn as a server while its kind is unknown", () => {
  const found = sources.filter(({ path }) => /server\.svg|\? "server"|"server" :|icon\("server"|machineRow\(t, "server"/.test(read(path))).map(({ path }) => path);
  expect(found).toEqual([]);
});

test("every icon source has its notice in the box and in the inventory", () => {
  const notes = read("defaults/icons/LICENSES.md");
  const inventory = read("licenses/inventory.json");
  const files = readdirSync(join(root, "defaults/icons")).filter((f) => f.startsWith("LICENSE-"));
  expect(files).toContain("LICENSE-SVGL.txt");
  for (const f of files) {
    expect(notes, f).toContain(`(${f})`);
    expect(inventory, f).toContain(`"defaults/icons/${f}"`);
  }
});

test("every icon path written in a mod is in the map", () => {
  const bad: string[] = [];
  const need = (path: string, at: string) => { if (!byFile.has(path) && !SHAPES.includes(path)) bad.push(`${at}: ${path}`); };
  const named = (name: string, at: string) => need(`defaults/mods/workspace-chrome/${name}.svg`, at);
  for (const { path, file } of sources) {
    visit(file, (n) => {
      if (ts.isStringLiteralLike(n) && n.text.endsWith(".svg") && /^(mods|frame|icons)\//.test(n.text)) need(`defaults/${n.text}`, path);
      // Helpers that take a bare name: icon("x"), I("x"), W("x"), iconBox(t, "x"), { icon: "x" }.
      if (ts.isCallExpression(n)) {
        const callee = n.expression.getText();
        const arg = callee === "this.iconBox" ? n.arguments[1] : ["icon", "I", "W", "this.feature"].includes(callee) ? n.arguments[callee === "this.feature" ? 1 : 0] : null;
        if (arg) for (const s of literals(arg)) if (!["agent", "changes"].includes(s)) named(s, path);
      }
      if (ts.isPropertyAssignment(n) && n.name.getText() === "icon" && ts.isStringLiteralLike(n.initializer) && !/[/.]/.test(n.initializer.text) && n.initializer.text !== "changes") named(n.initializer.text, path);
    });
  }
  expect(bad).toEqual([]);
});

// `mods/workspace-chrome/${icon}.svg`: every value the hole can hold, as far as
// the file says it: a word, a choice, a constant, or what a helper's callers pass.
// null: decided elsewhere.
function values(node: ts.Expression, file: ts.SourceFile, depth = 0): (string | null)[] {
  const go = (n: ts.Expression) => values(n, file, depth + 1);
  if (depth > 8) return [null];
  if (ts.isParenthesizedExpression(node)) return go(node.expression);
  if (ts.isStringLiteralLike(node)) return [node.text];
  if (ts.isConditionalExpression(node)) return [...go(node.whenTrue), ...go(node.whenFalse)];
  if (ts.isTemplateExpression(node)) {
    return node.templateSpans.reduce<(string | null)[]>((heads, span) => heads.flatMap((head) => go(span.expression)
      .map((v) => (head === null || v === null ? null : head + v + span.literal.text))), [node.head.text]);
  }
  if (!ts.isIdentifier(node)) return [null];
  for (let at: ts.Node | undefined = node.parent; at; at = at.parent) {
    if (!ts.isFunctionLike(at)) continue;
    const i = at.parameters.findIndex((p) => ts.isIdentifier(p.name) && p.name.text === node.text);
    if (i < 0) continue;
    const named = at.name ?? (ts.isVariableDeclaration(at.parent) ? at.parent.name : null);
    if (!named) return [null];
    const passed: (string | null)[] = [];
    visit(file, (n) => {
      if (!ts.isCallExpression(n)) return;
      const callee = ts.isPropertyAccessExpression(n.expression) ? n.expression.name.text : n.expression.getText();
      if (callee === named.getText() && n.arguments[i]) passed.push(...go(n.arguments[i]));
    });
    return passed.length ? passed : [null];
  }
  const found: ts.Expression[] = [];
  visit(file, (n) => { if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.name.text === node.text && n.initializer) found.push(n.initializer); });
  return found.length ? found.flatMap(go) : [null];
}

test("an icon named through a template is in the map too", () => {
  const bad = new Set<string>();
  let resolved = 0;
  for (const { path, file } of sources) {
    // The words in this file's tables, for the names a table decides.
    const words = new Set<string>();
    visit(file, (n) => { if (ts.isPropertyAssignment(n)) visit(n.initializer, (w) => { if (ts.isStringLiteralLike(w)) words.add(w.text); }); });
    visit(file, (n) => {
      if (!ts.isTemplateExpression(n) || !n.templateSpans.at(-1)!.literal.text.endsWith(".svg")) return;
      // `icon === "agent" ? its own picture : ..` and `OWN[icon] ?? ..` never come here with those.
      const aside: string[] = [];
      for (let at: ts.Node = n; at.parent; at = at.parent) {
        const p = at.parent;
        if (ts.isConditionalExpression(p) && p.whenFalse === at && ts.isBinaryExpression(p.condition) && ts.isStringLiteralLike(p.condition.right)) aside.push(p.condition.right.text);
        if (ts.isBinaryExpression(p) && p.right === at && ts.isElementAccessExpression(p.left)) {
          const table = p.left.expression.getText();
          visit(file, (v) => {
            if (ts.isVariableDeclaration(v) && v.name.getText() === table && v.initializer && ts.isObjectLiteralExpression(v.initializer)) aside.push(...v.initializer.properties.map((k) => k.name!.getText().replace(/"/g, "")));
          });
        }
      }
      for (const name of new Set(values(n, file))) {
        if (name === null) {
          for (const old of LEGACY) {
            const [dir, base] = [old.slice("defaults/".length, old.lastIndexOf("/") + 1), old.slice(old.lastIndexOf("/") + 1, -".svg".length)];
            if (n.head.text === dir && words.has(base)) bad.add(`${path}: ${old} (named by a word)`);
          }
        } else if (/^(mods|frame|icons)\//.test(name) && !aside.some((word) => name.endsWith(`/${word}.svg`))) {
          resolved++;
          if (!byFile.has(`defaults/${name}`) && !SHAPES.includes(`defaults/${name}`)) bad.add(`${path}: ${name}`);
        }
      }
    });
  }
  // The check must be looking at something.
  expect(resolved).toBeGreaterThan(40);
  expect([...bad]).toEqual([]);
});

// The words a name can be: "x", a ? "server" : "monitor".
function literals(node: ts.Expression): string[] {
  if (ts.isStringLiteralLike(node)) return [node.text];
  if (ts.isConditionalExpression(node)) return [...literals(node.whenTrue), ...literals(node.whenFalse)];
  return [];
}

// ---- builder chains: h_flex().id(..).on_click(..).child(..)

type Link = { name: string; args: readonly ts.Expression[] };
function chain(node: ts.Expression): { head: string; links: Link[] } {
  const links: Link[] = [];
  while (ts.isCallExpression(node)) {
    const callee = node.expression;
    if (ts.isPropertyAccessExpression(callee) && ts.isCallExpression(callee.expression)) {
      links.unshift({ name: callee.name.text, args: node.arguments });
      node = callee.expression;
      continue;
    }
    // Button.new(..) is a root like div(); own(div()) wraps one.
    if (callee.getText() === "own" && node.arguments[0]) return { head: chain(node.arguments[0]).head, links };
    return { head: callee.getText(), links };
  }
  return { head: node.getText(), links };
}

const ICON_HEADS = new Set(["svg", "image", "icon", "appIcon"]);
const BOXES = new Set(["div", "h_flex", "v_flex"]);
type Part = { kind: "icon" | "text" | "shape"; conditional: boolean };

function classify(node: ts.Expression, conditional: boolean): Part[] {
  const one = (kind: Part["kind"]) => [{ kind, conditional }];
  if (ts.isStringLiteralLike(node) || ts.isTemplateExpression(node)) {
    const text = ts.isTemplateExpression(node) ? node.getText().slice(1, -1) : node.text;
    return text === "" ? [] : one(/[\p{L}\p{N}]/u.test(text) ? "text" : "icon");
  }
  if (ts.isConditionalExpression(node)) return [...classify(node.whenTrue, conditional), ...classify(node.whenFalse, conditional)];
  if (ts.isIdentifier(node)) return one(["icon", "pic", "glyph"].includes(node.text) ? "icon" : "text");
  if (!ts.isCallExpression(node)) return one("text");
  const { head, links } = chain(node);
  if (ICON_HEADS.has(head)) return one("icon");
  if (!BOXES.has(head)) return one("text");
  const inner = children(links, conditional);
  return inner.length ? inner : one("shape");
}

function children(links: Link[], conditional: boolean): Part[] {
  return links.flatMap(({ name, args }) => {
    if (name === "child") return classify(args[0], conditional);
    if (name === "children") return [{ kind: "text" as const, conditional }];
    if (name !== "when" || !args[1] || !ts.isArrowFunction(args[1]) || !ts.isCallExpression(args[1].body)) return [];
    return children(chain(args[1].body).links, true);
  });
}

// Every clickable element written as one chain, with what it shows.
function controls() {
  const found: { path: string; line: number; node: ts.CallExpression; links: Link[]; parts: Part[] }[] = [];
  for (const { path, file } of sources) {
    visit(file, (n) => {
      if (!ts.isCallExpression(n)) return;
      // Only the outermost call of a chain.
      const p = n.parent;
      if (ts.isPropertyAccessExpression(p) && ts.isCallExpression(p.parent)) return;
      const { head, links } = chain(n);
      if (![...BOXES, "Button.new"].includes(head) || !links.some((l) => l.name === "on_click")) return;
      found.push({ path, line: file.getLineAndCharacterOfPosition(n.getStart()).line + 1, node: n, links, parts: children(links, false) });
    });
  }
  return found;
}

// No word that is always there, and a picture or glyph that can stand alone.
const wordless = (c: { parts: Part[] }) => c.parts.some((p) => p.kind === "icon") && !c.parts.some((p) => p.kind === "text" && !p.conditional);

function names(links: Link[]): Set<string> {
  return new Set(links.flatMap(({ name, args }) =>
    name === "when" && args[1] && ts.isArrowFunction(args[1]) && ts.isCallExpression(args[1].body) ? [...names(chain(args[1].body).links)] : [name]));
}

test("every control without words has a name and a tooltip", () => {
  const all = controls().filter(wordless);
  // The check must be looking at something.
  expect(all.length).toBeGreaterThan(25);
  const missing = all.flatMap((c) => {
    const has = names(c.links);
    // A name may also be chained onto a helper's result, so look at the whole helper call.
    const lack = ["accessibility_label", "tooltip"].filter((n) => !has.has(n));
    return lack.length ? [`${c.path}:${c.line} lacks ${lack.join(", ")}`] : [];
  });
  expect(missing).toEqual([]);
});

// A helper such as button(id, svg(..), ..) draws what the caller passes, so its
// callers must hand over the name too.
test("helpers that draw a caller's icon take its name", () => {
  const helpers: [string, string, number][] = [
    ["defaults/mods/terminals-bar/main.js", "iconButton", 4],
    ["defaults/mods/terminals-bar/main.js", "windowButton", 4],
    ["defaults/mods/tabs/main.js", "iconButton", 4],
    ["defaults/mods/workspace-chrome/main.js", "this.button", 4],
  ];
  for (const [path, callee, arity] of helpers) {
    let calls = 0;
    visit(sources.find((s) => s.path === path)!.file, (n) => {
      if (!ts.isCallExpression(n) || n.expression.getText() !== callee) return;
      calls++;
      expect(n.arguments.length, `${path}: ${n.getText().slice(0, 80)}`).toBe(arity);
    });
    expect(calls, `${path} ${callee}`).toBeGreaterThan(0);
  }
});

// A "+" or "✕" set in type is an icon too: it comes from the set instead.
test("no helper is handed a text glyph in place of an icon", () => {
  const found: string[] = [];
  for (const { path, file } of sources) {
    visit(file, (n) => {
      if (!ts.isCallExpression(n) || ["child", "key"].includes(ts.isPropertyAccessExpression(n.expression) ? n.expression.name.text : "")) return;
      for (const a of n.arguments) if (ts.isStringLiteralLike(a) && /^[+\u2212\u2715\u00d7\u2190\u00bb\u26a0]$/.test(a.text)) found.push(`${path}: ${n.getText().slice(0, 60)}`);
    });
  }
  // The default tabs draw Linux's minimize and maximize as type, as they always have.
  expect(found.filter((f) => !f.startsWith('defaults/mods/tabs/main.js: caption('))).toEqual([]);
});

test("an icon nobody guesses does not stand alone", () => {
  const bad = new Set<string>();
  const check = (at: string, name: string) => {
    for (const e of byFile.get(name) ?? []) if (e.guess_alone) bad.add(`${at} ${e.id}`);
  };
  for (const c of controls().filter(wordless)) {
    // A word shown beside it in the wide layout counts: only the narrow one hides it.
    if (c.parts.some((p) => p.kind === "text")) continue;
    visit(c.node, (n) => {
      if (ts.isStringLiteralLike(n) && n.text.endsWith(".svg")) check(`${c.path}:${c.line}`, `defaults/${n.text}`);
    });
  }
  // The sidebar's round buttons take a bare name.
  visit(sources.find((s) => s.path === "defaults/mods/sheet-side/main.js")!.file, (n) => {
    if (!ts.isCallExpression(n) || !["this.button", "this.round"].includes(n.expression.getText())) return;
    for (const s of literals(n.arguments[2])) check("sheet-side/main.js", `defaults/mods/workspace-chrome/${s}.svg`);
  });
  expect([...bad]).toEqual([]);
});

test("on the rail another machine is its name, not a server glyph", () => {
  for (const path of ["defaults/mods/sheet-side/main.js", "defaults/mods/sheet-side/spaces.js", "defaults/mods/spaces/main.js"]) {
    expect(read(path), path).toMatch(/(machine \? div\(\)[^:]*\.child\(machine\)|m \? div\(\)[^:]*\.child\(m\)) : icon/);
  }
});

test("a pane header has one More button that opens the pane menu", () => {
  for (const mod of ["sheet-pane", "pane", "terminals-pane"]) {
    let opened: any;
    const View = load(`defaults/mods/${mod}/main.js`, {
      theme: () => ({}), layoutOptions: () => ({}), layout: () => ({ terminal_menu: "my-menu" }), openOverlay: (spec: unknown) => (opened = spec),
      panes: () => [], props: () => ({}), run: () => {}, home: () => "", pill: () => null, note: () => null, tick: () => {}, watch: () => null,
    }, mod === "terminals-pane" ? "TerminalsPane" : "Pane");
    const more: any = new View().more({}, { pane: "p1", terminal: "t1" }, "Codex");
    const call = (name: string) => more.calls.findLast(([k]: [string]) => k === name)?.[1];
    expect([call("accessibility_label")[0], call("tooltip")[0]], mod).toEqual(["More actions for Codex", "More"]);
    expect(kids(more)[0].args[0], mod).toBe(icon("more"));
    call("on_click")[0]({}, { stop_propagation() {} });
    expect(opened.mod).toBe("my-menu");
    expect(opened.props).toEqual({ tab: "pane", target: { pane: "p1", terminal: "t1" } });
    // Split, zoom and close moved into that menu.
    expect(read(`defaults/mods/${mod}/main.js`), mod).not.toMatch(/"pane\.(split|close)"/);
  }
});

test("every command the palette lists has the drawing of its action", () => {
  const commands = [...read("src/commands.rs").matchAll(/cmd\("([^"]+)",\s*&\[([^\]]*)\]/g)]
    .map(([, name, args]) => ({ name, about: "", args: [...args.matchAll(/(req|opt)\("([^"]+)"/g)].map((a) => ({ name: a[2], required: a[1] === "req" })) }));
  expect(commands.length).toBeGreaterThan(80);
  const { entries, commandIcon } = load("defaults/frame/palette/main.js", {
    commands: () => commands, layouts: () => ["main"], themes: () => [{ name: "graphite", light: false }], settings: () => ({ dark: true }),
    shared: () => "main", window: () => ({}), win: () => ({ platform: "linux" }),
  }, "{ entries, commandIcon }");
  const puzzle = icon("mod-command");
  const listed = entries();
  expect(listed.length).toBeGreaterThan(50);
  expect(listed.filter((e: any) => commandIcon(e.name, e.args) === puzzle).map((e: any) => e.name)).toEqual([]);
  for (const e of listed) expect(byFile.has(`defaults/${commandIcon(e.name, e.args)}`), e.name).toBe(true);
  expect(commandIcon("notes.open")).toBe(puzzle);
});

// ---- sizes

test("icons are 16, 20 or 24", () => {
  const sizes = new Set(["16", "20", "24"]);
  const bad: string[] = [];
  for (const { path, file } of sources) {
    visit(file, (n) => {
      if (!ts.isCallExpression(n) || !ts.isPropertyAccessExpression(n.expression)) return;
      if (!["size", "w", "h"].includes(n.expression.name.text)) return;
      const { head } = chain(n);
      if (!ICON_HEADS.has(head) || n.getText().includes("herdr.png") || n.getText().includes("foot-")) return;
      // A done pill's tick is a mark after the word, 11 as drawn (guide.test.ts).
      if (path.endsWith("/button.js") && n.getText().includes('"tick"')) return;
      // What is missing, in an empty place: 32 as drawn (guide.test.ts).
      if (path.endsWith("/controls.js") && n.getText().endsWith("size(32)")) return;
      // Screenshots and layout previews are pictures, not icons.
      if (head === "image" && /^image\((path|preview)\)/.test(n.getText())) return;
      const value = n.arguments[0].getText();
      const numbers = value.match(/\d+/g) ?? [];
      if (numbers.some((v) => !sizes.has(v))) bad.push(`${path}: ${n.getText().slice(-60)}`);
    });
    visit(file, (n) => {
      if (!ts.isCallExpression(n)) return;
      const callee = n.expression.getText();
      if (callee !== "icon" && callee !== "appIcon") return;
      const size = n.arguments[1];
      if (size && ts.isNumericLiteral(size) && !sizes.has(size.text)) bad.push(`${path}: ${n.getText()}`);
    });
  }
  expect(bad).toEqual([]);
});

// ---- menus: render them and read the rows

type El = { tag: string; args: unknown[]; calls: [string, unknown[]][] };
function el(tag: string, ...args: unknown[]): any {
  const node: El = { tag, args, calls: [] };
  const proxy: any = new Proxy(node, {
    get(target, key: string) {
      if (key in target) return (target as any)[key];
      return (...a: unknown[]) => {
        if (key === "when") { if (a[0]) (a[1] as (e: unknown) => void)(proxy); }
        else target.calls.push([key, a]);
        return proxy;
      };
    },
  });
  return proxy;
}
const kids = (n: any): any[] => n.calls.flatMap(([k, a]: [string, any[]]) => (k === "child" ? [a[0]] : k === "children" ? a[0] : []));
const all = (n: any): any[] => (n && typeof n === "object" ? [n, ...kids(n).flatMap(all)] : []);
const rows = (tree: any, id: RegExp) => all(tree).filter((n) => n.calls.some(([k, a]: [string, any[]]) => k === "id" && id.test(a[0])));
const lead = (row: any) => kids(row)[0];

function load(path: string, names: Record<string, unknown>, result: string) {
  const globals = { settings: () => ({}), Button: { new: (id: string) => el("button").id(id) }, View: class {}, div: () => el("div"), h_flex: () => el("h_flex"), v_flex: () => el("v_flex"), svg: (p: string) => el("svg", p), image: (p: string) => el("image", p), ...names };
  return loadMod(path, result, globals);
}
const icon = (id: string) => byId.get(id)!.file!.replace("defaults/", "");

test("each context menu row starts with the icon of its action", () => {
  let target: any;
  const herd = {
    theme: () => ({}), keys: () => [], window: () => ({}), props: () => target,
    terminals: () => [{ address: "t1", labels: {} }, { address: "t2", parent: "t1", labels: {} }],
    panes: () => [{ pane: "p1" }], agents: () => [], machines: () => [], shared: () => null, reader: () => () => ({ state: null }),
  };
  const Menu = load("defaults/mods/menu/main.js", herd, "Menu");
  const draw = (props: unknown, git: string | null = null) => {
    target = props;
    const menu = Object.assign(new Menu(), { keys: { on: () => false, hold: (items: any[]) => items }, git });
    return rows(menu.render({}), /^menu-item-/).map((row) => [kids(row)[1].calls.find(([k]: [string]) => k === "child")[1][0], kids(lead(row))[0].args[0]]);
  };
  expect(draw({ tab: "pane", target: { pane: "p1", terminal: "t2" } })).toEqual([
    ["Rename pane", icon("rename")],
    ["Split right", icon("split-right")],
    ["Split down", icon("split-down")],
    ["Zoom", icon("zoom")],
    ["Send right-clicks to pane", icon("right-click")],
    ["Send back to t1", icon("send-back")],
    ["Close pane", icon("close")],
  ]);
  expect(draw({ tab: "tab", target: {} })).toEqual([["Rename", icon("rename")], ["New tab", icon("tab")], ["Close", icon("close")]]);
  // The bin is for what deletes files; closing a space ends programs, as a pane's Close.
  expect(draw({ tab: "space", target: {} }, "linked")).toEqual([
    ["Rename", icon("rename")],
    ["New worktree", icon("new-worktree")],
    ["Open worktree", icon("worktree")],
    ["Remove worktree", icon("end-close")],
    ["Close", icon("close")],
  ]);
  expect(draw({ tab: "global" })).toEqual([
    ["New space", icon("space")],
    ["Keybinds", icon("keybar")],
    ...["graphite", "ink", "moss", "atom one dark"].map((name) => [`Theme: ${name}`, icon("look")]),
  ]);
});

test("each sidebar menu row starts with the icon of its action", () => {
  const SidebarMenu = load("defaults/mods/sheet-side/menus.js", {
    keys: () => [], window: () => ({}), props: () => ({}), shared: () => null, spaces: () => [{ id: "s1", active: true }], panes: () => [],
  }, "SidebarMenu");
  const space = Object.assign(Object.create(SidebarMenu.prototype), { options: { space: "s1" }, git: "linked" });
  expect(space.spaceItems().map((i: any) => [i.label, i.icon])).toEqual([
    ["Rename", "pencil"], ["New worktree", "git-branch"], ["Open worktree", "git-branch"], ["Remove worktree", "trash"], ["Color", "palette"], ["Close", "x"],
  ]);
});

// The guide (f10): a filter is an outline like its neighbours; the filled glyph is a state.
test("the picker's chips are outlines, never a state glyph", () => {
  const { FILTERS } = load("defaults/mods/picker/list.js", {}, "{ FILTERS }");
  const files = FILTERS.map(([, , file]: [string, string, string | null]) => file).filter(Boolean);
  expect(files).toEqual([icon("needs-you-filter"), icon("working"), icon("shell")]);
  for (const f of files) expect(read(`defaults/${f}`), f).toContain('fill="none"');
});

// The guide (f18): the panel's title, each file and the commit button carry their icon.
test("Changes draws the diff in its title, a file and a chevron on every file, the branch on Commit", () => {
  const offered = { panels: ["changes"] };
  const Changes = load("defaults/mods/changes/main.js", {
    theme: () => ({ added: "a", removed: "r" }), settings: () => ({ font_size: 14 }), window: () => ({}), props: () => ({}), spaces: () => [], panes: () => [], machines: () => [], focused: () => null,
    shared: () => offered.panels, layoutOptions: () => ({}), Input: { new: () => el("input") }, Scrollbar: { vertical: () => el("scrollbar") },
    v_virtual_list: (_id: string, count: number, _sizes: number[], _key: unknown, draw: any) => el("list").children(draw({ start: 0, end: count })),
    pill: (_t: unknown, id: string, name: string) => el("pill", id, name), segmented: (_t: unknown, _id: string, views: string[][]) => el("segments", ...views.map((view) => view[2])),
  }, "Changes");
  const panel = Object.assign(new Changes(), {
    context: { key: JSON.stringify({ on: null }), pollAt: Infinity }, files: ["a.py", "b.py"].map((path) => ({ path, status: "M", add: 1, del: 1 })),
    diffs: new Map(), folds: new Map([["b.py", false]]), shift: 0, message: "", handle: {}, refreshIfDue() {}, commits: new Map(), failed: new Map(),
  });
  panel.lay();
  const drawn = (n: any) => all(n).filter((e) => e.tag === "svg").map((e) => e.args[0]);
  const tree = panel.render({});
  expect(drawn(tree)[0]).toBe(icon("changes"));
  expect(kids(all(tree).find((e) => e.tag === "list")).map(drawn)).toEqual([[icon("file"), icon("unfold")], [icon("file"), icon("open-row")]]);
  expect(all(tree).find((e) => e.tag === "pill").args).toEqual(["commit", "git-branch"]);
  // With Files to go to as well, the title is the control that goes there.
  offered.panels = ["files", "changes"];
  expect(all(panel.render({})).find((e) => e.tag === "segments").args).toEqual([icon("changes"), "folder"]);
});

test("each New menu row starts with an icon from the map", () => {
  const New = load("defaults/mods/new-menu/main.js", {
    theme: () => ({}), keys: () => [], window: () => ({}), shared: () => null, spaces: () => [{ id: "s1", active: true }], machines: () => [], panes: () => [], props: () => ({}), home: () => "",
  }, "NewMenu");
  const menu = Object.assign(new New(), { agents: [], keys: { on: () => false } });
  const found = rows(menu.render(), /^menu-item-(terminal|tab|space|worktree|worktree-open)$/).map((row) => [kids(lead(row))[0].tag, kids(lead(row))[0].args[0]]);
  expect(found).toEqual([["svg", icon("shell")], ["svg", icon("tab")], ["svg", icon("space")], ["svg", icon("new-worktree")], ["svg", icon("worktree")]]);
});
