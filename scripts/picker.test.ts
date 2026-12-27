import { expect, test } from "bun:test";
import { loadMod } from "./mods.ts";

// Exercise the shipped view and its event handlers without a window or a core.
// Size callbacks use physical pixels, while element dimensions use zoomed units.
class Element {
  nodes: Element[] = [];
  calls: Record<string, any[]> = {};
  constructor() {
    const proxy: Element = new Proxy(this, {
      get: (target, key: string) => key in target ? (target as any)[key] : (...args: any[]) => {
        if (key === "child") target.nodes.push(args[0]);
        else if (key === "children") target.nodes.push(...args[0]);
        else if (key === "when") { if (args[0]) args[1](proxy); }
        else target.calls[key] = args;
        return proxy;
      },
    });
    return proxy;
  }
}
const element = () => new Element();
const commands: unknown[][] = [];
let testSpaces: any[] = [];
let testPanes: any[] = [];
let testAgents: any[] = [];
let testTerminals: any[] = [];
let testMachines: any[] = [];
let testLayout: any = null;
let closed = 0;
const values: Record<string, any> = {
  View: class {}, div: element, svg: element, v_flex: element, h_flex: element,
  Input: { new: element }, Button: { new: (id: string) => { const e: any = element(); e.id(id); return e; } }, InputState: { new: () => ({ handlers: {} as Record<string, any>, on(name: string, handler: any) { this.handlers[name] = handler; }, focus() {} }) },
  agents: () => testAgents, spaces: () => testSpaces, terminals: () => testTerminals, panes: () => testPanes, machines: () => testMachines,
  image: element, pill: (_t: unknown, id: string, _icon: string, label: string, action: unknown) => { const e: any = element(); e.id(id); e.on_click(action); e.child(label); return e; },
  window: () => ({ visible: true }), theme: () => ({ raised: "raised" }),
  settings: () => ({ zoom: 1.2 }), props: () => ({}), layout: () => testLayout, shared: (key: string) => (key === "machine.here" ? "studio" : key === "agents.order" ? ["t3", "t1", "t2"] : {}),
  setShared() {}, closeOverlay() { closed++; }, openOverlay() {}, run(...args: unknown[]) { commands.push(args); }, hc() {},
};
const Picker = loadMod("defaults/mods/picker/main.js", "Picker", values);
const cx = { notify() {}, stop_propagation() {}, timer: { after() {}, every() {} }, focus_handle() {}, spawn() {} };
function picker(machines = 12) {
  testSpaces = [];
  testPanes = [];
  testAgents = [];
  testTerminals = [];
  closed = 0;
  const view = new Picker();
  view.init({}, cx);
  view.machines = Array.from({ length: machines }, (_, i) => `machine-${i}`);
  return view;
}
function find(root: Element, id: string): Element {
  if (root?.calls?.id?.[0] === id) return root;
  for (const child of root?.nodes ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return undefined as any;
}
function measure(view: any, height: number) {
  const list = find(view.render(), "pk-list");
  expect(list).toBeDefined();
  list.calls.on_size_change[0]({ width: 500, height: height * 1.2 }, cx);
}

test("picker reveals keyboard selection in its measured, constrained list", () => {
  for (const [machines, height] of [[20, 144], [0, 48]]) {
    const view = picker(machines);
    measure(view, height);
    let tree = view.render();
    tree.calls.on_key_down[0]({ key: "up" }, cx);
    tree = view.render();
    const selected = find(tree, machines ? `pk-space-machine-${machines - 1}` : "pk-space-here");
    expect(selected.calls.top[0]).toBe(height - 32);
    expect(selected.calls.bottom[0]).toBe(0);
    const list = find(tree, "pk-list");
    expect(list.calls.h[0]).toBeLessThanOrEqual(460);
    list.calls.on_scroll_wheel?.[0]({ delta: { y: -1000 } }, cx);
    expect(find(view.render(), selected.calls.id[0])).toBeDefined();
    tree.calls.on_key_down[0]({ key: "down" }, cx);
    const first = find(view.render(), "pk-actions");
    expect(first.calls.top[0]).toBeGreaterThanOrEqual(0);
    expect(first.calls.bottom[0]).toBeGreaterThanOrEqual(0);
  }
});

test("picker space choices explicitly target this computer or the selected machine", () => {
  const view = picker();
  commands.length = 0;
  view.go({ kind: "space", machine: null });
  view.go({ kind: "space", machine: "cloud" });
  expect(commands).toEqual([
    ["space.new", { machine: "" }],
    ["space.new", { machine: "cloud" }],
  ]);
});

// Three agents and a shell in two spaces; the first agent has a helper.
function scene() {
  const view = picker(0);
  const claude = { agent: true, key: "claude", name: "Claude Code", icon: "icons/claude.svg", tint: false };
  const shell = { agent: false, key: "shell", name: "zsh", icon: "icons/shell.svg", tint: true };
  testSpaces = [
    { id: "a", name: "lumen-api", tabs: [{ id: "t-work", name: "jitter" }, { id: "t-ask", name: "flaky" }] },
    { id: "b", name: "tidepool", machine: "vps", tabs: [{ id: "t-done", name: "compaction" }, { id: "t-sh", name: "shell" }] },
  ];
  const pane = (tab: string, terminal: string, program: any, title: string) => ({ tab, terminal, program, title, name: null });
  testPanes = [pane("t-work", "w", claude, "Add retry jitter"), pane("t-ask", "q", claude, "Flaky test"),
    pane("t-done", "d", claude, "Speed up compaction"), pane("t-sh", "s", shell, "zsh")];
  const term = (address: string, state: string | null, extra = {}) => ({ address, state: "live", turn: 1, report: state ? { state, kind: "permission" } : null, ...extra });
  testTerminals = [term("w", "working"), term("q", "blocked"), term("d", "done"), term("s", null),
    term("k", "working", { parent: "d", name: "Integration tests", program: claude })];
  const now = Date.now();
  testAgents = [{ address: "w", status: "working", since: now - 62000 }, { address: "q", status: "blocked", since: now - 900000 }, { address: "d", status: "done", since: now - 5000 }];
  return view;
}
const ids = (tree: Element) => find(tree, "pk-list").nodes.map((n) => n.calls.id?.[0]);
const texts = (root: any): string[] => typeof root === "string" ? [root] : (root?.nodes ?? []).flatMap(texts);

test("picker lists the agent that asks first, then by recency, helpers under their agent", () => {
  const view = scene();
  const tree = view.render();
  expect(ids(tree)).toEqual(["pk-t-ask", "pk-t-done", "pk-t-done-k", "pk-t-work", "pk-t-sh", "pk-actions", "pk-space-here"]);
  const asking = texts(find(tree, "pk-t-ask"));
  expect(asking).toEqual(["Flaky test", "Permission", "studio", "lumen-api"]);
  expect(texts(find(tree, "pk-t-work"))).toContain("1:02");
  expect(texts(find(tree, "pk-t-done"))).toContain("vps");
  expect(find(tree, "pk-t-ask").calls.bg).toEqual(["raised"]);
  commands.length = 0;
  view.input.handlers.submit({}, cx);
  expect(commands).toEqual([["agent.focus", { terminal: "q" }]]);
  expect(closed).toBe(1);
});

test("the list is in the sidebar's order: by what a state asks, one that was looked at after Done, a pinned one first", () => {
  const view = picker(0);
  const claude = { agent: true, key: "claude", name: "Claude Code" }, now = Date.now();
  // The longest ago what comes first: only the state decides.
  const rows: [string, any, any][] = [
    ["idle", { report: { state: "idle" }, turn: 0 }, { status: "idle" }], ["seen", { report: { state: "idle" } }, { status: "idle" }],
    ["working", { report: { state: "working" } }, { status: "working" }], ["done", { report: { state: "done" } }, { status: "done" }],
    ["error", { report: { state: "error" } }, { status: "blocked" }], ["asks", { report: { state: "blocked" } }, { status: "blocked" }],
  ];
  testSpaces = [{ id: "a", name: "api", tabs: [{ id: "shell", name: "shell" }, ...rows.map(([id]) => ({ id, name: id }))] }];
  testPanes = [{ tab: "shell", terminal: "shell", program: { name: "zsh" } }, ...rows.map(([id]) => ({ tab: id, terminal: id, program: claude, title: id }))];
  testTerminals = [{ address: "shell", state: "live", created_ms: now }, ...rows.map(([address, own]) => ({ address, state: "live", turn: 1, ...own }))];
  testAgents = rows.map(([address, , own], i) => ({ address, since: now - (i + 1) * 60000, ...own }));
  const order = () => ids(view.render()).slice(0, 7);
  expect(order()).toEqual(["pk-asks", "pk-error", "pk-done", "pk-seen", "pk-working", "pk-idle", "pk-shell"]);
  testAgents[0].pinned = true;
  expect(order()[0]).toBe("pk-idle");
});

test("picker calls an agent what its row and header do", () => {
  const view = scene();
  // The shared rule keeps an emoji a title starts with; a status mark goes.
  testPanes[1].title = "\u2733 Flaky test";
  testPanes[0].title = "\u{1F680} Ship it";
  const name = (id: string) => texts(find(view.render(), id))[0];
  expect([name("pk-t-ask"), name("pk-t-work")]).toEqual(["Flaky test", "\u{1F680} Ship it"]);
});

test("picker chips narrow to those that need you, work or are shells, each a button", () => {
  const view = scene();
  let tree = view.render();
  find(tree, "pk-chip-1").calls.on_click[0]({}, cx);
  expect(ids(view.render())).toEqual(["pk-t-ask"]);
  find(view.render(), "pk-chip-2").calls.on_click[0]({}, cx);
  // A finished agent whose helper still works is work in progress.
  expect(ids(view.render())).toEqual(["pk-t-done", "pk-t-done-k", "pk-t-work"]);
  find(view.render(), "pk-chip-3").calls.on_click[0]({}, cx);
  tree = view.render();
  expect(ids(tree)).toEqual(["pk-t-sh"]);
  commands.length = 0;
  find(tree, "pk-t-sh").calls.on_click[0]({}, cx);
  expect(commands).toEqual([["tab.select", { id: "t-sh" }], ["pane.focus", { terminal: "s" }]]);
});

test("picker search matches names, projects, machines and state words", () => {
  const view = scene();
  view.render();
  for (const [query, expected] of [
    ["tidepool", ["pk-t-done", "pk-t-done-k", "pk-t-sh"]], ["integration", ["pk-t-done", "pk-t-done-k"]],
    ["permission", ["pk-t-ask"]], ["vps", ["pk-t-done", "pk-t-done-k", "pk-t-sh"]],
  ] as [string, string[]][]) {
    view.input.value = () => query;
    view.input.handlers.change({}, cx);
    const tree = view.render();
    expect(ids(tree), query).toEqual(expected);
    expect(find(tree, `${expected[0]}`).calls.bg).toEqual(["raised"]);
  }
});

test("picker with no results says so and offers the way back", () => {
  const view = scene();
  view.input.set_value = () => {};
  view.input.value = () => "zebra";
  view.input.handlers.change({}, cx);
  let tree = view.render();
  expect(ids(tree)).toEqual(["pk-empty"]);
  expect(texts(tree)).toEqual(expect.arrayContaining(["No results", 'Nothing matches "zebra".']));
  // Enter and the arrows have nothing to act on.
  commands.length = 0;
  tree.calls.on_key_down[0]({ key: "down" }, cx);
  view.input.handlers.submit({}, cx);
  expect(commands).toEqual([]);
  expect(closed).toBe(0);
  find(view.render(), "pk-clear").calls.on_click[0]({}, cx);
  tree = view.render();
  expect(ids(tree)[0]).toBe("pk-t-ask");
});

test("picker preserves small pixel touchpad deltas", () => {
  const view = picker(20);
  const list = find(view.render(), "pk-list");
  for (const delta of [-1, -3.9, -4]) {
    view.scroll = 0;
    list.calls.on_scroll_wheel[0]({ delta: { y: delta } }, cx);
    expect(view.scroll).toBe(-delta);
  }
});

test("the highlight and Enter stay on the agent that was drawn when the list sorts itself again", () => {
  const view = scene();
  const down = () => view.render().calls.on_key_down[0]({ key: "down", modifiers: {} }, cx);
  down(); // Speed up compaction
  view.render();
  // "Add retry jitter" now asks too, and moves above it.
  testTerminals[0] = { ...testTerminals[0], report: { state: "blocked", kind: "permission" } };
  testAgents[0] = { ...testAgents[0], status: "blocked", since: Date.now() };
  commands.length = 0;
  view.input.handlers.submit({}, cx);
  expect(commands).toEqual([["agent.focus", { terminal: "d" }]]);
  const tree = view.render();
  expect(ids(tree).indexOf("pk-t-done")).toBe(2);
  expect(find(tree, "pk-t-done").calls.bg).toEqual(["raised"]);
  // Its tab is gone before the list is drawn again: Enter goes nowhere.
  testSpaces[1].tabs = testSpaces[1].tabs.filter((tab: any) => tab.id !== "t-done");
  testPanes = testPanes.filter((pane) => pane.tab !== "t-done");
  commands.length = 0;
  view.input.handlers.submit({}, cx);
  expect(commands).toEqual([]);
});

test("the list is as tall as whole rows, so none is cut in half", () => {
  const view = scene();
  // Twelve more tabs: more than fits.
  testSpaces[0].tabs.push(...Array.from({ length: 12 }, (_, i) => ({ id: `n${i}`, name: `tab ${i}` })));
  testPanes.push(...Array.from({ length: 12 }, (_, i) => ({ tab: `n${i}`, terminal: `n${i}`, program: null, title: "", name: null })));
  const list = find(view.render(), "pk-list");
  const height = list.calls.h[0];
  expect(height).toBeLessThanOrEqual(460);
  const drawn = list.nodes.map((n) => n.calls.top[0]).filter((top) => top < height);
  expect(Math.max(...drawn) + 57.5).toBe(height);
});

test("a shell and an agent that was looked at stand back in grey with their age", () => {
  const view = scene();
  testTerminals[3].created_ms = Date.now() - 3600_000;
  const row = (id: string) => find(view.render(), id).nodes[0];
  // Called what the sidebar and its header call it, not its tab ("shell").
  expect(texts(row("pk-t-sh"))).toEqual(["zsh", "1h"]);
  expect(row("pk-t-sh").nodes[1].calls.font_medium).toBeUndefined();
  expect(row("pk-t-ask").nodes[1].calls.font_medium).toBeDefined();
});

test("a machine that went away while the list is open is not offered for a space", () => {
  const view = picker(2);
  const spacesOf = () => view.rows().filter((r: any) => r.kind === "space").map((r: any) => r.machine);
  expect(spacesOf()).toEqual([null, "machine-0", "machine-1"]);
  testMachines = [{ name: "machine-1", layout: "unavailable" }];
  try { expect(spacesOf()).toEqual([null, "machine-0"]); } finally { testMachines = []; }
});

test("no key in Search ends anything", () => {
  const view = scene();
  commands.length = 0;
  for (const key of ["d", "w", "x", "k", "delete", "backspace"]) {
    view.render().calls.on_key_down[0]({ key, modifiers: { control: true } }, cx);
  }
  expect(commands).toEqual([]);
  expect(closed).toBe(0);
});

test("agents that are alike stand in the sidebar's order while it is on screen, else the last to change first", () => {
  const view = picker(0);
  const ids = ["t1", "t2", "t3", "t4"], now = Date.now();
  testSpaces = [{ id: "s1", name: "tide", machine: null, tabs: ids.map((id) => ({ id: `c-${id}`, name: id, named: true })) }];
  testPanes = ids.map((id) => ({ pane: `p-${id}`, tab: `c-${id}`, terminal: id, name: id, program: { name: "Codex", agent: true } }));
  testTerminals = ids.map((id) => ({ address: id, state: "live", turn: 1, labels: {}, report: { state: id === "t4" ? "error" : "blocked", kind: "question" } }));
  testAgents = ids.map((id, i) => ({ address: id, status: "blocked", since: now - i * 1000 }));
  const order = () => view.rows().filter((r: any) => r.kind === "term").map((r: any) => r.address);
  expect(order()).toEqual(["t1", "t2", "t3", "t4"]);
  const side = { id: "sidebar", hidden: false, children: [{ content: { mod: "sheet-side", props: { part: "agents" } } }] };
  testLayout = { children: [side] };
  try {
    // What they ask still comes first: one that failed stays behind them.
    expect(order()).toEqual(["t3", "t1", "t2", "t4"]);
    side.hidden = true;
    expect(order()).toEqual(["t1", "t2", "t3", "t4"]);
  } finally { testLayout = null; }
});
