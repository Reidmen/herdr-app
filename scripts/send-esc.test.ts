// Send Esc from the pane menu: the key goes once, and the pane header says what
// became of it. Also what the menu and the New menu say before you choose.
import { test, expect } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { loadMod } from "./mods.ts";

const root = join(import.meta.dir, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");
function load(path: string | string[], names: Record<string, unknown>, result: string): any {
  return loadMod([path].flat().at(-1)!, result, { settings: () => ({}), Button: { new: (id: string) => el("button").id(id) }, ...names });
}
const ESC = ["defaults/mods/sheet-pane/reason.js", "defaults/mods/sheet-pane/esc.js"];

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
const kids = (n: any): any[] => (n.calls ?? []).flatMap(([k, a]: [string, any[]]) => (k === "child" ? [a[0]] : k === "children" ? a[0] : []));
const all = (n: any): any[] => (n && typeof n === "object" ? [n, ...kids(n).flatMap(all)] : [n]);
const words = (n: any) => all(n).filter((x) => typeof x === "string");
const arg = (n: any, name: string) => n.calls.find(([k]: [string]) => k === name)?.[1][0];
const gpui = { div: () => el("div"), h_flex: () => el("h_flex"), v_flex: () => el("v_flex"), svg: (p: string) => el("svg", p) };

function harness() {
  const store: Record<string, any> = {};
  const ran: string[][] = [], told: string[] = [];
  let answer: { code: number } | null = { code: 0 };
  // Notes left over a pane, and how to say what became of one.
  const notes: { terminal: string; note: any; end: (word: string) => void }[] = [];
  // turns: core's count of finished turns, per terminal.
  const turns: Record<string, number> = {};
  const slots: any[] = [{ name: null, layout: "ready" }];
  const host = {
    shared: (k: string) => store[k], setShared: (k: string, v: unknown) => (store[k] = v),
    // The core's answer, at once.
    hc: (args: string[]) => { ran.push(args); return { then: (done: (r: any) => void, lost: () => void) => (answer ? done(answer) : lost()) }; },
    notify: (n: { title: string }) => told.push(n.title),
    terminals: () => Object.entries(turns).map(([address, turn]) => ({ address, turn })), machines: () => slots,
    paneNote: (terminal: string, note: any) => new Promise((end) => notes.push({ terminal, note, end })),
  };
  const esc = load(ESC, { ...gpui, ...host }, "{ sendEsc, outcome, watch, tick, WAIT, SHOWN, OFFERED }");
  return { store, ran, esc, turns, slots, notes, told, answers: (next: { code: number } | null) => (answer = next) };
}
// The wait is no view's own, so a menu that closes doesn't take it along.
const CX = { spawn: (task: any, options: any) => { expect(options).toEqual({ owner: null }); return task(CX); } };
const at = (state: string | null, more = {}) => ({ state, ...more });

test("one press sends one literal Esc to that terminal, and nothing repeats by itself", () => {
  const { esc, ran, store, turns } = harness();
  turns.t2 = 4;
  esc.sendEsc(CX, "t2", undefined, 1000);
  expect(ran).toEqual([["keys", "t2", "esc"]]);
  // The turn it was meant for goes with it.
  expect(store["esc.sent"]).toEqual({ t2: { at: 1000, turn: 4 } });
  const view = {};
  for (let now = 1000; now < 1000 + esc.OFFERED * 2; now += 500) esc.watch(view, "t2", at("working"), now);
  expect(ran.length).toBe(1);
  // Old presses don't pile up.
  esc.sendEsc(CX, "t3", undefined, 1000 + esc.OFFERED + 1);
  expect(Object.keys(store["esc.sent"])).toEqual(["t3"]);
});

test("an Esc that did not go is never told as sent", () => {
  // The core refused it, or could not be asked at all.
  for (const refused of [{ code: 3 }, null]) {
    const { esc, store, told, answers } = harness();
    answers(refused);
    esc.sendEsc(CX, "t2", undefined, 1000);
    expect(store["esc.sent"]).toBeUndefined();
    expect(esc.watch({}, "t2", at("working"), 1200)).toBeNull();
    expect(told).toEqual(["Esc was not sent"]);
    answers({ code: 0 });
    esc.sendEsc(CX, "t2", undefined, 2000);
    expect(esc.watch({}, "t2", at("working"), 2200)).toBe("sent");
    expect(told.length).toBe(1);
  }
});

test("a menu stays until the core has answered, or what became of the Esc is lost with it", async () => {
  for (const code of [0, 3]) {
    const order: string[] = [];
    let answer!: (r: { code: number }) => void;
    const esc = load(ESC, {
      ...gpui, terminals: () => [], machines: () => [], shared: () => null, setShared: () => order.push("told"), notify: () => order.push("failed"),
      hc: () => { order.push("asked"); return new Promise((done) => (answer = done)); },
    }, "{ sendEsc }");
    esc.sendEsc(CX, "t2", () => order.push("closed"));
    // A second Enter while the menu is still up is not a second Esc.
    esc.sendEsc(CX, "t2", () => order.push("closed"));
    await Promise.resolve();
    expect(order).toEqual(["asked"]);
    answer({ code });
    await new Promise((next) => setTimeout(next));
    expect(order).toEqual(["asked", code ? "failed" : "told", "closed"]);
  }
});

test("an agent that stops reads Stopped, for a while", () => {
  const { esc } = harness();
  for (const state of ["idle", "seen", "done"]) {
    const press: any = { at: 1000 };
    expect(esc.outcome(press, at("working"), 1200)).toBe("sent");
    expect(esc.outcome(press, at(state), 1800)).toBe("stopped");
    expect(esc.outcome(press, at(state), 1800 + esc.SHOWN - 1)).toBe("stopped");
    expect(esc.outcome(press, at(state), 1800 + esc.SHOWN)).toBeNull();
  }
});

test("a new turn, a question or a failure ends what was said about the last turn, for good", () => {
  const { esc } = harness();
  for (const next of ["working", "permission", "question", "signin", "needs", "error"]) {
    const press: any = { at: 1000 };
    expect(esc.outcome(press, at("idle"), 1100)).toBe("stopped");
    expect(esc.outcome(press, at(next), 1600), next).toBeNull();
    // Nor does it come back once that is over, still within the ten seconds.
    expect(esc.outcome(press, at("working"), 2000), next).toBeNull();
    expect(esc.outcome(press, at("idle"), 2400), next).toBeNull();
  }
});

test("an agent that ignores Esc reads Still working, then stops reading anything", () => {
  const { esc } = harness();
  const press = { at: 1000 };
  expect(esc.outcome(press, at("working"), 1000 + esc.WAIT - 1)).toBe("sent");
  expect(esc.outcome(press, at("working"), 1000 + esc.WAIT)).toBe("still");
  expect(esc.outcome(press, at("working"), 1000 + esc.OFFERED)).toBeNull();
});

test("an agent that ended reads Ended, and one that asks or failed is left to its state", () => {
  const { esc } = harness();
  expect(esc.outcome({ at: 1000 }, at(null), 1500)).toBe("ended");
  for (const state of ["permission", "question", "signin", "needs", "error"]) expect(esc.outcome({ at: 1000 }, at(state), 1500), state).toBeNull();
  // A header drawn long after the press says nothing about it.
  expect(esc.outcome({ at: 1000 }, at("idle"), 1000 + esc.OFFERED)).toBeNull();
});

test("a machine that is away hides what became of an Esc, and nothing there reads Ended", () => {
  const { esc, store, slots } = harness();
  const sent = Date.now();
  store["esc.sent"] = { "vps/t1": { at: sent, turn: 0 } };
  const view = {};
  expect(esc.watch(view, "vps/t1", at("working"), sent + 5000)).toBe("still");
  for (const state of ["offline", "reconnecting", "refused"]) expect(esc.watch(view, "vps/t1", at(state), sent + 6000), state).toBeNull();
  // Its terminals may not even be listed then.
  slots.push({ name: "vps", layout: "unavailable" });
  expect(esc.watch(view, "vps/t1", at(null), sent + 7000)).toBeNull();
  slots.pop();
  // Back, and still in the turn the Esc was for.
  expect(esc.watch(view, "vps/t1", at("working"), sent + 8000)).toBe("still");
});

test("a surface first drawn after the press claims nothing about a later turn", () => {
  const { esc, turns } = harness();
  turns.t1 = 4;
  esc.sendEsc(CX, "t1", undefined, 1000);
  const first = (state: string, turn: number, now: number, since?: number) => {
    turns.t1 = turn;
    return esc.watch({}, "t1", at(state, { since }), now);
  };
  // The turn it was sent in: still running, or just stopped (its count follows the status).
  expect(first("working", 4, 9000)).toBe("still");
  expect(first("idle", 4, 9000, 8000)).toBe("stopped");
  expect(first("done", 5, 9000, 8000)).toBe("stopped");
  // The next turn, running and over.
  expect(first("working", 5, 9000)).toBeNull();
  expect(first("done", 6, 9000, 8000)).toBeNull();
  // It stopped long before this surface was drawn: that news is over.
  expect(first("idle", 5, 25000, 2000)).toBeNull();
});

test("while the agent works on, the pane shows the turn's time, then Still working, and only a press sends again", async () => {
  const { esc, ran, notes } = harness();
  const view: any = {}, tasks: Promise<void>[] = [];
  let every: (cx: any) => void = () => {};
  esc.tick(view, { timer: { every: (_ms: number, fn: any) => (every = fn) } });
  const cx = { spawn: (task: any) => tasks.push(task(CX)) };
  const real = Date.now;
  let now = 100_000;
  Date.now = () => now;
  try {
    esc.sendEsc(CX, "t2");
    const pass = (ms: number, state = "working") => { now += ms; esc.watch(view, "t2", at(state, { since: 38_000 })); every(cx); };
    const square = "mods/workspace-chrome/square.svg", ring = { icon: "mods/workspace-chrome/spinner.svg", color: "working", spin: true };
    pass(250);
    pass(250);
    expect(notes).toMatchObject([{ terminal: "t2", note: { since: 38_000, ...ring, action: { icon: square, label: "Send Esc" }, ms: esc.OFFERED - 250 } }]);
    pass(esc.WAIT);
    pass(500);
    expect(notes.length).toBe(2);
    expect(notes[1].note).toMatchObject({ text: "Still working", ...ring, action: { icon: square, label: "Send Esc again" } });
    // They went by themselves: nothing is sent.
    notes[0].end("gone");
    notes[1].end("gone");
    await Promise.all(tasks);
    expect(ran.length).toBe(1);

    esc.sendEsc(CX, "t2");
    pass(esc.WAIT);
    expect(notes.length).toBe(3);
    notes[2].end("pressed");
    await tasks[2];
    expect(ran.length).toBe(3);
    // That is a press of its own, with notes of its own.
    pass(250);
    pass(esc.WAIT);
    expect(notes.slice(3).map((n) => n.note.action.label)).toEqual(["Send Esc", "Send Esc again"]);
    // An agent that stops gets none.
    esc.sendEsc(CX, "t2");
    pass(esc.WAIT, "idle");
    expect(notes.length).toBe(5);
  } finally {
    Date.now = real;
  }
});

function menu(terminals: any[], panes: any[] = [{ pane: "p1", tab: "c1", terminal: "t1" }], slots: any[] = [], ends: any[] | null = null) {
  let target: any;
  const sent: string[] = [];
  const ran: string[] = [];
  const Menu = load(["defaults/mods/menu/reason.js", "defaults/mods/menu/main.js"], {
    View: class {}, ...gpui, theme: () => ({ error: "#f00", foreground: "#111", muted: "#777" }), keys: () => [], window: () => ({}),
    props: () => target, terminals: () => terminals, panes: () => panes, sendEsc: (_cx: unknown, t: string) => sent.push(t),
    closeOverlay: () => {}, openOverlay: () => {}, run: (n: string) => ran.push(n),
    agents: () => [], machines: () => slots, shared: () => null,
  }, "Menu");
  const draw = (tab: string, at: unknown) => {
    target = { tab, target: at };
    const view = Object.assign(new Menu(), { keys: { on: () => false, hold: (items: any[]) => items }, git: null, ends });
    const rows = all(view.render({})).filter((n) => n?.calls?.some(([k, a]: [string, any[]]) => k === "id" && /^menu-item-/.test(a[0])));
    return { view, rows, labels: rows.map((r) => words(kids(r)[1])[0]) };
  };
  return { draw, sent, ran };
}
const codex = { address: "t1", status: "working", report: { state: "working" }, program: { name: "Codex" }, labels: {} };

test("Send Esc is in the pane menu only while the agent works, and choosing it sends once", () => {
  const working = menu([codex]);
  const drawn = working.draw("pane", { pane: "p1", terminal: "t1" });
  expect(drawn.labels.slice(-2)).toEqual(["Send Esc", "Close pane"]);
  arg(drawn.rows[drawn.labels.indexOf("Send Esc")], "on_click")({}, { notify() {} });
  expect([working.sent, working.ran]).toEqual([["t1"], []]);
  for (const status of ["blocked", "idle", "done", "error", null]) {
    expect(menu([{ ...codex, status, report: status && { state: status } }]).draw("pane", { pane: "p1", terminal: "t1" }).labels, String(status)).not.toContain("Send Esc");
  }
  // The last report outlives the link: a key would go nowhere.
  const there = (layout: string) => menu([{ ...codex, address: "vps/t1" }], undefined, [{ name: "vps", layout }]).draw("pane", { pane: "p1", terminal: "vps/t1" }).labels;
  expect(there("ready")).toContain("Send Esc");
  expect(there("unavailable")).not.toContain("Send Esc");
});

test("Close names what it ends, as the close question does, in red", () => {
  const end = (terminal: string, name: string, more = {}) => ({ terminal, name, state: null, helper: false, runs: true, ...more });
  const agent = (address: string, name: string) => ({ ...codex, address, program: { name, agent: true } });
  const all = [agent("t1", "Codex"), agent("t9", "Claude Code"), { address: "t2", program: { name: "zsh" }, labels: {} }];
  const label = (ends: any[] | null) => menu(all, undefined, [], ends).draw("pane", { pane: "p1", terminal: "t1" }).labels.at(-1);
  expect(label(null)).toBe("Close pane");
  expect(label([end("t1", "Codex (Add retry jitter)")])).toBe("Close pane, ends Codex");
  expect(label([end("t2", "python3 -m http.server 8931")])).toBe("Close pane, ends python3");
  // A shell with nothing behind its prompt isn't counted, a job behind it is.
  expect(label([end("t1", "Codex"), end("t2", "zsh", { runs: false })])).toBe("Close pane, ends Codex");
  expect(label([end("t1", "Codex"), end("t9", "Claude Code (review)", { helper: true })])).toBe("Close pane, ends 2 agents");
  expect(label([end("t1", "Codex"), end("t1", "sleep 1000", { job: true })])).toBe("Close pane, ends 2 programs");

  const tab = menu(all, undefined, [], [end("t1", "Codex"), end("t9", "Claude Code")]).draw("tab", { id: "c1" });
  expect(tab.labels.at(-1)).toBe("Close, ends 2 agents");
  expect([arg(tab.rows.at(-1), "text_color"), arg(kids(kids(tab.rows.at(-1))[0])[0], "text_color")]).toEqual(["#f00", "#f00"]);
  expect(arg(tab.rows[0], "text_color")).toBe("#111");
});

test("Send Esc works again after a menu that closed before the core answered", async () => {
  const kept: Promise<unknown>[] = [], ran: string[][] = [], store: Record<string, any> = {};
  const answers: ((r: { code: number }) => void)[] = [];
  const esc = load(ESC, {
    ...gpui, terminals: () => [], machines: () => [], shared: (k: string) => store[k], setShared: (k: string, v: unknown) => (store[k] = v), notify() {},
    hc: (args: string[]) => { ran.push(args); return new Promise((done) => answers.push(done)); },
  }, "{ sendEsc }");
  // A task of the menu's own ends with it; one without an owner doesn't.
  const cx = { spawn: (task: () => Promise<void>, options?: { owner: null }) => { const work = task(); if (options?.owner === null) kept.push(work); } };
  esc.sendEsc(cx, "t2", () => {});
  expect(kept).toHaveLength(1);
  answers[0]({ code: 0 });
  await Promise.all(kept);
  expect(store["esc.sent"].t2).toBeDefined();
  esc.sendEsc(cx, "t2", () => {});
  expect(ran).toHaveLength(2);
});

test("the New menu says where it will start before you choose", () => {
  const where = (space: any, panes: any[]) => {
    const New = load("defaults/mods/new-menu/main.js", { View: class {}, ...gpui, panes: () => panes, spaces: () => [], machines: () => [], home: () => "/home/me", shared: () => "studio" }, "NewMenu");
    return new New().where({}, space);
  };
  const space = { machine: null, folder: "/home/me/old", tabs: [{ id: "c1", active: true }, { id: "c2" }] };
  const local = where(space, [{ tab: "c2", cwd: "/elsewhere", focused: false }, { tab: "c1", cwd: "/home/me/lumen", focused: true }]);
  expect(words(local)).toEqual(["studio", "~/lumen"]);
  expect(all(local).filter((n) => n?.tag === "svg").map((n) => n.args[0])).toEqual(["mods/workspace-chrome/monitor.svg", "mods/workspace-chrome/folder.svg"]);
  // With no live folder yet, the one the space was made in; a remote home is short too.
  expect(words(where({ ...space, machine: "vps", folder: "/home/me/x" }, []))).toEqual(["vps", "~/x"]);
  expect(words(where({ ...space, machine: "vps", folder: "/srv/me" }, []))).toEqual(["vps", "/srv/", "me"]);
});

test("each pane header keeps the state, and has the pane say what an Esc is doing", () => {
  for (const [mod, name] of [["sheet-pane", "Pane"], ["pane", "Pane"], ["terminals-pane", "TerminalsPane"]]) {
    let report: any = { state: "working" }, layout = "ready";
    let every: (cx: any) => void = () => {};
    const dir = `defaults/mods/${mod}`;
    const store: Record<string, any> = {};
    const motion = load("defaults/mods/sheet-pane/motion.js", {}, "{ Entrances, grown }");
    const notes: string[] = [];
    const View = load([`${dir}/reason.js`, `${dir}/esc.js`, `${dir}/main.js`], {
      ...motion, layoutOptions: () => ({}), agents: () => [{ address: "vps/t1", status: report.state, since: Date.now() }],
      terminals: () => [{ address: "vps/t1", turn: 1, report }], machines: () => [{ name: "vps", layout }],
      shared: (k: string) => store[k], setShared: () => {}, window: () => ({ visible: true }),
      paneNote: (terminal: string) => { notes.push(terminal); return new Promise(() => {}); },
      View: class {}, ...gpui, image: (p: string) => el("image", p), theme: () => ({ background: "#000000" }),
      layout: () => ({}), home: () => "/home/me", openOverlay: () => {}, run: () => {}, props: () => ({ pane: "p1" }),
      panes: () => [{ pane: "p1", tab: "c1", terminal: "vps/t1", status: report.state, title: "codex", program: { name: "Codex" }, cwd: "/x" }],
    }, name);
    const view = new View();
    view.init({}, { timer: { every: (_ms: number, fn: any) => (every = fn) }, focus_handle: () => ({}) });
    const said = () => words(view.render({})).filter((w) => /Esc|working|Stopped|Offline|Permission|Error|^\d+:\d\d$/i.test(w));
    // Terminals' own header has no state mark.
    const mark = (word: string) => (mod === "terminals-pane" ? [] : [word]);
    expect(said(), mod).toEqual(mark("0:00"));
    store["esc.sent"] = { "vps/t1": { at: Date.now() - 4000, turn: 1 } };
    // The header keeps the turn's time; the pane says the rest.
    expect(said(), mod).toEqual(mark("0:00"));
    const cx = { spawn: (task: () => void) => task() };
    every(cx);
    expect(notes, mod).toEqual(["vps/t1"]);
    layout = "unavailable";
    expect(said(), mod).toEqual(mark("Offline"));
    layout = "ready";
    // Stopped: the state says it, and nothing is offered.
    report = { state: "idle" };
    expect(said(), mod).toEqual([]);
    every(cx);
    expect(notes.length, mod).toBe(1);
    for (const [next, word] of [[{ state: "blocked", kind: "permission" }, "Permission"], [{ state: "error" }, "Error"]] as [any, string][]) {
      store["esc.sent"] = { "vps/t1": { at: store["esc.sent"]["vps/t1"].at + 1, turn: 1 } };
      report = next;
      expect(said(), mod).toEqual(mark(word));
      every(cx);
      expect(notes.length, mod).toBe(1);
    }
  }
});
