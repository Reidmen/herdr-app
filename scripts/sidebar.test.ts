// The default sidebar's agent list, drawn from the shipped source: order,
// shelves and their counts, the open agent, helpers, pins and what a row holds.
import { expect, test } from "bun:test";
import { loadMod } from "./mods.ts";

type Node = { tag: string; args: unknown[]; nid?: string; calls: [string, any[]][]; kids: any[] };
function el(tag: string, ...args: unknown[]): any {
  const node: Node = { tag, args, nid: undefined, calls: [], kids: [] };
  const proxy: any = new Proxy(node, {
    get(target, key: string) {
      if (key in target) return (target as any)[key];
      return (...a: any[]) => {
        if (key === "when") { if (a[0]) a[1](proxy); return proxy; }
        if (key === "id") target.nid = a[0];
        if (key === "child") target.kids.push(a[0]);
        if (key === "children") target.kids.push(...a[0]);
        target.calls.push([key, a]);
        return proxy;
      };
    },
  });
  return proxy;
}
const all = (n: any): any[] => (n && typeof n === "object" ? [n, ...n.kids.flatMap(all)] : []);
const texts = (n: any): string[] => (typeof n === "string" ? [n] : n?.kids?.flatMap(texts) ?? []);
const call = (n: any, name: string) => n.calls.find(([k]: [string]) => k === name)?.[1];

const NOW = Date.now();
const HOUR = 3600000;
type Agent = { key: string; state: string; kind?: string; msg?: string; seen?: boolean; old?: boolean; parent?: string; pane?: boolean; pinned?: boolean; machine?: string };

function scene(spec: Agent[], { focused = "", stored = {} as Record<string, string>, width = 268, down = [] as string[], helpers = "show", sent = {} as Record<string, { at: number; turn: number }>, here = "", shells = [] as string[], height = 0 } = {}) {
  const program = { name: "Claude Code", key: "claude", agent: true, icon: "icons/claude.svg", tint: true };
  const terminals = spec.map(a => ({
    address: a.key, parent: a.parent ?? null, state: "live", program, labels: {}, turn: a.state === "idle" && !a.seen ? 0 : 1,
    report: { state: a.state, kind: a.kind, msg: a.msg }, name: a.key,
  }));
  const agents = spec.filter(a => a.pane !== false).map((a, i) => ({
    address: a.key, pane: `p-${a.key}`, tab: `tab-${a.key}`, space: "s", space_name: "lumen", program, title: a.key, pane_name: a.key, seq: spec.length - i,
    status: a.state === "working" ? "working" : a.state === "blocked" || a.state === "error" ? "blocked" : a.seen ? "idle" : a.state === "done" ? "done" : "idle",
    since: NOW - (a.old ? 30 * HOUR : 40 * 60000), pinned: a.pinned, focused: a.key === focused,
  }));
  const storage = new Map(Object.entries(stored));
  const orders: string[][] = [];
  const opened: any[] = [], reveals: number[] = [];
  const globals = {
    div: () => el("div"), h_flex: () => el("h_flex"), v_flex: () => el("v_flex"), svg: (p: string) => el("svg", p), image: (p: string) => el("image", p),
    agents: () => agents, terminals: () => terminals,
    panes: () => [...agents.map(a => ({ tab: a.tab, pane: a.pane, terminal: a.address, program, title: a.title })),
      ...shells.map(name => ({ tab: "tab-shells", pane: `p-${name}`, terminal: name, program: { name, shell: true, icon: "icons/shell.svg", tint: true }, title: "", name: null }))],
    spaces: () => [{ id: "s", name: "lumen", tabs: [...agents.map(a => ({ id: a.tab, name: "1", named: false })), { id: "tab-shells", name: "1" }] }],
    machines: () => [{ name: null, layout: "ready" }, ...down.map(name => ({ name, layout: "unavailable" }))],
    focused: () => null, shared: (key: string) => (key === "esc.sent" ? sent : key === "machine.here" ? here : null), layoutOptions: () => ({ helpers }), settings: () => ({}),
    setAgentOrder: (order: string[]) => orders.push(order), run() {}, hc() {}, window: () => ({ visible: true }),
    openOverlay: (o: unknown) => opened.push(o), ScrollHandle: { new: () => ({ scroll_to_item: (i: number) => reveals.push(i) }) },
    localStorage: { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => storage.set(k, v) },
  };
  const AgentList = loadMod("defaults/mods/sheet-side/agents.js", "AgentList", globals);
  terminals.push(...shells.map(name => ({ address: name, parent: null, state: "live", program: null as any, labels: {}, turn: 0, report: null as any, name, created_ms: NOW - HOUR })));
  const list = new AgentList({ timer: { every() {} } }, false);
  if (height) list.height = height;
  // The rows in the order they are read, whichever part of the list they are in.
  const flat = (n: any): any[] => (/^(agent|helper|enter)-/.test(n?.nid ?? "") ? [n] : n?.kids?.flatMap(flat) ?? []);
  const theme = { selected: "sel" };
  const draw = (rail = false) => (rail || width < 160 ? list.rail(theme) : flat(list.drawList(theme)));
  // A row just dropped from a shelf sits in the box that moves it.
  const names = (rows: any[]) => rows.map(r => (r.nid?.startsWith("enter-") ? r.kids[0] : r).nid).filter(Boolean);
  // One agent's next report, in the same list.
  const become = (key: string, state: string) => {
    terminals.find(k => k.address === key)!.report = { state, kind: "permission", msg: undefined };
    const a = agents.find(a => a.address === key);
    if (a) a.status = state;
  };
  // Another agent is on screen, or none.
  const look = (key: string) => agents.forEach(a => (a.focused = a.address === key));
  return { list, draw, names, storage, orders, opened, reveals, down, become, look };
}

const EVERY: Agent[] = [
  { key: "idle", state: "idle", old: true, seen: true },
  { key: "work", state: "working" },
  { key: "seen", state: "done", seen: true },
  { key: "done", state: "done" },
  { key: "vps/gone", state: "working" },
  { key: "fail", state: "error" },
  { key: "ask", state: "blocked", kind: "permission", msg: "Edit test_retry.py\nmore" },
];

test("what needs you comes first with no title, then done, then seen, then the closed shelves", () => {
  const { draw, names, orders } = scene(EVERY, { down: ["vps"] });
  const rows = draw();
  expect(names(rows)).toEqual(["agent-ask", "agent-fail", "agent-vps/gone", "agent-done", "agent-seen", "agent-shelf-working", "agent-shelf-idle"]);
  expect(rows[0].nid).toBe("agent-ask");
  expect(orders[0]).toEqual(["ask", "fail", "vps/gone", "done", "seen", "work", "idle"]);
});

test("a shelf shows its word and count, starts closed, opens and stays open", () => {
  const spec = [{ key: "a", state: "working" }, { key: "b", state: "working" }, { key: "c", state: "idle" }];
  const first = scene(spec);
  const closed = first.draw();
  expect(first.names(closed)).toEqual(["agent-shelf-working", "agent-shelf-idle"]);
  expect(closed.filter((r: any) => r.nid).map(texts)).toEqual([["Working", "2"], ["Idle", "1"]]);
  call(closed.find((r: any) => r.nid === "agent-shelf-working"), "on_click")[0]({}, { notify() {} });
  expect(first.names(first.draw())).toEqual(["agent-shelf-working", "agent-a", "agent-b", "agent-shelf-idle"]);
  const again = scene(spec, { stored: { "shelf.working": "true" } });
  expect(again.names(again.draw())).toContain("agent-b");
});

test("a closed shelf still shows the agent that is open on screen", () => {
  const { draw, names } = scene([{ key: "a", state: "working" }, { key: "b", state: "working" }], { focused: "b" });
  const rows = draw();
  expect(names(rows)).toEqual(["agent-shelf-working", "agent-b", "agent-shelf-idle"]);
  expect(call(rows[1], "bg")).toEqual(["sel"]);
});

test("an agent that waits, or whose helper waits, is never inside a shelf", () => {
  const { draw, names } = scene([
    { key: "parent", state: "working" },
    { key: "kid", state: "blocked", kind: "question", msg: "Which one?", parent: "parent", pane: false },
    { key: "rest", state: "idle", old: true, seen: true },
    { key: "helper", state: "error", parent: "rest", pane: false },
  ]);
  const rows = draw();
  expect(names(rows).slice(names(rows).findIndex((id: string) => id.includes("shelf")))).toEqual(["agent-shelf-idle"]);
  const parent = rows.find((r: any) => r.nid === "agent-parent");
  expect(texts(parent)).toEqual(["parent", "Question", "This computer", "lumen", "Which one?"]);
  expect(texts(rows.find((r: any) => r.nid === "agent-rest"))).toContain("Error");
});

test("a row holds its name, state, place and request, and nothing else", () => {
  const { draw } = scene(EVERY, { down: ["vps"] });
  const row = (id: string) => draw().find((r: any) => r.nid === `agent-${id}`);
  expect(texts(row("ask"))).toEqual(["ask", "Permission", "This computer", "lumen", "Edit test_retry.py"]);
  expect(texts(row("fail"))).toEqual(["fail", "Error", "This computer", "lumen"]);
  expect(texts(row("seen"))).toEqual(["seen", "40m", "This computer", "lumen"]);
  expect(texts(row("vps/gone"))).toEqual(["vps/gone", "Offline", "vps", "lumen"]);
  // The mark, the state's glyph, the machine's glyph and the request's glyph.
  expect(all(row("ask")).filter(n => n.tag === "svg" || n.tag === "image").map(n => n.args[0].split("/").at(-1)))
    .toEqual(["claude.svg", "shield-filled.svg", "monitor.svg", "pencil.svg"]);
  // The machine is always named, by its own name once it is known.
  expect(texts(scene([{ key: "a", state: "done" }], { here: "studio" }).draw()[0])).toEqual(["a", "Done", "studio", "lumen"]);
});

test("a working row counts its turn", () => {
  const { draw } = scene([{ key: "a", state: "working" }], { stored: { "shelf.working": "true" } });
  expect(texts(draw().find((r: any) => r.nid === "agent-a"))).toContain("40:00");
});

test("pinned agents stay on top and out of the shelves", () => {
  const { draw, names, orders } = scene([{ key: "ask", state: "blocked" }, { key: "pin", state: "working", pinned: true }, { key: "w", state: "working" }]);
  expect(names(draw())).toEqual(["agent-pin", "agent-ask", "agent-shelf-working", "agent-shelf-idle"]);
  expect(orders[0]).toEqual(["pin", "ask", "w"]);
});

test("helpers sit under a line that counts them, and can be folded", () => {
  const spec = [{ key: "p", state: "done" }, { key: "k1", state: "working", parent: "p", pane: false }, { key: "k2", state: "done", parent: "p", pane: false }];
  const { draw, names } = scene(spec);
  const rows = draw();
  expect(names(rows)).toEqual(["agent-p", "helper-fold-p", "helper-p-k1", "helper-p-k2", "agent-shelf-idle"]);
  expect(texts(rows[1])).toEqual(["Helpers", "2"]);
  expect(texts(rows[2])).toEqual(["k1", "Working"]);
  expect(texts(rows[3])).toEqual(["k2", "Done"]);
});

test("the rail shows each mark with its state's glyph, in the list's order", () => {
  const { draw, names } = scene(EVERY, { down: ["vps"] });
  const cells = draw(true);
  expect(cells.map((c: any) => names(all(c)).find((id: string) => id.startsWith("agent-"))))
    .toEqual(["agent-ask", "agent-fail", "agent-vps/gone", "agent-done", "agent-seen", "agent-work", "agent-idle"]);
  const glyphs = (i: number) => all(cells[i]).filter(n => n.tag === "svg").map(n => n.args[0].split("/").at(-1));
  expect(glyphs(0)).toEqual(["claude.svg", "shield-filled.svg"]);
  expect(glyphs(4)).toEqual(["claude.svg"]);
});

test("the rail's open agent keeps the row's ground, and a tooltip leads with the agent's name", () => {
  const { draw } = scene([{ key: "Booking sheet", state: "blocked", kind: "auth" }, { key: "Port parser", state: "working" }], { focused: "Port parser" });
  const cells = draw(true).flatMap((c: any) => all(c)).filter((n: any) => n.nid?.startsWith("agent-"));
  const said = (n: any, name: string) => n.calls.find(([k]: [string]) => k === name)?.[1][0];
  expect(cells.map((c: any) => said(c, "tooltip"))).toEqual(["Booking sheet · Sign in · lumen", "Port parser · Working · lumen"]);
  expect(cells.map((c: any) => said(c, "bg"))).toEqual([undefined, "sel"]);
});

test("errors are not asks: what calls is named on its own row, and nothing heads the rows", () => {
  const { draw, names } = scene(EVERY, { down: ["vps"] });
  const rows = draw();
  expect(names(rows)[0]).toBe("agent-ask");
  expect(rows.flatMap(texts)).not.toContain("Needs you");
  expect([texts(rows[0]), texts(rows[1])].map(row => row[1])).toEqual(["Permission", "Error"]);
});

test("a row keeps the turn's time after the Esc its menu sent: the pane says the rest", () => {
  for (const ago of [100, 5000]) {
    const s = scene([{ key: "a", state: "working" }], { sent: { a: { at: Date.now() - ago, turn: 1 } }, stored: { "shelf.working": "true" } });
    expect(texts(s.draw().find((r: any) => r.nid === "agent-a"))).toEqual(["a", "40:00", "This computer", "lumen"]);
  }
});

// A row's menu over one agent, as reason.js reads it.
function rowMenu({ state = "working", layout = "ready", hc = async (_args: string[]): Promise<{ code: number }> => ({ code: 0 }) } = {}) {
  const ran: unknown[][] = [], closed: unknown[] = [], store: Record<string, any> = {};
  let redraws = 0;
  const tasks: Promise<void>[] = [];
  const cx = { focus_handle: () => ({ focus() {} }), notify: () => redraws++, stop_propagation() {}, spawn: (fn: any) => tasks.push(fn(cx)), sleep: async () => {} } as any;
  const names = {
    div: () => el("div"), h_flex: () => el("h_flex"), v_flex: () => el("v_flex"), svg: (p: string) => el("svg", p),
    agents: () => [{ address: "vps/t1", status: "working" }], terminals: () => [{ address: "vps/t1", turn: 3, report: { state } }],
    machines: () => [{ name: "vps", layout }], props: () => ({ overlay: "o" }), closeOverlay: (id: unknown) => closed.push(id), hc, settings: () => ({}), keys: () => [], window: () => ({}),
    run: (...a: unknown[]) => ran.push(a), shared: (k: string) => store[k], setShared: (k: string, v: unknown) => (store[k] = v),
  };
  const Menu = loadMod("defaults/mods/sheet-side/menus.js", "SidebarMenu", names);
  const menu = new Menu({ menu: "agent", agent: "vps/t1" }, cx);
  const rows = () => all(menu.render({ error: "red", foreground: "ink" })).filter(n => /^menu-item-/.test(n.nid ?? ""));
  const press = async (label: string) => {
    call(rows().find(r => texts(r)[0] === label), "on_click")[0]({}, cx);
    await Promise.all(tasks.splice(0));
  };
  return { rows, press, labels: () => rows().map(r => texts(r)[0]), ran, closed, store, redraws: () => redraws };
}

test("the row menu's Send Esc sends the key once and records its turn for the row and the header", async () => {
  const asked: string[][] = [];
  const m = rowMenu({ hc: async args => { asked.push(args); return { code: 0 }; } });
  await m.press("Send Esc");
  expect([asked, m.ran]).toEqual([[["keys", "vps/t1", "esc"]], []]);
  expect(m.store["esc.sent"]).toEqual({ "vps/t1": { at: expect.any(Number), turn: 3 } });
});

test("Send Esc is offered only for an agent that works and can be reached, in a menu as high as its rows", () => {
  expect(rowMenu().labels()).toEqual(["Pin", "Mark read", "Send Esc"]);
  expect(rowMenu({ layout: "unavailable" }).labels()).toEqual(["Pin", "Mark read"]);
  expect(rowMenu({ state: "blocked" }).labels()).toEqual(["Pin", "Mark read"]);
  // A menu is as wide and as high as what is in it: nobody measures it by hand.
  const { draw, opened } = scene([{ key: "vps/a", state: "working" }], { stored: { "shelf.working": "true" } });
  call(draw().find((r: any) => r.nid === "agent-vps/a"), "on_mouse_down")[1]();
  expect([opened[0].width, opened[0].height]).toEqual([0, undefined]);
});

test("Mark read writes the turn that was looked at and closes; a write that failed says so where it was pressed", async () => {
  const asked: string[][] = [];
  const fine = rowMenu({ hc: async args => { asked.push(args); return { code: 0 }; } });
  await fine.press("Mark read");
  expect(asked).toEqual([["label", "vps/t1", "herdr.seen=3"]]);
  expect(fine.closed).toEqual(["o"]);
  for (const hc of [async () => ({ code: 1 }), async () => { throw new Error("no core"); }]) {
    let answer: () => Promise<{ code: number }> = hc;
    const m = rowMenu({ hc: () => answer() });
    await m.press("Mark read");
    expect(m.closed).toEqual([]);
    expect(m.redraws()).toBeGreaterThan(0);
    const row = m.rows()[1];
    expect([texts(row)[0], call(row, "text_color")[0]]).toEqual(["Not marked. Try again", "red"]);
    answer = async () => ({ code: 0 });
    await m.press("Not marked. Try again");
    expect(m.closed).toEqual(["o"]);
  }
});

test("a row never says Stopped in place of a state that calls, its helper's too, nor Still working while away", () => {
  const down: string[] = [];
  const s = scene([{ key: "vps/a", state: "idle" }], { down, sent: { "vps/a": { at: Date.now() - 4000, turn: 1 } }, stored: { "shelf.working": "true", "shelf.idle": "true" } });
  const row = () => texts(s.draw().find((r: any) => r.nid === "agent-vps/a"));
  s.become("vps/a", "working");
  expect(row()).not.toContain("Still working");
  s.down.push("vps");
  expect(row()).toContain("Offline");
  s.down.pop();
  s.become("vps/a", "idle");
  expect(row()).not.toContain("Stopped");
  s.become("vps/a", "blocked");
  expect(row()).toContain("Permission");
  const asks = scene([{ key: "p", state: "idle" }, { key: "k", state: "blocked", kind: "question", parent: "p", pane: false }],
    { sent: { p: { at: Date.now() - 1000, turn: 0 } } });
  const parent = texts(asks.draw().find((r: any) => r.nid === "agent-p"));
  expect(parent).toContain("Question");
  expect(parent).not.toContain("Stopped");
});

test("helpers that ask or failed can't be folded away, by choice or by the layout", () => {
  for (const state of ["blocked", "error"]) {
    const spec: Agent[] = [{ key: "p", state: "working" }, { key: "k", state, kind: "question", parent: "p", pane: false }];
    const s = scene(spec, { helpers: "folded", stored: { "helpers.folded": '{"p":true}' } });
    const rows = s.draw();
    expect(s.names(rows), state).toContain("helper-p-k");
    // Nor is there anything to press that would fold it.
    const line = rows.flatMap(all).find((n: any) => n.nid === "helper-fold-p");
    expect(call(line, "on_click"), state).toBeUndefined();
    // Once it no longer calls, the choice holds again.
    s.become("k", "working");
    expect(s.names(s.draw()), state).not.toContain("helper-p-k");
  }
});

test("right-click opens the row's menu", () => {
  const { draw, opened } = scene([{ key: "a", state: "working" }], { stored: { "shelf.working": "true" } });
  call(draw().find((r: any) => r.nid === "agent-a"), "on_mouse_down")[1]();
  expect(opened[0]).toMatchObject({ mod: "sheet-side", kind: "popup", props: { menu: "agent", agent: "a" } });
});

// Every element of the list, by where it is.
const part = (tree: any, id: string) => all(tree).find((n: any) => n.nid === id);
const under = (n: any, prefix: string) => all(n).filter((k: any) => k.nid?.startsWith(prefix)).map((k: any) => k.nid);

test("only the rows scroll; the shelves are after them, never inside", () => {
  const many = Array.from({ length: 60 }, (_, i): Agent => ({ key: `a${i}`, state: i < 40 ? "done" : "working" }));
  const { list } = scene(many, { height: 600 });
  const tree = list.drawList({});
  const rows = part(tree, "sheet-agents");
  expect(call(rows, "overflow_y_scrollbar")).toBeDefined();
  expect(under(rows, "agent-a").length).toBe(40);
  expect(under(rows, "agent-shelf-")).toEqual([]);
  expect(under(tree, "agent-shelf-")).toEqual(["agent-shelf-working", "agent-shelf-idle"]);
});

test("opened shelves share the room and scroll on their own; the rows that need you keep two fifths", () => {
  const allot = loadMod("defaults/mods/sheet-side/agents.js", "allot", {});
  // All fits: nothing is cut.
  expect(allot(500, 200, [100, 60])).toEqual([null, null]);
  // A short one is whole, a long one takes the rest.
  expect(allot(500, 1000, [60, 2000])).toEqual([60, 240]);
  expect(allot(500, 100, [1000, 1000])).toEqual([200, 200]);
  const many = Array.from({ length: 60 }, (_, i): Agent => ({ key: `a${i}`, state: i < 30 ? "done" : "working" }));
  const { list } = scene(many, { height: 600, stored: { "shelf.working": "true" } });
  const tree = list.drawList({});
  const open = part(tree, "shelf-rows-working");
  expect(call(open, "h")[0]).toBeLessThan(600 * 0.6);
  expect(call(open, "overflow_y_scrollbar")).toBeDefined();
  // One that fits is as tall as its rows: a scroll area without a height takes all there is.
  const few = scene([{ key: "a", state: "working" }, { key: "b", state: "working" }], { height: 600, stored: { "shelf.working": "true" } }).list.drawList({});
  expect(call(part(few, "shelf-rows-working"), "h")[0]).toBe(115);
  // Every shelf's line stays in sight.
  expect(under(tree, "agent-shelf-").length).toBe(2);
});

test("who asks or failed keeps its row over any open shelf, and one that has no room is counted in a line that leads to it", () => {
  const spec: Agent[] = [...Array.from({ length: 5 }, (_, i): Agent => ({ key: `a${i}`, state: i < 4 ? "blocked" : "error", kind: "permission", msg: "Edit a.py" })),
    ...Array.from({ length: 6 }, (_, i): Agent => ({ key: `d${i}`, state: "done" })), ...Array.from({ length: 8 }, (_, i): Agent => ({ key: `w${i}`, state: "working" }))];
  const spaces = () => ({ header: { h: 32 }, rows: Array.from({ length: 5 }, (_, i) => ({ h: 57.5, el: el("div").id(`space-${i}`) })) });
  const seen = (height: number, focused = "", turned = { y: 0 }) => {
    const { list } = scene(spec, { height, focused, stored: { "shelf.working": "true", "shelf.spaces": "true" } });
    list.scrolls.rows = { offset: () => ({ x: 0, y: turned.y }), scroll_to_item() {} };
    const draw = () => list.drawList({}, () => { const { header: _h, rows } = spaces(); return { header: el("div").id("agent-shelf-spaces"), rows }; });
    const read = () => {
      const tree = draw(), box = part(tree, "sheet-agents"), h = call(box, "h")[0];
      const rows = box.kids.map((row: any) => call(row, "min_h")[0]), edge = (i: number) => rows.slice(0, i).reduce((a: number, b: number) => a + b, 0);
      const top = edge(list.starts.rows);
      const whole = box.kids.filter((_: any, i: number) => edge(i) >= top && edge(i + 1) <= top + h).map((row: any) => row.nid);
      const shelves = ["shelf-rows-working", "shelf-rows-spaces"].map(id => call(part(tree, id), "h")[0]);
      return { calling: whole.filter((id: string) => /^agent-a/.test(id)).length, line: part(tree, "agents-missed"), shelves, sum: h + shelves.reduce((a, b) => a + b, 0) + 3 * 32 + (part(tree, "agents-missed") ? 32 : 0), tree };
    };
    return { list, read };
  };
  // The guide's window: all five in full, the shelves scroll.
  const tall = seen(754).read();
  expect([tall.calling, tall.line]).toEqual([5, undefined]);
  expect(Math.min(...tall.shelves)).toBeGreaterThanOrEqual(57);
  for (const height of [754, 640, 520, 454, 400]) for (const focused of ["", "d5", "a4"]) {
    const { calling, line, shelves, sum } = seen(height, focused).read(), said = `${height} ${focused}`;
    // Every one that asks or failed is whole in the list or in the count.
    expect(calling + (line ? Number(texts(line)[0].split(" ")[0]) : 0), said).toBe(5);
    expect(Math.min(...shelves), said).toBeGreaterThanOrEqual(57);
    expect(sum, said).toBeLessThanOrEqual(height - 8 + 1);
  }
  // A press goes to the next one that is out of sight.
  const low = seen(454), { line, calling } = low.read();
  expect(texts(line)[0]).toBe(`${5 - calling} more need you`);
  call(line, "on_click")[0]({}, { notify() {} });
  expect(low.list.showing).toEqual({ id: "rows", index: calling });
});

test("the agent on screen is brought into view when it changes, in the part it is in", () => {
  const many = Array.from({ length: 30 }, (_, i): Agent => ({ key: `a${i}`, state: "done" }));
  const s = scene(many, { height: 400, focused: "a25" });
  s.draw();
  expect(s.reveals).toEqual([25]);
  s.draw();
  s.draw();
  // Then it leaves the person's own scrolling alone.
  expect(s.reveals).toEqual([25, 25]);
});

test("a shell is a quiet row in Idle with its age, and the last mark on the rail", () => {
  const s = scene([{ key: "ask", state: "blocked" }], { shells: ["zsh"], here: "studio", stored: { "shelf.idle": "true" } });
  const rows = s.draw();
  expect(s.names(rows)).toEqual(["agent-ask", "agent-shelf-idle", "agent-zsh"]);
  expect(texts(rows[1])).toEqual(["Idle", "1"]);
  expect(texts(rows[2])).toEqual(["zsh", "1h", "studio", "lumen"]);
  expect(s.names(s.draw(true).flatMap(all)).filter((id: string) => id.startsWith("agent-"))).toEqual(["agent-ask", "agent-zsh"]);
  // A shell is never among the agents the keys go through.
  expect(s.orders[0]).toEqual(["ask"]);
});

test("a stopped agent goes to Idle at once and rests there with its age, under a closed shelf too", () => {
  const s = scene([{ key: "a", state: "idle" }, { key: "b", state: "done" }], { sent: { a: { at: Date.now() - 100, turn: 0 } } });
  s.become("a", "done");
  const rows = s.draw();
  expect(s.names(rows)).toEqual(["agent-b", "agent-shelf-idle", "agent-a"]);
  // Grey mark and name, and its age where the state was; its pane's header says Stopped.
  expect(texts(rows[2])).toEqual(["a", expect.stringMatching(/^(now|\d+[mhd])$/), "This computer", "lumen"]);
  const name = all(rows[2]).find((n: any) => n.kids.includes("a"));
  expect([call(name, "text_color")[0], call(name, "font_medium")]).toEqual([undefined, undefined]);
  expect(all(rows[2]).some((n: any) => call(n, "opacity")?.[0] === 0.55)).toBe(true);
});

test("rows and shelves answer to the keyboard: arrows move, the ring follows, shelves open and close", () => {
  let focused = false;
  const s = scene([{ key: "ask", state: "blocked" }, { key: "fail", state: "error" }, { key: "w", state: "working" }]);
  const keys = s.list.keys;
  keys.handle = { focus: () => (focused = true), is_focused: () => focused };
  const cx = { stop_propagation() {}, notify() {} };
  const ringed = () => s.draw().flatMap(all).filter((n: any) => call(n, "focus_ring")).map((n: any) => n.nid);
  s.draw();
  keys.focus();
  expect(ringed()).toHaveLength(1);
  const first = keys.at;
  keys.press({ key: "down" }, cx);
  expect(keys.at).not.toBe(first);
  expect(ringed()).toHaveLength(1);
  keys.press({ key: "end" }, cx);
  expect(keys.item().open).toBe(false);
  keys.press({ key: "right" }, cx);
  s.draw();
  expect(keys.item().open).toBe(true);
  // Its menu closes and gives the keyboard back to the same row, not to the one on screen.
  keys.press({ key: "home" }, cx);
  keys.press({ key: "down" }, cx);
  s.draw();
  const row = keys.at;
  keys.first = "ask";
  if (keys.item().menu) { keys.press({ key: "f10", modifiers: { shift: true } }, cx); keys.focus(); expect(keys.at).toBe(row); }
  // A row that goes hands the keyboard to the one that takes its place.
  keys.at = "fail";
  s.draw();
  s.become("fail", "working");
  s.draw();
  expect(keys.item()).not.toBeNull();
});

test("a cut name is whole in its tooltip, with what is asked", () => {
  const { draw } = scene(EVERY, { down: ["vps"] });
  expect(call(draw()[0], "tooltip")[0]).toBe("ask · This computer · Edit test_retry.py");
});

test("the list and every open shelf end on a whole row, at any height", () => {
  const whole = loadMod("defaults/mods/sheet-side/agents.js", "whole", {});
  const rows = [57.5, 57.5, 80.3, 57.5].map(h => ({ h }));
  expect([0, 57, 58, 114, 115, 194, 195, 252, 253, 999].map(room => whole(rows, room))).toEqual([0, 0, 58, 58, 115, 115, 195, 195, 253, 253]);
  // The guide's own window with every shelf open: one idle agent is not cut away.
  const few = scene([...["d1", "d2", "d3", "d4"].map((key): Agent => ({ key, state: "done" })), ...["w1", "w2", "w3", "w4", "w5"].map((key): Agent => ({ key, state: "working" })), { key: "i1", state: "idle" }],
    { height: 500, stored: { "shelf.working": "true", "shelf.idle": "true" } }).list.drawList({});
  expect(call(part(few, "shelf-rows-idle"), "h")[0]).toBe(58);
  const many = Array.from({ length: 40 }, (_, i): Agent => ({ key: `a${i}`, state: i < 14 ? "done" : i < 28 ? "working" : "idle" }));
  for (const height of [480, 533, 600, 622, 901]) {
    const { list } = scene(many, { height, stored: { "shelf.working": "true", "shelf.idle": "true" } });
    const tree = list.drawList({});
    let sum = 0;
    for (const id of ["sheet-agents", "shelf-rows-working", "shelf-rows-idle"]) {
      const h = call(part(tree, id), "h")[0];
      sum += h;
      expect(h, `${height} ${id}`).toBeGreaterThan(0);
      expect(Number.isInteger(h / 57.5) || Number.isInteger((h - 0.5) / 57.5), `${height} ${id}: ${h}`).toBe(true);
    }
    // Two shelves' lines, and less than a row left over.
    const room = height - 64 - 8;
    expect(sum).toBeLessThanOrEqual(room);
    expect(room - sum).toBeLessThan(58);
  }
});

test("a list turned to a row starts at a row's edge, with that row whole", () => {
  const { topRow, whole } = loadMod("defaults/mods/sheet-side/agents.js", "{ topRow, whole }", {});
  const rows = [80.3, 80.3, 57.5, 57.5, 80.3, 57.5, 57.5, 57.5].map(h => ({ h }));
  const edge = (i: number) => Math.round(rows.slice(0, i).reduce((sum, { h }) => sum + h, 0));
  for (let room = 60; room < 600; room += 7) for (let want = 0; want < rows.length; want++) for (const now of [0, 3, 7]) {
    const top = topRow(rows, room, want, now), end = edge(top) + whole(rows, room, top), said = `${room} ${want} ${now}`;
    expect(edge(top) <= edge(want) && (edge(want + 1) <= end || top === want), said).toBe(true);
    // It ends on a row too, and has no room left for one more above a list's end.
    expect(rows.some((_row, i) => edge(i + 1) === end) || end === edge(top), said).toBe(true);
    if (end === edge(rows.length) && top > 0) expect(end - edge(top - 1), said).toBeGreaterThan(room);
  }
  // It moves no further than it takes.
  expect([topRow(rows, 200, 1, 1), topRow(rows, 200, 0, 1), topRow(rows, 200, 3, 1)]).toEqual([1, 0, 1]);
});

test("opening an agent far down a list never leaves half a row, there or over it", () => {
  // The guide's low window with Spaces open cut the first line off an agent that asks.
  const agents = Array.from({ length: 12 }, (_, i): Agent => ({ key: `a${i}`, state: i % 3 ? "done" : "blocked", ...(i % 3 ? {} : { kind: "permission", msg: "Edit test_retry.py" }) }));
  for (const height of [260, 300, 333, 401, 480]) {
    const { list } = scene(agents, { height, focused: "a9" });
    // The scroll area as GPUI turns it: a row asked for is revealed by the smallest move.
    const turned = { y: 0, asked: -1 };
    list.scrolls.rows = { offset: () => ({ x: 0, y: turned.y }), scroll_to_item: (i: number) => (turned.asked = i) };
    for (const at of [0, 37, 9999]) {
      turned.y = at;
      list.seat = null;
      for (let frame = 0; frame < 2; frame++) {
        const tree = list.drawList({}), box = part(tree, "sheet-agents"), h = call(box, "h")?.[0] ?? height;
        const rows = box.kids.map((row: any) => call(row, "min_h")[0]), edge = (i: number) => rows.slice(0, i).reduce((a: number, b: number) => a + b, 0);
        turned.y = Math.min(turned.y, Math.max(0, edge(rows.length) - h));
        if (turned.asked >= 0) {
          if (edge(turned.asked) < turned.y) turned.y = edge(turned.asked);
          else if (edge(turned.asked + 1) > turned.y + h) turned.y = edge(turned.asked + 1) - h;
          turned.asked = -1;
        }
        const edges = rows.map((_: number, i: number) => edge(i)).concat(edge(rows.length));
        expect([edges.includes(turned.y), edges.includes(turned.y + h)], `${height} ${at} ${frame}: ${turned.y} ${h}`).toEqual([true, true]);
        const open = box.kids.findIndex((row: any) => row.nid === "agent-a9" || all(row).some((n: any) => n.nid === "agent-a9"));
        expect(open).toBeGreaterThanOrEqual(0);
        expect(edge(open) >= turned.y && edge(open + 1) <= turned.y + h, `${height} ${at}: the open agent`).toBe(true);
      }
    }
  }
});

test("whatever the list becomes, its rows end on an edge and no agent that asks is cut, unless a hand turned it", () => {
  const spec = Array.from({ length: 14 }, (_, i): Agent => ({ key: `a${i}`, state: i < 4 ? "blocked" : i < 12 ? "done" : "working", kind: "permission", ...(i < 4 ? { msg: "Edit test_retry.py" } : {}) }));
  for (const height of [300, 333, 401, 480]) for (const open of ["", "a11"]) {
    const s = scene(spec, { height, focused: "a11", shells: ["zsh"] }), { list } = s;
    const turned = { y: 0, asked: -1 };
    list.scrolls.rows = { offset: () => ({ x: 0, y: turned.y }), scroll_to_item: (i: number) => (turned.asked = i) };
    let view: any;
    const frame = () => {
      const box = part(list.drawList({}), "sheet-agents"), h = call(box, "h")?.[0] ?? height;
      const rows = box.kids.map((row: any) => ({ h: call(row, "min_h")[0], id: under(row, "agent-")[0], asks: texts(row).includes("Permission") }));
      const edges = rows.reduce((sum: number[], row: any) => [...sum, sum.at(-1)! + row.h], [0]);
      turned.y = Math.min(turned.y, Math.max(0, edges.at(-1)! - h));
      if (turned.asked >= 0) {
        if (edges[turned.asked] < turned.y) turned.y = edges[turned.asked];
        else if (edges[turned.asked + 1] > turned.y + h) turned.y = edges[turned.asked + 1] - h;
        turned.asked = -1;
      }
      const cut = rows.filter((_: any, i: number) => [turned.y, turned.y + h].some(at => edges[i] < at && at < edges[i + 1]));
      view = { cut: cut.map((r: any) => r.id), asking: cut.filter((r: any) => r.asks).length, seen: rows.filter((_: any, i: number) => edges[i] >= turned.y && edges[i + 1] <= turned.y + h).map((r: any) => r.id) };
    };
    const settle = () => { for (let i = 0; i < 3; i++) frame(); };
    settle();
    // A shell takes the screen, or the agent far down keeps it.
    s.look(open);
    settle();
    expect(view.cut).toEqual([]);
    for (const [key, state] of [["a13", "blocked"], ["a2", "working"], ["a12", "blocked"], ["a13", "done"], ["a5", "error"], ["a0", "done"], ["a12", "working"], ["a0", "blocked"]]) {
      s.become(key, state);
      settle();
      expect(view.cut, `${height} ${open} ${key} ${state}`).toEqual([]);
      if (open) expect(view.seen, `${height} ${key} ${state}`).toContain("agent-a11");
      // With nothing to follow, who asks is in sight, from the first one on.
      else if (state === "blocked") expect(turned.y, `${height} ${key}`).toBe(0);
    }
    if (open) continue;
    // By hand it stands anywhere, and is not turned back; an agent that asks is not left cut.
    for (const y of [20, 45, 130]) {
      turned.y = y;
      settle();
      expect(turned.y).toBe(y);
      s.become("a4", y === 45 ? "done" : "working");
      settle();
      expect(view.asking, `${height} by hand at ${y}`).toBe(0);
    }
  }
});

test("a long name gives way to its state, never the state to it", () => {
  const { draw } = scene([{ key: "a", state: "blocked", kind: "permission" }]);
  const row = draw().find((r: any) => r.nid === "agent-a");
  const name = all(row).find((n: any) => n.kids.includes("a"));
  expect([Boolean(call(name, "truncate")), call(name, "min_w")?.[0]]).toEqual([true, 0]);
  expect(all(row).some((n: any) => n.kids.includes("Permission") && call(n, "flex_none"))).toBe(true);
});
