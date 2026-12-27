// The state table of the shipped mods: each report gives one state, and each
// state one word, one glyph and one colour, the same in every mod that draws it.
import { expect, test } from "bun:test";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");
const source = read("defaults/mods/sheet-side/reason.js").replace(/^import [\s\S]*?;\n/gm, "").replace(/^export /gm, "");

type El = { tag: string; args: unknown[]; calls: [string, unknown[]][] };
function el(tag: string, ...args: unknown[]): any {
  const node: El = { tag, args, calls: [] };
  const proxy: any = new Proxy(node, {
    get(target, key: string) {
      if (key in target) return (target as any)[key];
      return (...a: unknown[]) => { target.calls.push([key, a]); return proxy; };
    },
  });
  return proxy;
}

const names = ["report", "stateOf", "request", "plain", "STATES", "calls", "hue", "stateMark", "linkOf", "linksOf", "reader", "families", "descendants", "family", "badgeCount", "tabState", "requestIcon", "age", "elapsed"];
const R = new Function("svg", "h_flex", `${source}\nreturn { ${names.join(", ")} };`)((p: string) => el("svg", p), () => el("h_flex"));

const NOW = 10 * 86400000;
const HOUR = 3600000;
const said = (state: string, kind?: string, msg?: string) => ({ address: "t1", state: "live", report: { state, kind, msg }, turn: 1 });
const listed = (status: string, since = NOW - HOUR) => ({ address: "t1", status, since });

// [name, terminal, agents() entry, online] -> [state, word, glyph, colour name]
const TABLE: [string, any, any, boolean, string | null, string?, string?, string?][] = [
  ["asks permission", said("blocked", "permission"), listed("blocked"), true, "permission", "Permission", "shield-filled", "need"],
  ["asks a question", said("blocked", "question"), listed("blocked"), true, "question", "Question", "help-circle-filled", "ask"],
  ["asks to sign in", said("blocked", "auth"), listed("blocked"), true, "signin", "Sign in", "key-filled", "ask"],
  ["blocked, no kind", said("blocked"), listed("blocked"), true, "needs", "Needs you", "user-exclamation-filled", "ask"],
  ["blocked, unknown kind", said("blocked", "consent"), listed("blocked"), true, "needs", "Needs you", "user-exclamation-filled", "ask"],
  ["startup question", { address: "t1", state: "live", records: { startup: { state: "blocked", kind: "question" } } }, undefined, true, "question", "Question", "help-circle-filled", "ask"],
  ["failed", said("error"), listed("blocked"), true, "error", "Error", "alert-circle-filled", "err"],
  ["working", said("working"), listed("working"), true, "working", "Working", "spinner", "work"],
  ["done, not seen", said("done"), listed("done"), true, "done", "Done", "circle-check-filled", "done"],
  ["idle, not seen", said("idle"), listed("done"), true, "done", "Done", "circle-check-filled", "done"],
  ["seen within a day", said("done"), listed("idle"), true, "seen", "Seen", "mail-open", "fg-3"],
  ["seen, a day ago", said("done"), listed("idle", NOW - 25 * HOUR), true, "idle", "Idle", "circle", "idle"],
  ["idle without a turn", { ...said("idle"), turn: 0 }, listed("idle"), true, "idle", "Idle", "circle", "idle"],
  ["machine gone while working", said("working"), listed("working"), false, "offline", "Offline", "wifi-off", "idle"],
  ["machine gone while asking", said("blocked", "permission"), listed("blocked"), false, "offline", "Offline", "wifi-off", "idle"],
  ["no report: a shell", { address: "t1", state: "live", report: null }, undefined, true, null],
  ["no report, machine gone", { address: "t1", state: "live" }, undefined, false, null],
];

for (const [name, t, a, online, state, word, icon, color] of TABLE) test(`${name}: ${word ?? "no state"}`, () => {
  expect(R.stateOf(t, a, online, NOW)).toBe(state);
  if (state === null) return;
  const view = R.STATES[state];
  expect([view.word, view.icon, view.color]).toEqual([word, `mods/workspace-chrome/${icon}.svg`, color]);
  expect(existsSync(join(root, "defaults", view.icon))).toBe(true);
});

test("every state has a word and a shape of its own", () => {
  const views = Object.values(R.STATES) as { word: string; icon: string }[];
  expect(new Set(views.map(v => v.word)).size).toBe(views.length);
  // A refused key and a sign-in are one meaning, the key: both ask the person to log in.
  expect(R.STATES.refused.icon).toBe(R.STATES.signin.icon);
  expect(R.STATES.refused.color).toBe("ask");
  const rest = views.filter(v => v !== R.STATES.refused);
  expect(new Set(rest.map(v => v.icon)).size).toBe(rest.length);
  expect(new Set(rest.map(v => read(`defaults/${v.icon}`).replace(/^[\s\S]*?<svg[^>]*>/, ""))).size).toBe(rest.length);
});

test("an error is never called Needs you", () => {
  for (const kind of [undefined, "permission", "question", "auth", "other"]) {
    expect(R.stateOf(said("error", kind), listed("blocked"), true, NOW)).toBe("error");
  }
});

test("colours come from the theme, with blocked standing in for ask and error", () => {
  const preset = { blocked: "b", working: "w", done: "d", dim: "g" };
  expect(["need", "ask", "err", "work", "done", "idle", "fg-3"].map(n => R.hue(preset, n))).toEqual(["b", "b", "b", "w", "d", "g", "g"]);
  const onyx = { ...preset, ask: "a", error: "e", idle: "i" };
  expect(["need", "ask", "err", "idle"].map(n => R.hue(onyx, n))).toEqual(["b", "a", "e", "i"]);
});

test("a state mark is one glyph and one word in the state's colour, and what is under way turns", () => {
  const t = { blocked: "b", working: "w", done: "d", dim: "g" };
  for (const state of Object.keys(R.STATES)) {
    const mark = R.stateMark(t, state);
    const kids = mark.calls.filter(([k]: [string]) => k === "child").map(([, a]: [string, unknown[]]) => a[0]);
    expect(kids.map((k: any) => (typeof k === "string" ? k : k.tag))).toEqual(["svg", R.STATES[state].word]);
    expect(mark.calls).toContainEqual(["text_color", [R.hue(t, R.STATES[state].color)]]);
    expect(kids[0].calls.some(([k]: [string]) => k === "spin")).toBe(state === "working" || state === "reconnecting");
  }
  expect(R.stateMark(t, null)).toBeNull();
});

test("a machine that can't be reached says why", () => {
  const slots = [{ name: null, layout: "ready" }, { name: "vps", layout: "unavailable" }, { name: "box", layout: "ready" }, { name: "new", layout: "loading" }];
  expect(R.linkOf(null, slots, {})).toBeNull();
  expect(R.linkOf("vps", slots, undefined)).toBe("offline");
  expect(R.linkOf("vps", slots, { vps: "unreachable" })).toBe("offline");
  expect(R.linkOf("vps", slots, { vps: "connecting" })).toBe("reconnecting");
  expect(R.linkOf("vps", slots, { vps: "needs_login" })).toBe("refused");
  // The app's own list is newer than what was last asked.
  expect(R.linkOf("vps", slots, { vps: "connected" })).toBe("offline");
  expect(R.linkOf("box", slots, { box: "unreachable" })).toBeNull();
  expect(R.linkOf("new", slots, {})).toBeNull();
  expect(R.linksOf({ machines: [{ name: "vps", state: "needs_login" }] })).toEqual({ vps: "needs_login" });
});

// The same cases as Herdr's own alerts and questions (src/model.rs).
test("what a program says is cleaned and cut alike in a row and in an alert", () => {
  const cases = JSON.parse(read("scripts/fixtures/plain.json"));
  expect(cases.map((c: any) => [c.why, R.plain(c.text, c.max)])).toEqual(cases.map((c: any) => [c.why, c.shown]));
  // A row, its tooltip and its icon take the request from the one reader.
  const asks = (msg?: string) => R.reader([listed("blocked")], [said("blocked", "permission", msg)], [], {}, NOW)("t1").request;
  expect(asks("Run \u202egpj.exe\u200b\u0007\nmore")).toBe("Run gpj.exe");
  expect([...asks("a".repeat(100_000))]).toHaveLength(240);
  expect([asks(), asks("")]).toEqual(["", ""]);
});

test("a helper that asks shows on its parent, with its request; a finished one does not", () => {
  const terminals = [
    { ...said("done"), address: "p" },
    { ...said("blocked", "permission", "Run rm -rf build\nsecond line"), address: "k", parent: "p" },
    { ...said("done"), address: "d", parent: "p" },
  ];
  const look = R.reader([{ address: "p", status: "done", since: NOW }], terminals, [], {}, NOW);
  expect(look("d").state).toBe("done");
  expect(R.family(look, ["p", "k", "d"])).toMatchObject({ address: "p", state: "permission", request: "Run rm -rf build", place: 1 });
  expect(R.family(look, ["p", "d"])).toMatchObject({ state: "done", place: 4 });
  const busy = R.reader([{ address: "p", status: "idle", since: NOW }], [terminals[0], { ...said("working"), address: "w", parent: "p" }], [], {}, NOW);
  // Read or not, a parent that finished stays where it is while its helper works.
  expect(R.family(busy, ["p", "w"])).toMatchObject({ state: "seen", place: 5 });
  // One at rest for long is work in progress, and its row shows the ring.
  const old = R.reader([{ address: "p", status: "idle", since: NOW - 48 * 3600000 }], [terminals[0], { ...said("working"), address: "w", parent: "p" }], [], {}, NOW);
  expect(R.family(old, ["p", "w"])).toMatchObject({ address: "p", state: "working", place: 6 });
});

test("the badge counts the rows that need you: asks and errors, a family once", () => {
  const terminals = [
    { ...said("blocked", "permission"), address: "a" },
    { ...said("blocked"), address: "a-kid", parent: "a" },
    { ...said("error"), address: "b" },
    { ...said("done"), address: "c" },
    { ...said("working"), address: "d" },
    { ...said("working"), address: "e" },
    { ...said("blocked", "question"), address: "e-kid", parent: "e" },
    { ...said("blocked"), address: "vps/f" },
  ];
  const agents = ["a", "a-kid", "b", "c", "d", "e", "vps/f"].map(address => ({ address, status: "blocked", since: NOW }));
  const look = R.reader(agents, terminals, [{ name: "vps", layout: "unavailable" }], {}, NOW);
  expect(R.badgeCount(agents, terminals, look)).toBe(3);
  expect(R.badgeCount([], [], look)).toBe(0);
});

test("a request gets a glyph only for the verbs the map names", () => {
  expect(["Edit a.py", "run tests", "Read b", "Open the sign-in link", "Trust this folder?", "Editor?"].map(R.requestIcon)).toEqual([
    "mods/workspace-chrome/pencil.svg", "icons/shell.svg", "mods/workspace-chrome/file-text.svg", "mods/workspace-chrome/external-link.svg", null, null,
  ]);
});

test("ages in one unit, running turns to the second", () => {
  expect([0, 40 * 60000, HOUR, 49 * HOUR].map(R.age)).toEqual(["now", "40m", "1h", "2d"]);
  expect([4000, 62000, 192000, HOUR + 2000, -5].map(R.elapsed)).toEqual(["0:04", "1:02", "3:12", "1:00:02", "0:00"]);
});

test("every mod that draws a state carries the same reason.js", () => {
  const first = read("defaults/mods/sheet-side/reason.js");
  const all = ["mods", "frame"].flatMap(dir => readdirSync(join(root, "defaults", dir)).map(mod => `defaults/${dir}/${mod}`));
  const copies = all.filter(dir => existsSync(join(root, dir, "reason.js")));
  // The default layout's surfaces, each of which must have one.
  for (const mod of ["sheet-side", "sheet-tabs", "sheet-pane", "pane", "peek", "picker"]) expect(copies).toContain(`defaults/mods/${mod}`);
  for (const dir of copies) expect(read(`${dir}/reason.js`), dir).toBe(first);
  // The guide for mods gives the ring's own time.
  expect(first.match(/\.spin\((\d+)\)/)![1]).toBe(read("defaults/AGENTS.md").match(/`\.spin\((\d+)\)`/)![1]);
});

test("a tab shows its most urgent news, and nothing for agents at rest", () => {
  const terminals = [
    { ...said("done"), address: "seen" },
    { ...said("working"), address: "work" },
    { ...said("error"), address: "fail" },
    { ...said("done"), address: "done" },
    { ...said("blocked", "question"), address: "kid", parent: "work" },
  ];
  const agents = [{ address: "seen", status: "idle", since: NOW }, { address: "done", status: "done", since: NOW }];
  const look = R.reader(agents, terminals, [], {}, NOW);
  expect(R.tabState(look, terminals, ["seen"])).toBeNull();
  expect(R.tabState(look, terminals, ["seen", "done"])).toBe("done");
  expect(R.tabState(look, terminals, ["done", "fail"])).toBe("error");
  expect(R.tabState(look, terminals, ["done", "work"])).toBe("question");
  expect(R.tabState(look, terminals, [])).toBeNull();
});

test("an agent whose record is not listed yet is read from its status, with no kind", () => {
  const look = R.reader([{ address: "t1", status: "blocked", since: NOW }, { address: "t2", status: "done", since: NOW }], [], [], {}, NOW);
  expect(["t1", "t2", "t3"].map(a => look(a).state)).toEqual(["needs", "done", null]);
});

test("an agent whose record has no state yet is still read from its status", () => {
  const look = R.reader([{ address: "t1", status: "blocked", since: NOW }], [{ address: "t1", state: "live", report: { app: "pi" } }], [], {}, NOW);
  expect(look("t1").state).toBe("needs");
});

test("a turn the person stopped is Idle, and the next one that finishes is Done again", () => {
  const stopped = { ...said("idle"), address: "t1", turn: 4, labels: { "herdr.stopped": "4" } };
  expect(R.stateOf(stopped, listed("done"), true, NOW)).toBe("idle");
  expect(R.stateOf({ ...stopped, turn: 5 }, listed("done"), true, NOW)).toBe("done");
  expect(R.stateOf({ ...stopped, report: { state: "working" } }, listed("working"), true, NOW)).toBe("working");
});
