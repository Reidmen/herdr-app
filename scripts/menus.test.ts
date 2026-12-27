// A menu's list is built again while it is open: agents finish, git answers,
// machines connect. Its highlight and its rows belong to the items that were
// drawn, so nothing else runs in their place.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { loadMod } from "./mods.ts";

const read = (path: string) => readFileSync(join(import.meta.dir, "..", path), "utf8")
  .replace(/^import [\s\S]*?;\n/gm, "").replace(/^export default /gm, "").replace(/^export /gm, "");
function load(paths: string[], names: Record<string, unknown>, result: string): any {
  return loadMod(paths.at(-1)!, result, { settings: () => ({}), ...names });
}
function el(): any {
  const node: any = { calls: {}, kids: [] };
  const proxy: any = new Proxy(node, {
    get(target, key: string) {
      if (key in target) return target[key];
      return (...a: any[]) => {
        if (key === "when") { if (a[0]) a[1](proxy); }
        else if (key === "map") a[0](proxy);
        else if (key === "child") target.kids.push(a[0]);
        else if (key === "children") target.kids.push(...a[0]);
        else target.calls[key] = a;
        return proxy;
      };
    },
  });
  return proxy;
}
const all = (n: any): any[] => (n && typeof n === "object" ? [n, ...(n.kids ?? []).flatMap(all)] : [n]);
const words = (n: any) => all(n).filter((x) => typeof x === "string");
const row = (tree: any, word: string) => all(tree).findLast((n) => n?.calls?.on_click && words(n).includes(word));
const cx = { notify() {}, stop_propagation() {}, spawn() {}, focus_handle: () => ({ focus() {} }), timer: { after() {}, every() {} } };
const RING = "ring";
// The row the keyboard is on wears the ring.
const highlighted = (tree: any) => all(tree).filter((n) => n?.calls?.on_click && n.kids.some((k: any) => k?.calls?.border_color?.[0] === RING)).map((n) => words(n)[0]);
const press = (tree: any, key: string) => all(tree).find((n) => n?.calls?.on_key_down).calls.on_key_down[0]({ key, modifiers: {} }, cx);
const theme = () => ({ ring: RING });
const gpui = { View: class {}, div: el, svg: el, image: el, h_flex: el, v_flex: el, Button: { new: el }, ScrollHandle: { new: () => ({ scroll_to_item() {} }) } };

const codex = { address: "t1", state: "live", status: "working", turn: 1, report: { state: "working" }, program: { name: "Codex" }, labels: {} };

function paneMenu() {
  const did: any[] = [];
  let terminals: any[] = [codex];
  const ends = [{ terminal: "t1", name: "Codex", state: null, helper: false, runs: true }];
  const Menu = load(["defaults/mods/menu/reason.js", "defaults/mods/menu/main.js"], {
    ...gpui, theme, keys: () => [], window: () => ({}), spaces: () => [], exec: async () => ({ code: 1 }),
    props: () => ({ tab: "pane", overlay: "o", target: { pane: "p1", terminal: "t1" } }),
    terminals: () => terminals, panes: () => [{ pane: "p1", tab: "c1", terminal: "t1" }], agents: () => [], machines: () => [], shared: () => null, wouldEnd: async () => ends,
    sendEsc: (_cx: unknown, t: string, done: () => void) => { did.push(["esc", t]); done(); }, closeOverlay: (o: string) => did.push(["shut", o]), openOverlay() {}, run: (n: string) => did.push([n]),
  }, "Menu");
  const menu = new Menu();
  menu.init({}, cx);
  return { menu, did, finish: () => { terminals = [{ ...codex, status: "idle", report: { state: "idle" } }]; } };
}

test("no line of an open menu comes or goes with a row that turns off, so nothing moves", () => {
  const { menu, finish } = paneMenu();
  const lines = () => menu.render().kids.map((row: any) => row.kids.length);
  const before = lines();
  // One over Send Esc, for it and Close.
  expect(before.filter((parts: number) => parts > 1).length).toBe(1);
  finish();
  expect(lines()).toEqual(before);
});

test("Enter on Send Esc never closes the pane when the agent finishes first", () => {
  // Before the menu is drawn again, and after.
  for (const redrawn of [false, true]) {
    const { menu, did, finish } = paneMenu();
    let tree = menu.render(cx);
    // Opened with the pointer, no row has the keyboard yet.
    expect(highlighted(tree)).toEqual([]);
    press(tree, "up"); press(menu.render(cx), "up");
    tree = menu.render(cx);
    expect(highlighted(tree)).toEqual(["Send Esc"]);
    finish();
    if (redrawn) {
      tree = menu.render(cx);
      expect(highlighted(tree)).toEqual([]);
    }
    press(tree, "enter");
    expect(did, String(redrawn)).toEqual([]);
  }
  // Still working: it is sent, once.
  const { menu, did } = paneMenu();
  press(menu.render(cx), "up"); press(menu.render(cx), "up"); press(menu.render(cx), "enter");
  expect(did).toEqual([["esc", "t1"], ["shut", "o"]]);
});

test("a click runs the row it was drawn on, and rows keep their own ids", () => {
  const { menu, did, finish } = paneMenu();
  const before = menu.render(cx), esc = row(before, "Send Esc");
  finish();
  // A press on one row and a release on what took its place is not a click there.
  expect(row(menu.render(cx), "Close pane").calls.id[0]).not.toBe(esc.calls.id[0]);
  esc.calls.on_click[0]({}, cx);
  expect(did).toEqual([]);
  row(menu.render(cx), "Close pane").calls.on_click[0]({}, cx);
  expect(did).toEqual([["shut", "o"], ["pane.close"]]);
});

test("choosing a row that no longer applies draws the menu as it is now", () => {
  for (const [{ menu, did, finish }, given] of [[paneMenu(), cx], [sidebarMenu({ menu: "agent", agent: "t1" }), theme()]] as any[]) {
    const esc = row(menu.render(given), "Send Esc");
    finish();
    let drawn = 0;
    esc.calls.on_click[0]({}, { ...cx, notify: () => { drawn += 1; } });
    expect([did, drawn]).toEqual([[], 1]);
  }
});

test("Help leads to the welcome, which nothing opens by itself", () => {
  const did: any[] = [];
  const Help = load(["defaults/mods/help/main.js"], { ...gpui, Input: { new: el }, theme, keys: () => [], window: () => ({}), layout: () => null, settings: () => ({}), props: () => ({ overlay: "o" }), closeOverlay: (o: string) => did.push(o), run: (n: string) => did.push(n) }, "Help");
  const help = Object.assign(Object.create(Help.prototype), { filter: "" });
  row(help.render(cx), "Welcome").calls.on_click[0]();
  expect(did).toEqual(["o", "app.welcome"]);
});

function sidebarMenu(options: any) {
  const did: any[] = [];
  let terminals: any[] = [codex];
  const names = {
    ...gpui, theme, keys: () => [], window: () => ({}), props: () => ({ overlay: "o" }), shared: () => null, setShared() {}, machines: () => [],
    terminals: () => terminals, spaces: () => [{ id: "s1", tabs: [] }], panes: () => [], exec() {}, hc: async () => ({ code: 0 }),
    agents: () => [{ address: "t1", status: terminals[0].status }], closeOverlay() {}, openOverlay: (o: any) => did.push([o.mod, o.props.action]),
    run: (n: string) => did.push([n]), sendEsc: (_cx: unknown, t: string, done: () => void) => { did.push(["esc", t]); done(); }, place: () => null, coreMachines: async () => [],
    look: () => () => ({ state: terminals[0].status }), PALETTE: [], DEFAULT_COLOR: "", markFill() {}, sidebarMode: () => "", toggleSidebar() {},
  };
  const Menu = load(["defaults/mods/sheet-side/menus.js"], names, "SidebarMenu");
  return { menu: new Menu(options, cx), did, finish: () => { terminals = [{ ...codex, status: "idle" }]; } };
}

test("an agent row's Send Esc sends nothing once the agent has finished", () => {
  const { menu, did, finish } = sidebarMenu({ menu: "agent", agent: "t1" });
  press(menu.render(theme()), "up");
  const tree = menu.render(theme());
  expect(highlighted(tree)).toEqual(["Send Esc"]);
  finish();
  press(tree, "enter");
  row(tree, "Send Esc").calls.on_click[0]({}, cx);
  expect(did).toEqual([]);
  expect(highlighted(menu.render(theme()))).toEqual([]);
});

// Where each row is, what it says, and whether it can be pressed.
const drawn = (tree: any) => all(tree).filter((n) => /^menu-item-/.test(n?.calls?.id?.[0] ?? "")).map((n) => `${words(n)[0]}${n.calls.on_click ? "" : " (off)"}`);

test("no row moves or changes what it does while a menu is open", async () => {
  // Pointed at Send Esc when the agent finishes: what is there then does nothing.
  const pane = paneMenu();
  const before = drawn(pane.menu.render(cx));
  expect(before.slice(-2)).toEqual(["Send Esc", "Close pane"]);
  pane.finish();
  const after = drawn(pane.menu.render(cx));
  expect(after).toEqual(before.map((row) => (row === "Send Esc" ? "Send Esc (off)" : row)));
  press(pane.menu.render(cx), "up");
  expect(highlighted(pane.menu.render(cx))).toEqual(["Close pane"]);
  press(pane.menu.render(cx), "up");
  // The arrows pass the one that is off.
  expect(highlighted(pane.menu.render(cx))).toEqual(["Send right-clicks to pane"]);
  expect(pane.did).toEqual([]);

  const row = sidebarMenu({ menu: "agent", agent: "t1" });
  expect(drawn(row.menu.render(theme()))).toEqual(["Pin", "Mark read", "Send Esc"]);
  row.finish();
  expect(drawn(row.menu.render(theme()))).toEqual(["Pin", "Mark read", "Send Esc (off)"]);
});

test("the worktree rows keep their place while git is asked, and where they are no use", () => {
  const rows = (git: unknown) => { const { menu } = sidebarMenu({ menu: "space", space: "s1", git }); menu.git = git; return { menu, said: () => drawn(menu.render(theme())) }; };
  const asked = rows(undefined);
  expect(asked.said()).toEqual(["Rename", "New worktree (off)", "Open worktree (off)", "Remove worktree (off)", "Color", "Close"]);
  asked.menu.git = "main";
  expect(asked.said()).toEqual(["Rename", "New worktree", "Open worktree", "Remove worktree (off)", "Color", "Close"]);
  const none = rows(undefined);
  none.said();
  none.menu.git = false;
  expect(none.said()).toEqual(["Rename", "New worktree (off)", "Open worktree (off)", "Remove worktree (off)", "Color", "Close"]);
  // Known when it opens, it draws only what there is.
  expect(rows("main").said()).toEqual(["Rename", "New worktree", "Open worktree", "Color", "Close"]);
  expect(rows(null).said()).toEqual(["Rename", "Color", "Close"]);
});

test("a space's Close says what it ends, in the sidebar's menu and in the other layouts'", async () => {
  const { menu } = sidebarMenu({ menu: "space", space: "s1", git: null });
  const said = (ends: unknown) => { menu.ends = ends; return drawn(menu.render(theme())).at(-1); };
  const agent = { terminal: "t1", name: "Codex (fix)", runs: true }, server = { terminal: "t2", name: "python3 -m http.server", runs: true };
  expect([null, [], [{ ...agent, runs: false }], [agent], [server], [agent, server]].map(said))
    .toEqual(["Close", "Close", "Close", "Close, ends Codex", "Close, ends python3", "Close, ends 2 programs"]);
  // It is asked of the space the menu is about.
  const asked: unknown[] = [];
  const Menu = load(["defaults/mods/menu/reason.js", "defaults/mods/menu/main.js"], {
    ...gpui, theme, keys: () => [], window: () => ({}), spaces: () => [], exec: async () => ({ code: 1 }), props: () => ({ tab: "space", overlay: "o", target: { id: "s1" } }),
    terminals: () => [codex], panes: () => [], agents: () => [], machines: () => [], shared: () => null, wouldEnd: async (of: unknown) => (asked.push(of), [agent]), closeOverlay() {}, openOverlay() {}, run() {},
  }, "Menu");
  const other = new Menu(), tasks: Promise<unknown>[] = [];
  other.init({}, { ...cx, spawn: (fn: any) => tasks.push(fn(cx)) });
  await Promise.all(tasks);
  expect([asked, words(other.render()).at(-1)]).toEqual([[{ space: "s1" }], "Close, ends Codex"]);
});

test("the highlight stays on Close while git answers", () => {
  const { menu, did } = sidebarMenu({ menu: "space", space: "s1" });
  menu.git = undefined;
  press(menu.render(theme()), "up");
  expect(highlighted(menu.render(theme()))).toEqual(["Close"]);
  menu.git = "linked";
  const tree = menu.render(theme());
  expect(highlighted(tree)).toEqual(["Close"]);
  press(tree, "enter");
  expect(did).toEqual([["space.close"]]);
});

test("the hidden tabs list goes to the tab that was highlighted", () => {
  const picked: any[] = [];
  let tabs = [{ id: "c1", name: "one" }, { id: "c2", name: "two" }, { id: "c3", name: "three" }];
  const Tabs = load(["defaults/mods/sheet-tabs/reason.js", "defaults/mods/sheet-tabs/main.js"], {
    ...gpui, theme, props: () => ({ hidden: ["c1", "c2", "c3"] }), panes: () => [], spaces: () => [{ active: true, tabs }],
    closeOverlay() {}, run: (n: string, a: any) => picked.push([n, a.id]), layoutOptions: () => ({}), agents: () => [], terminals: () => [], machines: () => [], shared: () => null,
  }, "Tabs");
  const view = new Tabs();
  view.init({}, cx);
  view.states = () => () => null;
  press(view.renderMenu(theme()), "down"); press(view.renderMenu(theme()), "down");
  tabs = tabs.slice(1);
  press(view.renderMenu(theme()), "enter");
  expect(picked).toEqual([["tab.select", "c2"]]);
});

test("Herdr 98's Close Program ends the program that was selected, and then selects none", () => {
  const ran: unknown[][] = [];
  let terminals: any[] = ["t1", "t2", "t3"].map((address) => ({ address, state: "live", program: { name: "Claude Code", agent: true }, title: `Task ${address}` }));
  const Dialog = load(["defaults/mods/win98/dialog.js"], {
    ...gpui, terminals: () => terminals, panes: () => [{ terminal: "t3", name: "Flaky test" }], lookAgents: () => () => ({}), wordOf: () => "Working", sfx() {}, run: (...a: any[]) => ran.push(a),
    C: {}, field: el, button: el, programIcon: el,
  }, "Dialog");
  const dialog = Object.assign(Object.create(Dialog.prototype), { kind: "taskman" });
  // Each row says which task it is.
  const rows = dialog.tasks().map((t: any) => t.name);
  expect(rows).toEqual(["Claude Code - Task t1", "Claude Code - Task t2", "Claude Code - Flaky test"]);
  dialog.renderTaskman((n: number) => n);
  expect(dialog.task).toBe("t1");
  press1("down");
  dialog.endTask();
  // Herdr asks: nothing here says that it was agreed to.
  expect(ran).toEqual([["terminal.kill", { terminal: "t2" }]]);
  terminals = terminals.filter((t) => t.address !== "t2");
  dialog.renderTaskman((n: number) => n);
  dialog.endTask();
  expect(ran).toHaveLength(1);
  function press1(key: string) { dialog.key({ key, modifiers: {} }, cx); }
});

test("a menu whose row or pane went while it was open says so, does nothing, and closes on Escape", () => {
  const M = load(["shared/menu-panel.js"], { ...gpui }, "{ MenuKeys, menuPanel }");
  const keys = new M.MenuKeys(cx);
  let chosen = 0, closed = 0;
  const tree = M.menuPanel(theme(), "m", keys, [], () => chosen++, () => closed++);
  expect(words(tree)).toEqual(["No longer there"]);
  expect(all(tree).some((n) => n?.calls?.on_click)).toBe(false);
  press(tree, "down");
  press(tree, "enter");
  expect([chosen, closed]).toEqual([0, 0]);
  press(tree, "escape");
  expect(closed).toBe(1);
});

test("Herdr 98's Start button comes up again whichever way its menu closed", async () => {
  const store: Record<string, any> = { "win98.start": "o1" };
  const open = (overlay: string) => {
    const Win98 = load(["defaults/mods/win98/main.js"], {
      ...gpui, props: () => ({ role: "menu", overlay, start: true, items: [] }), closeOverlay() {}, layoutOptions: () => ({}), layout: () => null,
      shared: (k: string) => store[k], setShared: (k: string, v: unknown) => (store[k] = v), theme, window: () => ({}), home: () => "/home/me",
    }, "Win98");
    const view = new Win98();
    view.init(null, { ...cx, bind_keys() {} });
    return view;
  };
  await open("o1").close();
  expect(store["win98.start"]).toBeNull();
  // One that was opened since is another menu's.
  const old = open("o1");
  store["win98.start"] = "o2";
  store["win98.start.left"] = null;
  await old.close();
  expect([store["win98.start"], store["win98.start.left"]]).toEqual(["o2", null]);
});
