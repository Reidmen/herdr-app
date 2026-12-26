// Send Esc from the pane menu: the key goes once, and the pane header says what
// became of it. Also what the menu and the New menu say before you choose.
import { test, expect } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");
const strip = (path: string) => read(path).replace(/^import [\s\S]*?;\n/gm, "").replace(/^export default /gm, "").replace(/^export /gm, "");
function load(path: string, names: Record<string, unknown>, result: string): any {
  return new Function(...Object.keys(names), `${strip(path)}\nreturn ${result};`)(...Object.values(names));
}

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
  const store: Record<string, unknown> = {};
  const ran: [string, unknown][] = [];
  const host = { shared: (k: string) => store[k], setShared: (k: string, v: unknown) => (store[k] = v), run: (n: string, a: unknown) => ran.push([n, a]) };
  const esc = load("defaults/mods/sheet-pane/esc.js", { ...gpui, ...host }, "{ sendEsc, outcome, watch, note, WAIT, SHOWN, OFFERED }");
  return { store, ran, esc };
}

test("the menu and the headers carry the same file", () => {
  const first = read("defaults/mods/sheet-pane/esc.js");
  for (const mod of ["pane", "terminals-pane", "menu", "sheet-side"]) expect(read(`defaults/mods/${mod}/esc.js`), mod).toBe(first);
});

test("one press sends one literal Esc to that terminal, and nothing repeats by itself", () => {
  const { esc, ran, store } = harness();
  esc.sendEsc("t2", 1000);
  expect(ran).toEqual([["terminal.send_key", { keys: "escape", terminal: "t2" }]]);
  const view = {};
  for (let at = 1000; at < 1000 + esc.OFFERED * 2; at += 500) esc.watch(view, "t2", "working", at);
  expect(ran.length).toBe(1);
  // Old presses don't pile up.
  esc.sendEsc("t3", 1000 + esc.OFFERED + 1);
  expect(Object.keys(store["esc.sent"] as object)).toEqual(["t3"]);
});

test("an agent that stops reads Stopped, for a while", () => {
  const { esc } = harness();
  for (const status of ["idle", "done"]) {
    const press: any = { at: 1000 };
    expect(esc.outcome(press, "working", 1200)).toBe("sent");
    expect(esc.outcome(press, status, 1800)).toBe("stopped");
    expect(esc.outcome(press, status, 1800 + esc.SHOWN - 1)).toBe("stopped");
    expect(esc.outcome(press, status, 1800 + esc.SHOWN)).toBeNull();
  }
  // A new turn ends it at once.
  const press: any = { at: 1000 };
  esc.outcome(press, "idle", 1100);
  expect(esc.outcome(press, "working", 1600)).toBeNull();
});

test("an agent that ignores Esc reads Still working, then stops reading anything", () => {
  const { esc } = harness();
  const press = { at: 1000 };
  expect(esc.outcome(press, "working", 1000 + esc.WAIT - 1)).toBe("sent");
  expect(esc.outcome(press, "working", 1000 + esc.WAIT)).toBe("still");
  expect(esc.outcome(press, "working", 1000 + esc.OFFERED)).toBeNull();
});

test("an agent that ended reads Ended, and one that asks or failed is left to its state", () => {
  const { esc } = harness();
  expect(esc.outcome({ at: 1000 }, null, 1500)).toBe("ended");
  for (const status of ["blocked", "error"]) expect(esc.outcome({ at: 1000 }, status, 1500)).toBeNull();
  // A header drawn long after the press says nothing about it.
  expect(esc.outcome({ at: 1000 }, "idle", 1000 + esc.OFFERED)).toBeNull();
});

test("the header note leads with a glyph, and only Still working offers to send again", () => {
  const { esc, ran } = harness();
  let offered: any;
  const pill = (_t: unknown, id: string, icon: string, label: string, action: any) => (offered = { id, icon, label, action });
  for (const [word, text, icon] of [["sent", "Esc sent", "square"], ["stopped", "Stopped", "circle"], ["ended", "Ended", "circle"], ["still", "Still working", "spinner"]]) {
    offered = undefined;
    const note = esc.note({}, word, "n", pill, "t2");
    expect(kids(note)[0].args[0]).toBe(`mods/workspace-chrome/${icon}.svg`);
    expect(kids(note)[1]).toBe(text);
    expect(Boolean(offered), word).toBe(word === "still");
  }
  expect([offered.label, offered.icon]).toEqual(["Send Esc again", "square"]);
  offered.action({}, { stop_propagation() {} });
  expect(ran).toEqual([["terminal.send_key", { keys: "escape", terminal: "t2" }]]);
  expect(esc.note({}, null, "n", pill, "t2")).toBeNull();
  // A narrow header keeps the glyph and a shorter pill, so More stays in view.
  const narrow = esc.note({}, "still", "n", pill, "t2", true);
  expect([words(narrow), offered.label]).toEqual([[], "Send Esc"]);
  expect(words(esc.note({}, "stopped", "n", pill, "t2", true))).toEqual(["Stopped"]);
});

function menu(terminals: any[], panes: any[] = [{ pane: "p1", tab: "c1", terminal: "t1" }]) {
  let target: any;
  const sent: string[] = [];
  const ran: string[] = [];
  const Menu = load("defaults/mods/menu/main.js", {
    View: class {}, ...gpui, theme: () => ({ error: "#f00", foreground: "#111", muted: "#777" }), keys: () => [], window: () => ({}),
    props: () => target, terminals: () => terminals, panes: () => panes, sendEsc: (t: string) => sent.push(t),
    closeOverlay: () => {}, openOverlay: () => {}, run: (n: string) => ran.push(n),
  }, "Menu");
  const draw = (tab: string, at: unknown) => {
    target = { tab, target: at };
    const view = Object.assign(new Menu(), { at: -1, git: null });
    const rows = all(view.render({})).filter((n) => n?.calls?.some(([k, a]: [string, any[]]) => k === "id" && /^mi-/.test(a[0])));
    return { view, rows, labels: rows.map((r) => words(kids(r)[1])[0]) };
  };
  return { draw, sent, ran };
}
const codex = { address: "t1", status: "working", program: { name: "Codex" }, labels: {} };

test("Send Esc is in the pane menu only while the agent works, and choosing it sends once", () => {
  const working = menu([codex]);
  const drawn = working.draw("pane", { pane: "p1", terminal: "t1" });
  expect(drawn.labels.slice(-2)).toEqual(["Send Esc", "Close pane, ends Codex"]);
  drawn.view.choose(drawn.labels.indexOf("Send Esc"), {});
  expect([working.sent, working.ran]).toEqual([["t1"], []]);
  for (const status of ["blocked", "idle", "done", "error", null]) {
    expect(menu([{ ...codex, status }]).draw("pane", { pane: "p1", terminal: "t1" }).labels, String(status)).not.toContain("Send Esc");
  }
});

test("Close names what it ends, in red", () => {
  const label = (terminals: any[]) => menu(terminals).draw("pane", { pane: "p1", terminal: "t1" }).labels.at(-1);
  expect(label([codex])).toBe("Close pane, ends Codex");
  expect(label([{ ...codex, status: "blocked" }])).toBe("Close pane, ends Codex");
  // A startup question is a child record with no status of its own.
  expect(label([{ ...codex, status: null, records: { a: { state: "blocked" } } }])).toBe("Close pane, ends Codex");
  for (const status of ["idle", "done", "error", null]) expect(label([{ ...codex, status }])).toBe("Close pane");
  // A helper that ends with its parent counts; a kept one does not.
  const helper = { address: "t9", parent: "t1", die_with_parent: true, status: "working", program: { name: "Claude Code" } };
  expect(label([{ ...codex, status: "idle" }, helper])).toBe("Close pane, ends Claude Code");
  expect(label([codex, helper])).toBe("Close pane, ends 2 agents");
  expect(label([{ ...codex, status: "idle" }, { ...helper, die_with_parent: false }])).toBe("Close pane");

  const two = menu([codex, { ...codex, address: "t2" }], [{ pane: "p1", tab: "c1", terminal: "t1" }, { pane: "p2", tab: "c1", terminal: "t2" }]);
  const tab = two.draw("tab", { id: "c1" });
  expect(tab.labels.at(-1)).toBe("Close, ends 2 agents");
  expect([arg(tab.rows.at(-1), "text_color"), arg(kids(tab.rows.at(-1))[0], "text_color")]).toEqual(["#f00", "#f00"]);
  expect(arg(tab.rows[0], "text_color")).toBe("#111");
});

test("the New menu says where it will start before you choose", () => {
  const where = (space: any, panes: any[]) => {
    const New = load("defaults/mods/new-menu/main.js", { View: class {}, ...gpui, panes: () => panes, home: () => "/home/me" }, "NewMenu");
    return new New().where({}, space);
  };
  const space = { machine: null, folder: "/home/me/old", tabs: [{ id: "c1", active: true }, { id: "c2" }] };
  const local = where(space, [{ tab: "c2", cwd: "/elsewhere", focused: false }, { tab: "c1", cwd: "/home/me/lumen", focused: true }]);
  expect(words(local)).toEqual(["New", "This computer", "~/lumen"]);
  expect(all(local).filter((n) => n?.tag === "svg").map((n) => n.args[0])).toEqual(["mods/workspace-chrome/monitor.svg", "mods/workspace-chrome/folder.svg"]);
  // With no live folder yet, the one the space was made in; a remote path stays whole.
  expect(words(where({ ...space, machine: "vps", folder: "/home/me/x" }, []))).toEqual(["New", "vps", "/home/me/x"]);
});

test("each pane header says what became of its terminal's Esc", () => {
  for (const [mod, name] of [["sheet-pane", "Pane"], ["pane", "Pane"], ["terminals-pane", "TerminalsPane"]]) {
    let status = "working";
    const { store } = harness();
    const esc = load("defaults/mods/sheet-pane/esc.js", { ...gpui, shared: (k: string) => store[k], setShared: () => {}, run: () => {} }, "{ watch, note, tick }");
    const redraws: number[] = [];
    let every: (cx: any) => void = () => {};
    // The two pane headers read their state from reason.js; here no terminal reports one.
    const reason = load("defaults/mods/sheet-pane/reason.js", { ...gpui }, "{ elapsed, reader, stateMark }");
    const motion = load("defaults/mods/sheet-pane/motion.js", {}, "{ Entrances, GLYPH }");
    const View = load(`defaults/mods/${mod}/main.js`, {
      ...reason, ...motion, layoutOptions: () => ({}), agents: () => [], terminals: () => [], machines: () => [], shared: () => null, window: () => ({ visible: true }),
      View: class {}, ...gpui, image: (p: string) => el("image", p), ...esc, NARROW: 420, pill: () => el("pill"), theme: () => ({ background: "#000000" }),
      layout: () => ({}), home: () => "/home/me", openOverlay: () => {}, run: () => {}, props: () => ({ pane: "p1" }),
      panes: () => [{ pane: "p1", tab: "c1", terminal: "t1", status, title: "codex", program: { name: "Codex" }, cwd: "/x" }],
    }, name);
    const view = new View();
    view.init({}, { timer: { every: (_ms: number, fn: any) => (every = fn) }, focus_handle: () => ({}) });
    const said = () => words(view.render({})).filter((w) => /Esc|working|Stopped/.test(w));
    expect(said(), mod).toEqual([]);
    store["esc.sent"] = { t1: Date.now() - 4000 };
    expect(said(), mod).toEqual(["Still working"]);
    every({ notify: () => redraws.push(1) });
    expect(redraws.length, mod).toBe(1);
    status = "idle";
    expect(said(), mod).toEqual(["Stopped"]);
  }
});
