// The default sidebar's agent list, drawn from the shipped source: order,
// shelves and their counts, the open agent, helpers, pins and what a row holds.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const strip = (path: string) => readFileSync(join(import.meta.dir, "..", path), "utf8")
  .replace(/^import [\s\S]*?;\n/gm, "").replace(/^export /gm, "");
const esc = strip("defaults/mods/sheet-side/esc.js");
const source = strip("defaults/mods/sheet-side/reason.js") + esc + strip("defaults/mods/sheet-side/motion.js") + strip("defaults/mods/sheet-side/name.js") + strip("defaults/mods/sheet-side/agents.js");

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

function scene(spec: Agent[], { style = "flat", focused = "", stored = {} as Record<string, string>, width = 268, down = [] as string[], helpers = "show", sent = {} as Record<string, { at: number; turn: number }> } = {}) {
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
  const opened: any[] = [];
  const globals = {
    div: () => el("div"), h_flex: () => el("h_flex"), v_flex: () => el("v_flex"), svg: (p: string) => el("svg", p), image: (p: string) => el("image", p),
    agents: () => agents, terminals: () => terminals,
    panes: () => agents.map(a => ({ tab: a.tab, terminal: a.address, program, title: a.title })),
    spaces: () => [{ tabs: agents.map(a => ({ id: a.tab, name: "1", named: false })) }],
    machines: () => [{ name: null, layout: "ready" }, ...down.map(name => ({ name, layout: "unavailable" }))],
    focused: () => null, shared: (key: string) => (key === "esc.sent" ? sent : null), layoutOptions: () => ({ style, helpers }), settings: () => ({}),
    setAgentOrder: (order: string[]) => orders.push(order), run() {}, hc() {}, window: () => ({ visible: true }),
    openOverlay: (o: unknown) => opened.push(o),
    localStorage: { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => storage.set(k, v) },
  };
  const AgentList = new Function(...Object.keys(globals), `${source}\nreturn AgentList;`)(...Object.values(globals));
  const list = new AgentList({ timer: { every() {} } }, false);
  const draw = (rail = false) => list.rows({ selected: "sel" }, rail || width < 160);
  // A row just dropped from a shelf sits in the box that moves it.
  const names = (rows: any[]) => rows.map(r => (r.nid?.startsWith("enter-") ? r.kids[0] : r).nid).filter(Boolean);
  // One agent's next report, in the same list.
  const become = (key: string, state: string) => {
    terminals.find(k => k.address === key)!.report = { state, kind: "permission", msg: undefined };
    const a = agents.find(a => a.address === key);
    if (a) a.status = state;
  };
  return { list, draw, names, storage, orders, opened, down, become };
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

test("flat: what needs you comes first with no title, then done, then seen, then the closed shelves", () => {
  const { draw, names, orders } = scene(EVERY, { down: ["vps"] });
  const rows = draw();
  expect(names(rows)).toEqual(["agent-ask", "agent-fail", "agent-vps/gone", "agent-done", "agent-seen", "agent-shelf-working", "agent-shelf-idle"]);
  expect(rows[0].nid).toBe("agent-ask");
  expect(orders[0]).toEqual(["ask", "fail", "vps/gone", "done", "seen", "work", "idle"]);
});

test("flat: a shelf shows its word and count, starts closed, opens and stays open", () => {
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

test("flat: a closed shelf still shows the agent that is open on screen", () => {
  const { draw, names } = scene([{ key: "a", state: "working" }, { key: "b", state: "working" }], { focused: "b" });
  const rows = draw();
  expect(names(rows)).toEqual(["agent-shelf-working", "agent-b"]);
  expect(call(rows.at(-1), "bg")).toEqual(["sel"]);
});

test("flat: an agent that waits, or whose helper waits, is never inside a shelf", () => {
  const { draw, names } = scene([
    { key: "parent", state: "working" },
    { key: "kid", state: "blocked", kind: "question", msg: "Which one?", parent: "parent", pane: false },
    { key: "rest", state: "idle", old: true, seen: true },
    { key: "helper", state: "error", parent: "rest", pane: false },
  ]);
  const rows = draw();
  expect(names(rows).filter((id: string) => id.includes("shelf"))).toEqual([]);
  const parent = rows.find((r: any) => r.nid === "agent-parent");
  expect(texts(parent)).toEqual(["parent", "Question", "lumen", "Which one?"]);
  expect(texts(rows.find((r: any) => r.nid === "agent-rest"))).toContain("Error");
});

test("flat: a row holds its name, state, place and request, and nothing else", () => {
  const { draw } = scene(EVERY, { down: ["vps"] });
  const row = (id: string) => draw().find((r: any) => r.nid === `agent-${id}`);
  expect(texts(row("ask"))).toEqual(["ask", "Permission", "This computer", "lumen", "Edit test_retry.py"]);
  expect(texts(row("fail"))).toEqual(["fail", "Error", "This computer", "lumen"]);
  expect(texts(row("seen"))).toEqual(["seen", "40m", "This computer", "lumen"]);
  expect(texts(row("vps/gone"))).toEqual(["vps/gone", "Offline", "vps", "lumen"]);
  // The mark, the state's glyph, the machine's glyph and the request's glyph.
  expect(all(row("ask")).filter(n => n.tag === "svg" || n.tag === "image").map(n => n.args[0].split("/").at(-1)))
    .toEqual(["claude.svg", "shield-filled.svg", "monitor.svg", "pencil.svg"]);
  // With one machine, the glyph alone says which.
  expect(texts(scene([{ key: "a", state: "done" }]).draw()[0])).toEqual(["a", "Done", "lumen"]);
});

test("flat: a working row counts its turn", () => {
  const { draw } = scene([{ key: "a", state: "working" }], { stored: { "shelf.working": "true" } });
  expect(texts(draw().find((r: any) => r.nid === "agent-a"))).toContain("40:00");
});

test("flat: pinned agents stay on top and out of the shelves", () => {
  const { draw, names, orders } = scene([{ key: "ask", state: "blocked" }, { key: "pin", state: "working", pinned: true }, { key: "w", state: "working" }]);
  expect(names(draw())).toEqual(["agent-pin", "agent-ask", "agent-shelf-working"]);
  expect(orders[0]).toEqual(["pin", "ask", "w"]);
});

test("flat: helpers sit under a line that counts them, and can be folded", () => {
  const spec = [{ key: "p", state: "done" }, { key: "k1", state: "working", parent: "p", pane: false }, { key: "k2", state: "done", parent: "p", pane: false }];
  const { draw, names } = scene(spec);
  const rows = draw();
  expect(names(rows)).toEqual(["agent-p", "helper-fold-p", "helper-p-k1", "helper-p-k2"]);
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

test("card: errors are never under Needs you, and each row names what calls", () => {
  const { draw, names } = scene(EVERY, { style: "card", down: ["vps"] });
  const rows = draw();
  expect(names(rows)).toEqual(["agent-section-status-asks", "agent-ask", "agent-section-status-error", "agent-fail",
    "agent-section-status-offline", "agent-vps/gone", "agent-section-status-done", "agent-done",
    "agent-section-status-working", "agent-work", "agent-section-status-idle"]);
  expect(texts(rows[0])).toEqual(["Needs you", "1"]);
  expect(texts(rows[2])).toEqual(["Error", "1"]);
  expect(texts(rows[1])).toContain("Permission");
  expect(texts(rows[3])).toContain("Error");
  // Seen and idle agents still share a group.
  expect(texts(rows.at(-1))).toEqual(["Idle", "2"]);
});

test("a row says what became of the Esc its menu sent", () => {
  for (const style of ["flat", "card"]) {
    const row = (sentAgo: number) => {
      const s = scene([{ key: "a", state: "working" }], { style, sent: { a: { at: Date.now() - sentAgo, turn: 1 } }, stored: { "shelf.working": "true" } });
      return texts(s.draw().find((r: any) => r.nid === "agent-a"));
    };
    expect(row(100)).toContain("Esc sent");
    expect(row(5000)).toContain("Still working");
    expect(row(5000)).not.toContain("40:00");
  }
});

// A row's menu over one agent, as reason.js reads it.
function rowMenu({ state = "working", layout = "ready", hc = async (_args: string[]): Promise<{ code: number }> => ({ code: 0 }) } = {}) {
  const ran: unknown[][] = [], closed: unknown[] = [], store: Record<string, any> = {};
  let redraws = 0;
  const tasks: Promise<void>[] = [];
  const cx = { focus_handle: () => ({ focus() {} }), notify: () => redraws++, stop_propagation() {}, spawn: (fn: any) => tasks.push(fn(cx)) } as any;
  const names = {
    div: () => el("div"), h_flex: () => el("h_flex"), v_flex: () => el("v_flex"), svg: (p: string) => el("svg", p),
    agents: () => [{ address: "vps/t1", status: "working" }], terminals: () => [{ address: "vps/t1", turn: 3, report: { state } }],
    machines: () => [{ name: "vps", layout }], props: () => ({ overlay: "o" }), closeOverlay: (id: unknown) => closed.push(id), hc, DEFAULT_COLOR: "",
    run: (...a: unknown[]) => ran.push(a), shared: (k: string) => store[k], setShared: (k: string, v: unknown) => (store[k] = v),
  };
  const code = ["reason.js", "esc.js", "menus.js"].map(f => strip(`defaults/mods/sheet-side/${f}`)).join("")
    + "const look = () => reader(agents(), terminals(), machines(), shared('machines.link'), Date.now());";
  const Menu = new Function(...Object.keys(names), `${code}\nreturn SidebarMenu;`)(...Object.values(names));
  const menu = new Menu({ menu: "agent", agent: "vps/t1" }, cx);
  const rows = () => all(menu.render({ error: "red", foreground: "ink" })).filter(n => /^menu-item-/.test(n.nid ?? ""));
  const press = async (label: string) => {
    call(rows().find(r => texts(r)[0] === label), "on_click")[0]({}, cx);
    await Promise.all(tasks.splice(0));
  };
  return { rows, press, labels: () => rows().map(r => texts(r)[0]), ran, closed, store, redraws: () => redraws };
}

test("the row menu's Send Esc sends the key once and records its turn for the row and the header", async () => {
  const m = rowMenu();
  await m.press("Send Esc");
  expect(m.ran).toEqual([["terminal.send_key", { keys: "escape", terminal: "vps/t1" }]]);
  expect(m.store["esc.sent"]).toEqual({ "vps/t1": { at: expect.any(Number), turn: 3 } });
});

test("Send Esc is offered only for an agent that works and can be reached, in a menu as high as its rows", () => {
  expect(rowMenu().labels()).toEqual(["Pin", "Mark read", "Send Esc"]);
  expect(rowMenu({ layout: "unavailable" }).labels()).toEqual(["Pin", "Mark read"]);
  expect(rowMenu({ state: "blocked" }).labels()).toEqual(["Pin", "Mark read"]);
  const height = (down: string[]) => {
    const { draw, opened } = scene([{ key: "vps/a", state: "working" }], { style: "card", down });
    call(draw().find((r: any) => r.nid === "agent-vps/a"), "on_mouse_down")[1]();
    return opened[0].height;
  };
  expect([height([]), height(["vps"])]).toEqual([104, 72]);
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
  for (const style of ["flat", "card"]) {
    const spec: Agent[] = [{ key: "vps/a", state: "idle" }];
    const down: string[] = [];
    const s = scene(spec, { style, down, sent: { "vps/a": { at: Date.now() - 4000, turn: 1 } }, stored: { "shelf.working": "true", "shelf.idle": "true", "idle.open": "true" } });
    const row = () => texts(s.draw().find((r: any) => r.nid === "agent-vps/a"));
    s.become("vps/a", "working");
    expect(row(), style).toContain("Still working");
    s.down.push("vps");
    expect(row(), style).toContain("Offline");
    expect(row(), style).not.toContain("Still working");
    s.down.pop();
    s.become("vps/a", "idle");
    expect(row(), style).toContain("Stopped");
    s.become("vps/a", "blocked");
    expect(row(), style).toContain("Permission");
    expect(row(), style).not.toContain("Stopped");
  }
  const asks = scene([{ key: "p", state: "idle" }, { key: "k", state: "blocked", kind: "question", parent: "p", pane: false }],
    { sent: { p: { at: Date.now() - 1000, turn: 0 } } });
  const parent = texts(asks.draw().find((r: any) => r.nid === "agent-p"));
  expect(parent).toContain("Question");
  expect(parent).not.toContain("Stopped");
});

test("helpers that ask or failed can't be folded away, by choice or by the layout", () => {
  for (const style of ["flat", "card"]) for (const state of ["blocked", "error"]) {
    const spec: Agent[] = [{ key: "p", state: "working" }, { key: "k", state, kind: "question", parent: "p", pane: false }];
    const s = scene(spec, { style, helpers: "folded", stored: { "helpers.folded": '{"p":true}' } });
    const rows = s.draw();
    expect(s.names(rows), `${style} ${state}`).toContain("helper-p-k");
    // Nor is there anything to press that would fold it.
    const line = rows.flatMap(all).find((n: any) => n.nid === "helper-fold-p");
    expect(call(line, "on_click"), `${style} ${state}`).toBeUndefined();
    // Once it no longer calls, the choice holds again.
    s.become("k", "working");
    expect(s.names(s.draw()), `${style} ${state}`).not.toContain("helper-p-k");
  }
});

test("right-click opens the row's menu", () => {
  const { draw, opened } = scene([{ key: "a", state: "working" }], { stored: { "shelf.working": "true" } });
  call(draw().find((r: any) => r.nid === "agent-a"), "on_mouse_down")[1]();
  expect(opened[0]).toMatchObject({ mod: "sheet-side", kind: "popup", props: { menu: "agent", agent: "a" } });
});

test("the tab bar sets the app's badge to the rows that need you, once per change, and clears it at zero", () => {
  const code = strip("defaults/mods/sheet-tabs/reason.js") + readFileSync(join(import.meta.dir, "..", "defaults/mods/sheet-tabs/main.js"), "utf8")
    .replace(/^import [\s\S]*?;\n/gm, "").replace("export default class Tabs", "class Tabs");
  let list = [{ address: "a", status: "blocked" }, { address: "b", status: "blocked" }, { address: "c", status: "done" }];
  const badges: (string | null)[] = [];
  const records = [{ state: "blocked" }, { state: "error" }, { state: "done" }].map((report, i) => ({ address: "abc"[i], state: "live", report }));
  const globals = {
    View: class {}, agents: () => list, terminals: () => records, machines: () => [], shared: () => null,
    checking: () => false, setBadge: (text: string | null) => badges.push(text),
  };
  const Tabs = new Function(...Object.keys(globals), `${code}\nreturn Tabs;`)(...Object.values(globals));
  const view = new Tabs();
  view.states();
  view.states();
  list = [];
  view.states();
  expect(badges).toEqual(["2", null]);
});
