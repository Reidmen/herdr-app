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

// Two of the mods that carry esc.js: a menu's copy, and that of the bar of the layout.
// Turns pass by themselves (`run`), as a clock does.
function harness({ bar = true } = {}) {
  const store: Record<string, any> = {};
  const ran: string[][] = [], told: string[] = [];
  // The core's answers: at once, or as long as `held` when somebody says so.
  let answer: { code: number } | null = { code: 0 };
  let held: ((r: { code: number }) => void)[] | null = null;
  // Notes left over a pane, and how to say what became of one.
  const notes: { terminal: string; note: any; end: (word: string) => void }[] = [];
  // turns: core's count of finished turns, per terminal.
  const turns: Record<string, number> = {};
  const slots: any[] = [{ name: null, layout: "ready" }];
  const clock = { now: 1000 };
  const host = () => ({
    Date: { now: () => clock.now },
    shared: (k: string) => store[k], setShared: (k: string, v: unknown) => (store[k] = v),
    hc: (args: string[]) => {
      ran.push(args);
      if (held) return new Promise((done) => held!.push(done));
      return answer ? Promise.resolve(answer) : Promise.reject(new Error("hc took longer than 30 s and was stopped"));
    },
    notify: (n: { title: string }) => told.push(n.title),
    terminals: () => Object.entries(turns).map(([address, turn]) => ({ address, turn })), machines: () => slots,
    paneNote: (terminal: string, note: any) => new Promise((end) => notes.push({ terminal, note, end })),
  });
  // What waits for a view ends with it, whoever is named its owner: its sleep, and
  // the core's answer, never come (`cancel_application_generation` in scheduler.rs).
  const view = () => {
    const life = { gone: false };
    const only = (work: Promise<unknown>) => new Promise((done, failed) => work.then((r) => { if (!life.gone) done(r); }, (e) => { if (!life.gone) failed(e); }));
    const cx: any = { spawn: (task: any) => task(cx), sleep: (ms: number) => only(new Promise((done) => waits.push([clock.now + ms, done as () => void]))) };
    return { cx, close: () => (life.gone = true), only };
  };
  let waits: [number, () => void][] = [];
  const copy = (owner = view()) => {
    const given = host(), hc = given.hc;
    return { ...load(ESC, { ...gpui, ...given, hc: (args: string[]) => owner.only(hc(args)) }, "{ sendEsc, takeEsc, outcome, watch, tick, WAIT, SHOWN, OFFERED, TAKE, ALIVE }"), cx: owner.cx, close: owner.close };
  };
  const world = { bar: bar ? copy() : null as any };
  const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
  const run = async (ms: number) => {
    for (const end = clock.now + ms; ; clock.now += 50) {
      world.bar?.takeEsc(world.bar.cx);
      await settle();
      const due = waits.filter(([at]) => at <= clock.now);
      waits = waits.filter(([at]) => at > clock.now);
      due.forEach(([, go]) => go());
      await settle();
      if (clock.now >= end) return;
    }
  };
  // The mod's state stays from one of its menus to the next.
  const esc = copy();
  return { store, ran, esc, copy, world, run, clock, turns, slots, notes, told, answers: (next: { code: number } | null) => (answer = next),
    hold: () => (held = []), go: (code = 0) => { const all = held ?? []; held = null; all.forEach((done) => done({ code })); } };
}
const at = (state: string | null, more = {}) => ({ state, ...more });

test("one press sends one literal Esc to that terminal, and nothing repeats by itself", async () => {
  for (const bar of [true, false]) {
    const { esc, ran, store, turns, run, clock } = harness({ bar });
    turns.t2 = 4;
    esc.sendEsc(esc.cx, "t2");
    await run(500);
    expect(ran).toEqual([["keys", "t2", "esc"]]);
    // The turn it was meant for goes with it.
    expect(store["esc.sent"]).toEqual({ t2: { at: expect.any(Number), turn: 4 } });
    expect(store["esc.asked"]).toEqual({});
    const view = {};
    for (let now = clock.now; now < clock.now + esc.OFFERED * 2; now += 500) esc.watch(view, "t2", at("working"), now);
    await run(1000);
    expect(ran.length).toBe(1);
    // Old presses don't pile up.
    clock.now += esc.OFFERED;
    esc.sendEsc(esc.cx, "t3");
    await run(500);
    expect(Object.keys(store["esc.sent"])).toEqual(["t3"]);
  }
});

test("an Esc that did not go is never told as sent", async () => {
  // The core refused it, or could not be asked at all.
  for (const refused of [{ code: 3 }, null]) for (const bar of [true, false]) {
    const { esc, store, told, answers, run, clock } = harness({ bar });
    answers(refused);
    esc.sendEsc(esc.cx, "t2");
    await run(500);
    expect(store["esc.sent"]).toBeUndefined();
    expect(esc.watch({}, "t2", at("working"), clock.now)).toBeNull();
    expect(told).toEqual(["Esc was not sent"]);
    answers({ code: 0 });
    esc.sendEsc(esc.cx, "t2");
    await run(500);
    expect(esc.watch({}, "t2", at("working"), clock.now)).toBe("sent");
    expect(told.length).toBe(1);
  }
});

test("a menu closes once the bar has its Esc; without a bar it stays until the core has answered", async () => {
  for (const bar of [true, false]) for (const code of [0, 3]) {
    const { esc, ran, told, store, run, hold, go } = harness({ bar });
    const closed: string[] = [];
    hold();
    esc.sendEsc(esc.cx, "t2", () => closed.push("first"));
    // A second Enter while the menu is still up is not a second Esc.
    esc.sendEsc(esc.cx, "t2", () => closed.push("second"));
    await run(1000);
    expect(ran.length).toBe(1);
    expect(closed).toEqual(bar ? ["first"] : []);
    // Nothing is said before it is known.
    expect([told, store["esc.sent"]]).toEqual([[], undefined]);
    go(code);
    await run(100);
    expect(closed).toEqual(["first"]);
    expect([told.length, Boolean(store["esc.sent"]?.t2)]).toEqual([code ? 1 : 0, !code]);
  }
});

test("Send Esc works again whatever went while one was on its way: the menu, the bar, or both", async () => {
  // The menu: the bar hears the answer, and tells of it.
  const one = harness();
  one.hold();
  const menu = one.copy();
  menu.sendEsc(menu.cx, "t2");
  await one.run(100);
  menu.close();
  // Opened again at once, it adds none, and closes as the first did.
  let closed = 0;
  one.esc.sendEsc(one.esc.cx, "t2", () => closed++);
  await one.run(500);
  expect([one.ran.length, closed]).toEqual([1, 1]);
  one.go();
  await one.run(100);
  expect(one.store["esc.sent"].t2).toBeDefined();
  one.esc.sendEsc(one.esc.cx, "t2");
  await one.run(500);
  expect(one.ran.length).toBe(2);

  // The bar with its layout: the next one starts over, whether its core ever answers or not.
  one.hold();
  one.esc.sendEsc(one.esc.cx, "t2");
  await one.run(100);
  one.world.bar.close();
  one.world.bar = one.copy();
  one.world.bar.takeEsc(one.world.bar.cx, true);
  one.esc.sendEsc(one.esc.cx, "t2");
  await one.run(500);
  expect(one.ran.length).toBe(4);
  // Gone for good, with no other in its place: soon nobody is said to be at it.
  one.world.bar.close();
  one.world.bar = null;
  await one.run(one.esc.ALIVE);
  one.go();
  one.esc.sendEsc(one.esc.cx, "t2");
  await one.run(500);
  expect(one.ran.length).toBe(5);

  // No bar at all: a menu that closed heard nothing, and holds nothing back from the next.
  const two = harness({ bar: false });
  two.hold();
  const first = two.copy();
  first.sendEsc(first.cx, "t2");
  await two.run(500);
  first.close();
  two.go();
  await two.run(two.esc.ALIVE);
  expect([two.ran.length, two.store["esc.sent"]]).toEqual([1, undefined]);
  two.esc.sendEsc(two.esc.cx, "t2");
  await two.run(500);
  expect(two.ran.length).toBe(2);
  expect(two.store["esc.sent"].t2).toBeDefined();
});

test("an Esc asked for long ago is never pressed late, and one the core takes long over stays one", async () => {
  const { store, ran, run, esc, clock, hold, go } = harness();
  const long = clock.now - esc.ALIVE;
  store["esc.asked"] = { t1: { at: long, seen: long, turn: 1 }, t2: { at: long, seen: long, turn: 1, by: "bar" } };
  await run(500);
  expect([ran, store["esc.asked"]]).toEqual([[], {}]);
  hold();
  esc.sendEsc(esc.cx, "t2");
  for (let i = 0; i < 9; i++) {
    await run(3000);
    esc.sendEsc(esc.cx, "t2");
  }
  expect(ran.length).toBe(1);
  go();
  await run(100);
  expect(store["esc.sent"].t2).toBeDefined();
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
  const { esc, turns, store } = harness();
  store["esc.sent"] = { t1: { at: 1000, turn: 4 } };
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

test("while the agent works on, the pane says that Esc was sent, then Still working, and only a press sends again", async () => {
  const { esc, ran, notes, run, clock } = harness();
  const view: any = {}, tasks: Promise<void>[] = [];
  let every: (cx: any) => void = () => {};
  esc.tick(view, { timer: { every: (_ms: number, fn: any) => (every = fn) } });
  const cx = { spawn: (task: any) => tasks.push(task(esc.cx)) };
  clock.now = 100_000;
  const send = async () => { esc.sendEsc(esc.cx, "t2"); await run(50); };
  await send();
  const sent = clock.now;
  const pass = (ms: number, state = "working") => { clock.now += ms; esc.watch(view, "t2", at(state, { since: 38_000 })); every(cx); };
  const square = "mods/workspace-chrome/square.svg", ring = { icon: "mods/workspace-chrome/spinner.svg", color: "working", spin: true };
  pass(250);
  pass(250);
  expect(notes).toMatchObject([{ terminal: "t2", note: { text: "Esc sent", ...ring, action: { icon: square, label: "Send Esc again" } } }]);
  expect(notes[0].note.ms).toBeGreaterThanOrEqual(esc.OFFERED - (clock.now - sent) - 50);
  pass(esc.WAIT);
  pass(500);
  expect(notes.length).toBe(2);
  expect(notes[1].note).toMatchObject({ text: "Still working", ...ring, action: { icon: square, label: "Send Esc again" } });
  // They went by themselves: nothing is sent.
  notes[0].end("gone");
  notes[1].end("gone");
  await Promise.all(tasks);
  await run(500);
  expect(ran.length).toBe(1);

  await send();
  pass(esc.WAIT);
  expect(notes.length).toBe(3);
  notes[2].end("pressed");
  await tasks[2];
  await run(50);
  expect(ran.length).toBe(3);
  // That is a press of its own, with notes of its own.
  pass(250);
  pass(esc.WAIT);
  expect(notes.slice(3).map((n) => n.note.action.label)).toEqual(["Send Esc again", "Send Esc again"]);
  // An agent that stops gets none.
  await send();
  pass(esc.WAIT, "idle");
  expect(notes.length).toBe(5);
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
  expect(words(where({ ...space, machine: "vps", folder: "/srv/me" }, []))).toEqual(["vps", "/srv", "/me"]);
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
