// The flat frame around the list: the sidebar's top row and More menu, the
// Spaces shelf, the breadcrumb with its changes, and the pane header.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { loadMod } from "./mods.ts";

const strip = (path: string) => readFileSync(join(import.meta.dir, "..", path), "utf8")
  .replace(/^import [\s\S]*?;\n/gm, "").replace(/^export default /gm, "").replace(/^export /gm, "");
const load = (path: string, give: string, globals: Record<string, unknown>) => loadMod(`defaults/mods/${path}`, give, { settings: () => ({ zoom: 1 }), ...globals });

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
const find = (n: any, id: string) => all(n).find(x => x.nid === id);
const icons = (n: any) => all(n).filter(x => x.tag === "svg").map(x => String(x.args[0]).split("/").pop()!.replace(".svg", ""));
const elements = {
  div: () => el("div"), h_flex: () => el("h_flex"), v_flex: () => el("v_flex"),
  svg: (p: string) => el("svg", p), image: (p: string) => el("image", p),
};

test("the top row is Search, More and New, each named", () => {
  const ran: unknown[] = [], opened: any[] = [];
  const SheetSide = load("sheet-side/main.js", "SheetSide", {
    ...elements, View: class {}, Button: { new: (id: string) => el("button").id(id) },
    window: () => ({}), keys: () => [], updates: () => ({ app: {}, mode: "auto" }), run: (...a: unknown[]) => ran.push(a), openOverlay: (o: unknown) => opened.push(o),
  });
  const view = new SheetSide();
  const row = view.flatTop({});
  const [search, more, add] = ["sheet-search", "sheet-more", "sheet-new"].map(id => find(row, id));
  expect([search, more, add].map(b => call(b, "accessibility_label")[0])).toEqual(["Search", "More", "New"]);
  expect([search, more, add].map(icons)).toEqual([["search"], ["ellipsis"], ["plus"]]);
  call(search, "on_click")[0]();
  call(more, "on_click")[0]();
  call(add, "on_click")[0]();
  // Search goes to an agent, a tab or a space; both sheets open centred, by their own overlay.
  expect(ran).toEqual([["mod.open", { name: "picker" }], ["mod.open", { name: "new-menu" }]]);
  expect(opened.map(o => [o.mod, o.props.menu, o.width])).toEqual([["sheet-side", "more", 0]]);
});

test("More is Settings and Connect a machine, then what has no other place, each with an icon of its own", () => {
  const ran: string[] = [];
  let folded = 0;
  const SidebarMenu = load("sheet-side/menus.js", "SidebarMenu", {
    ...elements, ScrollHandle: { new: () => ({}) }, coreMachines: async () => [],
    spaces: () => [{ id: "s", active: true, machine: null }], machines: () => [{ name: null }, { name: "vps" }],
    shared: () => null, run: (c: string) => ran.push(c), closeOverlay() {}, props: () => ({ overlay: "o" }),
    sidebarMode: () => "rail", toggleSidebar: () => folded++,
  });
  const menu = new SidebarMenu({ menu: "more" }, { focus_handle: () => ({ focus() {} }), spawn() {}, notify() {} });
  const items = menu.moreItems();
  expect(items.map((i: any) => i.label)).toEqual(["Settings", "Connect a machine", "Keys", "Fold sidebar"]);
  expect(new Set(items.map((i: any) => i.icon)).size).toBe(items.length);
  items.forEach((i: any) => i.action());
  expect(ran).toEqual(["app.settings", "mod.open", "app.help"]);
  expect(folded).toBe(1);
});

type Report = { state: string; kind?: string } | null;
const reached: string[] = [];
function shelf(open: Record<string, boolean>, spaceList: { name: string; reports: Report[]; active?: boolean; machine?: string }[], machineState = "connected", about = {}) {
  const spaces = spaceList.map((s, i) => ({ id: s.name, name: s.name, folder: `/w/${s.name}`, active: s.active, machine: s.machine ?? null, tabs: [{ id: `tab${i}` }] }));
  const panes = spaceList.flatMap((s, i) => s.reports.map((_, j) => ({ tab: `tab${i}`, terminal: `${s.name}${j}`, cwd: `/w/${s.name}` })));
  const terminals = spaceList.flatMap(s => s.reports.map((report, j) => ({ address: `${s.name}${j}`, state: "live", report, turn: 1, labels: {} })));
  const agents = terminals.filter(t => t.report).map(t => ({
    address: t.address, status: t.report!.state === "working" ? "working" : t.report!.state === "done" ? "done" : "blocked", since: Date.now(),
  }));
  const remotes = [...new Set(spaceList.map(s => s.machine).filter(Boolean))];
  const SpaceList = load("sheet-side/spaces.js", "SpaceList", {
    ...elements, Button: { new: (id: string) => el("button").id(id) }, spaces: () => spaces, panes: () => panes, terminals: () => terminals, agents: () => agents,
    machines: () => [{ name: null, layout: "ready" }, ...remotes.map(name => ({ name, layout: machineState === "connected" ? "ready" : "unavailable" }))],
    shared: (k: string) => (k === "machines.link" ? Object.fromEntries(remotes.map(name => [name, machineState])) : null), setShared() {}, run() {}, checking: () => true, layoutOptions: () => ({}),
    localStorage: { getItem: () => null, setItem() {} },
  });
  const view = new SpaceList({ timer: { every() {} } }, false);
  view.git = Object.fromEntries(spaces.map(s => [JSON.stringify([s.machine, s.folder]), { name: s.name, branch: "main", ahead: 0, behind: 0, repo: s.name }]));
  view.machines = remotes.map(name => ({ name, state: machineState, ...about }));
  const list = { shelves: open, keys: { reach: (_t: unknown, box: any) => box }, scrolls: { spaces: { scroll_to_item() {} } }, beside: () => null,
    shelf: (_t: unknown, s: { id: string; word: string }, count: number) => el("shelf").id(`shelf-${s.id}`).child(s.word).child(String(count)) };
  list.keys.reach = (_t: unknown, box: any, item: { id: string }) => { reached.push(item.id); return box; };
  const part = view.flatShelf({}, list);
  return (part ? [part.header, ...part.rows.map((row: any) => row.el)].filter(Boolean) : []) as any[];
}

const SPACES = [
  { name: "lumen", active: true, reports: [{ state: "blocked", kind: "permission" }, { state: "working" }, null] },
  { name: "tide", reports: [{ state: "working" }, { state: "working" }] },
  { name: "quiet", reports: [null] },
];

test("the Spaces shelf counts every space and draws none while closed", () => {
  const rows = shelf({}, SPACES);
  expect(rows.map(r => r.nid)).toEqual(["shelf-spaces"]);
  expect(texts(rows[0])).toEqual(["Spaces", "3"]);
});

test("a space's row says its most urgent state, its machine, branch and one count", () => {
  const rows = shelf({ spaces: true }, SPACES);
  expect(rows.map(r => r.nid)).toEqual(["shelf-spaces", "space-lumen", "space-tide", "shelf-empty"]);
  expect(texts(rows[1])).toEqual(["lumen", "Permission", "This computer", "main", "1"]);
  expect(icons(rows[1])).toEqual(["folder", "shield-filled", "monitor", "git-branch", "spinner"]);
  // Two at work are told in the word; nothing is counted twice.
  expect(texts(rows[2])).toEqual(["tide", "2 Working", "This computer", "main"]);
});

test("a long machine name gives way to the branch, never the branch to it", () => {
  const [, lumen] = shelf({ spaces: true }, SPACES);
  const holding = (word: string) => all(lumen).find(n => n.kids.includes(word));
  expect([Boolean(call(holding("main"), "flex_none")), call(holding("This computer"), "min_w")]).toEqual([true, [0]]);
});

test("spaces without an agent fold under Empty spaces, the one on screen never", () => {
  expect(texts(shelf({ spaces: true }, SPACES).at(-1))).toEqual(["Empty spaces", "1"]);
  const open = shelf({ spaces: true, empty: true }, SPACES);
  expect(open.map(r => r.nid)).toContain("space-quiet");
  const onScreen = shelf({ spaces: true }, [{ name: "quiet", active: true, reports: [null] }]);
  expect(onScreen.map(r => r.nid)).toEqual(["shelf-spaces", "space-quiet"]);
});

test("the keyboard stops only at rows that are drawn: a machine that is well has none", () => {
  const remote = [{ name: "deploy", machine: "vps", reports: [null], active: true }];
  reached.length = 0;
  shelf({ spaces: true }, remote);
  expect(reached).toEqual(["space deploy"]);
  reached.length = 0;
  shelf({}, remote, "connected", { keeps_running_after_logout: false });
  expect(reached).toEqual(["machine vps"]);
});

test("a machine that is away has no line of its own: its rows, the notice and Settings say it", () => {
  const remote = [{ name: "deploy", machine: "vps", reports: [null], active: true }];
  for (const state of ["connected", "unreachable", "connecting", "needs_login"]) {
    expect(shelf({ spaces: true }, remote, state).map(r => r.nid), state).toEqual(["shelf-spaces", "space-deploy"]);
    expect(shelf({}, remote, state).map(r => r.nid), state).toEqual(["shelf-spaces"]);
  }
});

test("a machine just added, which this list has not asked for yet, is not called asleep", () => {
  const remote = [{ name: "deploy", machine: "vps", reports: [null], active: true }];
  expect(shelf({}, remote, "connected", { state: undefined }).map(r => r.nid)).toEqual(["shelf-spaces"]);
});

test("only that a machine's agents stop with the connection is said under the shelf, in one line drawn as a shelf is", () => {
  const remote = [{ name: "deploy", machine: "vps", reports: [null], active: true }];
  const [, line, ...more] = shelf({}, remote, "connected", { keeps_running_after_logout: false });
  expect(more).toEqual([]);
  expect([texts(line), icons(line)]).toEqual([["vps", "agents stop on disconnect"], ["alert-triangle"]]);
  expect(call(line, "accessibility_label")[0]).toBe("vps: Agents stop when you disconnect");
  expect(["h", "px", "gap", "text_size"].map(k => call(line, k)[0])).toEqual([32, 12, 10, 13]);
  // Away, its rows say so and this line has nothing to warn of.
  expect(shelf({}, remote, "unreachable", { keeps_running_after_logout: false }).length).toBe(1);
});

const tabsView = (project: string, names: string[]) => tabs("flat", names, null, [{ id: "s1", name: project, active: true, tabs: names.map((name, i) => ({ id: `t${i}`, name, named: true, active: i === 0 })) }], { view: true });
function tabs(style: string, names: string[], changes: unknown = null, spaceList: any[] | null = null, { open = false, width = 0, view: only = false } = {}) {
  const Tabs = load("sheet-tabs/main.js", "Tabs", {
    ...elements, View: class {}, Keeper: class { count() {} }, ScrollHandle: { new: () => ({ scroll_to_item() {}, offset: () => ({ x: 0 }), viewport_size: () => ({ width: 0 }) }) },
    PathBuilder: { fill: () => el("path") }, Background: { linear_gradient: () => null }, Button: { new: (id: string) => el("button").id(id) },
    window: () => null, props: () => null, theme: () => ({}), layout: () => (open ? { children: [{ id: "panel" }, { id: "panel-body", active: "changes" }] } : null), layoutOptions: () => ({ style }), settings: () => ({ zoom: 1 }), run() {},
    spaces: () => spaceList ?? [{ id: "s1", name: "lumen-api", active: true, tabs: names.map((name, i) => ({ id: `t${i}`, name, named: true, active: i === 0 })) }],
    panes: () => [], agents: () => [], terminals: () => [], machines: () => [], shared: () => null, checking: () => true,
    globalThis: { window: { paint_path: () => el("path") } }, localStorage: { getItem: () => null, setItem() {} },
  });
  const view = new Tabs();
  view.init({}, { timer: { every() {} } });
  view.changes = changes;
  if (width) view.rowWidth = width;
  if (only) return view;
  return view.render({ timer: { after: () => ({ cancel() {} }) } });
}

test("flat joins the project and its tabs into a breadcrumb", () => {
  const one = tabs("flat", ["agents"]);
  expect(texts(find(one, "sheet-crumb"))).toEqual(["lumen-api"]);
  expect(icons(find(one, "sheet-crumb"))).toEqual(["folder"]);
  // One tab is the end of the breadcrumb, more are tabs with their icon.
  expect(icons(find(one, "tab-t0"))).toEqual([]);
  const two = tabs("flat", ["agents", "docs"]);
  expect(icons(find(two, "tab-t1"))).toEqual(["app-window"]);
  expect(texts(find(two, "tab-new"))).toEqual(["New"]);
  expect(find(tabs("card", ["agents"]), "sheet-crumb")).toBeUndefined();
});

test("a zoomed pane is told once in flat, by its header; card's tab has its mark too", () => {
  const space = (zoomed: boolean) => [{ id: "s1", name: "lumen-api", active: true, tabs: ["agents", "docs"].map((name, i) => ({ id: `t${i}`, name, named: true, active: i === 0, zoomed })) }];
  const drawn = (style: string, zoomed: boolean) => icons(find(tabs(style, [], null, space(zoomed)), "tab-t0"));
  expect(drawn("flat", true)).toEqual(["app-window"]);
  expect(drawn("card", true)).toEqual(["zoom", "x"]);
  expect(drawn("card", false)).toEqual(["x"]);
  // Nor has the bar kept room for it: a tab goes as late as without it.
  for (let width = 300; width < 700; width += 10) {
    const bar = (zoomed: boolean) => ["tab-t0", "tab-t1", "tab-new", "more-right"].map((id) => Boolean(find(tabs("flat", [], null, space(zoomed), { width }), id)));
    expect(bar(true), String(width)).toEqual(bar(false));
  }
});

test("with no space open flat offers nothing that has nothing to act on", () => {
  // The bar is only the window's own then, and Card keeps its New tab.
  const bar = tabs("flat", [], null, []);
  for (const id of ["sheet-crumb", "tab-new", "panel-changes", "panel-files"]) expect(find(bar, id), id).toBeUndefined();
  expect(find(tabs("card", [], null, []), "tab-new")).toBeDefined();
  // No "Spaces 0", and a machine that needs a hand still shows.
  expect(shelf({}, [])).toEqual([]);
  expect(shelf({ spaces: true }, [])).toEqual([]);
});

test("Changes is a round button while its panel is closed, and how much changed while it is open", () => {
  const button = (open: boolean, changes: unknown) => find(tabs("flat", ["a"], changes, null, { open, width: 1000 }), "panel-changes");
  const some = { files: 2, add: 24, del: 6 };
  for (const quiet of [button(false, some), button(true, { files: 0, add: 0, del: 0 })])
    expect([texts(quiet), call(quiet, "accessibility_label")[0]]).toEqual([[], "Changes"]);
  expect(texts(button(true, some))).toEqual(["2 files", "+24", "-6"]);
  // At the guide's own width (F18: 502 beside an open panel) New gives up its word for them.
  const tight = tabs("flat", ["agents", "docs"], some, null, { open: true, width: 807 - 306 });
  expect(texts(find(tight, "panel-changes"))).toEqual(["2 files", "+24", "-6"]);
  expect([texts(find(tight, "tab-new")), texts(find(tight, "tab-t1"))]).toEqual([[], ["docs"]]);
  // A tab or a letter never goes for them.
  expect(texts(find(tabs("flat", ["agents", "docs"], some, null, { open: true, width: 400 }), "panel-changes"))).toEqual([]);
  expect(call(button(true, some), "accessibility_label")[0]).toBe("Changes: 2 files, 24 added, 6 removed");
  // A side with nothing is never drawn.
  expect(texts(button(true, { files: 1, add: 1, del: 0 }))).toEqual(["1 file", "+1"]);
  // Files is reached inside the panel: no drawing has a button for it.
  expect(find(tabs("flat", ["a"], some), "panel-files")).toBeUndefined();
});

test("a narrow bar gives up New's word, then whole tabs, then the tab on screen's end, and keeps eight letters of the project", () => {
  const { fit, LEAST } = load("sheet-tabs/breadcrumb.js", "{ fit, LEAST }", {});
  const bar = { project: 200, tabs: [120, 120, 120, 120], active: 2, word: 35 };
  expect(fit({ ...bar, room: 1000 })).toEqual({ said: true, add: true, counts: true, bare: false, project: 200, from: 0, to: 3, active: 120 });
  expect(fit({ ...bar, room: 750 })).toMatchObject({ said: false, from: 0, to: 3, project: 200 });
  for (let room = 60; room < 1000; room += 7) {
    const plan = fit({ ...bar, room });
    const shown = bar.tabs.slice(plan.from, plan.to + 1).reduce((a, b) => a + b, 0) - 120 + plan.active;
    const counts = (plan.from ? 44 : 0) + (plan.to < 3 ? 44 : 0);
    // Whole tabs only, the one on screen among them, and nothing past the end.
    expect(plan.from <= 2 && plan.to >= 2, String(room)).toBe(true);
    if (plan.add) expect(plan.project + 22 + shown + counts + 40 + (plan.said ? 35 : 0), String(room)).toBeLessThanOrEqual(room);
    if (plan.add) expect(plan.project, String(room)).toBeGreaterThanOrEqual(LEAST);
  }
  // A short project is never given more than it needs.
  expect(fit({ ...bar, project: 50, room: 200 }).project).toBe(50);
  const long = tabs("flat", ["agents working on the retry", "docs", "release notes", "more"], null, null, { width: 509 });
  expect(find(long, "tab-t0")).toBeDefined();
  expect(find(long, "more-right")).toBeDefined();
  expect(find(tabs("flat", ["agents", "docs"], null, null, { width: 848 }), "more-right")).toBeUndefined();
});

test("a name is cut only where the bar has no room for it, whatever its letters were taken for", () => {
  // What a word of 14 px really takes is up to 30% more or less than by its letters.
  const { wordWidth, ICON, PAD } = load("sheet-tabs/breadcrumb.js", "{ wordWidth, ICON, PAD }", {});
  for (const wider of [0.7, 1, 1.3]) for (const project of ["wt-ab", "prompts", "x", "a project whose name is very long"]) for (const names of [["agents", "docs"], ["log"], ["a tab that says a lot of itself", "b", "release notes"]]) {
    const view = tabsView(project, names);
    const real = (text: string, most: number) => Math.min(most, wordWidth(text) * wider);
    for (let width = 1311; width >= 180; width -= 47) {
      view.rowWidth = width;
      // Drawn, told how wide each part came out, and drawn again, until nothing moves.
      let bar: any, again = true;
      for (let frame = 0; frame < 6 && again; frame++) {
        again = false;
        bar = view.render({ timer: { after: () => ({ cancel() {} }) } });
        const drawn = (id: string, own: number) => {
          const part = find(bar, id);
          if (part) call(part, "on_size_change")[0]({ width: Math.min(own, call(part, "max_w")?.[0] ?? Infinity) }, { notify: () => (again = true) });
        };
        drawn("sheet-crumb", ICON + real(project, 200));
        names.forEach((name, i) => drawn(`tab-t${i}`, PAD + (names.length > 1 ? ICON : 0) + real(name, 170)));
      }
      const said = `${project} ${names} ${width} ${wider}`;
      expect(again, `${said}: it never settles`).toBe(false);
      const crumb = find(bar, "sheet-crumb"), own = ICON + real(project, 200);
      const whole = Boolean(crumb) && (call(crumb, "max_w")?.[0] ?? Infinity) >= own;
      // 18 before it; a slash, New alone and Changes after it; 14 and 8 at the end.
      const all = own + 22 + 40 + names.reduce((sum, name) => sum + PAD + (names.length > 1 ? ICON : 0) + real(name, 170), 0);
      if (all <= width - 18 - 14 - 32 - 8) {
        expect(whole, said).toBe(true);
        names.forEach((_name, i) => expect(call(find(bar, `tab-t${i}`), "max_w"), said).toBeUndefined());
      }
    }
  }
});

test("in the narrowest bar the tab on screen keeps its name: New goes, then the counts, then the project", () => {
  const { fit, NAMED } = load("sheet-tabs/breadcrumb.js", "{ fit, NAMED }", {});
  const bar = { project: 87, tabs: [140, 160, 150, 90], active: 1, word: 35, plain: 137 };
  const drawn = (p: any) => (p.project ? p.project + 22 : 0) + (p.counts ? 88 : 0) + (p.add ? 40 : 0) + p.active;
  const kept: string[] = [];
  for (let room = 400; room >= 104; room--) {
    const plan = fit({ ...bar, room });
    expect(plan.active, String(room)).toBeGreaterThanOrEqual(NAMED);
    expect(drawn(plan), String(room)).toBeLessThanOrEqual(room);
    const parts = [plan.add && "new", plan.counts && "counts", plan.project && "project"].filter(Boolean).join();
    if (kept.at(-1) !== parts) kept.push(parts);
  }
  // No part is cut while another has room it doesn't need.
  for (let room = 104; room < 400; room++) for (const plain of [66, 137, 187]) for (const project of [50, 90, 200]) {
    const plan = fit({ ...bar, project, plain, room });
    if (plan.bare && plan.project) expect(plan.project === project || plan.active <= plain, `${room} ${plain} ${project}`).toBe(true);
    if (plan.bare) expect(drawn(plan), String(room)).toBeLessThanOrEqual(room);
  }
  expect(kept[0]).toBe("new,counts,project");
  expect(kept.at(-1)).toBe("");
  expect(kept.indexOf("counts,project")).toBeLessThan(kept.indexOf("project"));
  expect(kept.indexOf("project")).toBeLessThan(kept.length - 1);
  // 800 wide with Changes open: the bar has 203 beside the sidebar and the panel.
  const tree = tabs("flat", ["Booking sheet", "Trim the nightly build", "Port parser", "Draft release notes", "shell"], { files: 1, add: 1, del: 0 }, null, { open: true, width: 203 });
  expect(texts(find(tree, "tab-t0"))).toEqual(["Booking sheet"]);
  // Its name has the room its icons had.
  expect(icons(find(tree, "tab-t0"))).toEqual([]);
  expect(call(find(tree, "tab-t0"), "max_w")[0]).toBeGreaterThan(120);
  expect(find(tree, "panel-changes")).toBeDefined();
  for (const gone of ["tab-new", "more-left", "more-right", "sheet-crumb", "tab-t1"]) expect(find(tree, gone), gone).toBeUndefined();
  // What went is still told: the tab's tooltip names the project.
  expect(call(find(tree, "tab-t0"), "tooltip")[0]).toBe("lumen-api / Booking sheet");
});

test("git is asked how much changed only while the panel shows it, and at once when it opens", async () => {
  const world = { open: false, asked: 0 };
  const Tabs = load("sheet-tabs/main.js", "Tabs", {
    View: class {}, window: () => ({ visible: true, active: true }), layoutOptions: () => ({ style: "flat" }), focused: () => null, panes: () => [],
    layout: () => ({ children: [{ id: "panel", hidden: !world.open }, { id: "panel-body", active: "changes" }] }),
    spaces: () => [{ id: "s1", active: true, folder: "/repo" }], readTotals: async () => { world.asked++; return { files: 1, add: 1, del: 0 }; },
  });
  const view = new Tabs(), tasks: Promise<unknown>[] = [], cx = { notify() {}, spawn: (fn: any) => tasks.push(fn(cx)) };
  const count = async () => { view.countChanges(cx); await Promise.all(tasks); };
  await count();
  await count();
  expect(world.asked).toBe(0);
  world.open = true;
  await count();
  await count();
  expect([world.asked, view.changes]).toEqual([1, { files: 1, add: 1, del: 0 }]);
  world.open = false;
  await count();
  expect([world.asked, view.changes]).toEqual([1, null]);
  // Opened again it doesn't wait for the time that was due.
  world.open = true;
  await count();
  expect(world.asked).toBe(2);
});

test("spaces are sorted by what matters most, a worktree stays with its checkout, and the person's order holds among equals", () => {
  const byState = load("sheet-side/spaces.js", "byState", {});
  const row = (name: string, top: string | null, tree = false) => ({ r: { name, tree }, info: { top } });
  const names = byState([row("quiet", null), row("busy", "working"), row("main", null), row("wt", "error", true), row("busy2", "working"), row("ask", "permission")])
    .map((x: any) => x.r.name);
  expect(names).toEqual(["ask", "main", "wt", "busy", "busy2", "quiet"]);
});

test("the space on screen is told by its words, the agent alone has the ground", () => {
  const [, lumen] = shelf({ spaces: true }, SPACES);
  expect(call(lumen, "bg")).toBeUndefined();
});

test("totals count files from status and lines from numstat", () => {
  const totals = load("sheet-tabs/totals.js", "totals", {});
  expect(totals(" M a.py\0?? new.txt\0 M logo.png\0", "3\t1\ta.py\0-\t-\tlogo.png\0")).toEqual({ files: 3, add: 3, del: 1 });
  expect(totals("", "")).toEqual({ files: 0, add: 0, del: 0 });
});

test("the flat pane header leaves folder and branch to the breadcrumb", () => {
  const head = (style: string, zoomed = false) => {
    const Pane = load("sheet-pane/main.js", "Pane", {
      ...elements, Button: { new: (id: string) => el("button").id(id) }, View: class {}, props: () => ({ pane: "p" }), theme: () => ({ accent: "#0000ff" }), home: () => "/home/x",
      panes: () => [{ pane: "p", terminal: "t", tab: "1", cwd: "/home/x/lumen", branch: "main", zoomed, program: { name: "bash", shell: true } }],
      layoutOptions: () => ({ style }), watch: () => null, reader: () => () => ({ state: null }),
      agents: () => [], terminals: () => [], machines: () => [], shared: () => null,
    });
    return texts(new Pane().render());
  };
  expect(head("card")).toEqual(["bash", "~/lumen · main"]);
  expect(head("flat")).toEqual(["bash"]);
  // Both say that panes are hidden, and the chip brings them back.
  expect(head("flat", true)).toEqual(["bash", "Zoomed · 1 panes"]);
  expect(head("card", true)).toContain("Zoomed · 1 panes");
});

test("a header's mark is the text's colour in flat, and only greyer when another pane has the focus", () => {
  const mark = (style: string, focused: boolean) => {
    const Pane = load("sheet-pane/main.js", "Pane", {
      ...elements, Button: { new: (id: string) => el("button").id(id) }, View: class {}, props: () => ({ pane: "p" }), theme: () => ({ foreground: "fg", muted: "fg-2", dim: "fg-3" }), home: () => "/home/x",
      panes: () => [{ pane: "p", terminal: "t", tab: "1", cwd: "/x", focused, program: { name: "Codex", icon: "icons/codex.svg", tint: true } }],
      layoutOptions: () => ({ style }), watch: () => null, reader: () => () => ({ state: null }),
      agents: () => [], terminals: () => [], machines: () => [], shared: () => null, spaces: () => [],
    });
    const nodes = all(new Pane().render());
    const at = nodes.findIndex(n => call(n, "text_color") && icons(n)[0] === "codex" && n.tag === "svg");
    const box = nodes.find(n => call(n, "opacity") && icons(n)[0] === "codex");
    // More beside it is an icon like any other: the second grey.
    if (style === "flat") expect(call(find({ tag: "", args: [], calls: [], kids: nodes }, "ph-more-p"), "text_color")![0]).toBe("fg-2");
    return [call(nodes[at], "text_color")![0], call(box, "opacity")![0]];
  };
  expect(mark("flat", true)).toEqual(["fg", 1]);
  expect(mark("flat", false)).toEqual(["fg-2", 1]);
  expect(mark("card", false)).toEqual(["fg-2", 0.6]);
});

// One terminal, one name: the sidebar row, the pane header and the breadcrumb.
const CLAUDE = { name: "Claude Code", key: "claude", agent: true, icon: "icons/claude.svg", tint: true };
function names({ title = "", paneName = null as string | null, tabName = "claude", named = false, style = "flat" } = {}) {
  const pane = { pane: "p", terminal: "t9", tab: "tb", title, name: paneName, program: CLAUDE, status: "working", focused: true };
  const space = { id: "s", name: "lumen-api", active: true, tabs: [{ id: "tb", name: tabName, named, active: true }] };
  const agent = { address: "t9", pane: "p", tab: "tb", space: "s", space_name: "lumen-api", program: CLAUDE, title, pane_name: paneName, status: "working", seq: 1, since: Date.now() };
  const world = {
    ...elements, agents: () => [agent], panes: () => [pane], spaces: () => [space], machines: () => [{ name: null, layout: "ready" }],
    terminals: () => [{ address: "t9", state: "live", program: CLAUDE, labels: {}, turn: 1, report: { state: "working" } }],
    shared: () => null, layoutOptions: () => ({ style }), theme: () => ({}), run() {}, window: () => ({ visible: true }),
    localStorage: { getItem: (k: string) => (k === "shelf.working" ? "true" : null), setItem() {} },
  };
  const dir = "defaults/mods/sheet-side/";
  const AgentList = load("sheet-side/agents.js", "AgentList",
    { ...world, ScrollHandle: { new: () => ({}) }, settings: () => ({}), focused: () => null, setAgentOrder() {}, hc() {}, openOverlay() {} });
  const row = find({ tag: "", args: [], calls: [], kids: [new AgentList({ timer: { every() {} } }, false).flatList({})] }, "agent-t9");
  const Pane = load("sheet-pane/main.js", "Pane",
    { ...world, Button: { new: (id: string) => el("button").id(id) }, View: class {}, props: () => ({ pane: "p" }), home: () => "/home/x", watch: () => null, reader: () => () => ({ state: null }) });
  const header = texts(new Pane().render())[0];
  const Tabs = load("sheet-tabs/main.js",
    "label", { View: class {}, layoutOptions: () => ({ style }) });
  return { row: texts(row)[0], header, tab: Tabs(space.tabs[0], pane) };
}

test("flat: the row, the pane header and an unnamed tab call an agent the same", () => {
  for (const [given, expected] of [
    [{ title: "✳ Flaky test" }, "Flaky test"],
    [{ title: "✳ Flaky test", paneName: "retry fix" }, "retry fix"],
    // A title that says no more than the program, or is a folder: the tab's name.
    [{ title: "Claude Code", tabName: "review", named: true }, "review"],
    [{ title: "~/src/lumen-api", tabName: "claude" }, "claude"],
    // Nothing to go by: the program.
    [{ title: "", tabName: "3" }, "Claude Code"],
  ] as const) {
    const said = names(given);
    expect([said.row, said.header]).toEqual([expected, expected]);
    if (!("named" in given) && said.row !== "claude" && said.row !== "Claude Code") expect(said.tab).toBe(expected);
  }
});

test("card: the pane header keeps the program's name", () => {
  expect(names({ title: "✳ Flaky test", style: "card" }).header).toBe("Claude Code");
});

test("flat's rail is as wide from the tab bar as from the sidebar", () => {
  for (const mod of ["sheet-side", "sheet-tabs"]) {
    const rail = (style: string, platform = "linux") => load(`${mod}/sidebar.js`, "railWidth", { layoutOptions: () => ({ style }), window: () => ({ platform }) })();
    expect([rail("flat"), rail("card"), rail("flat", "macos")], mod).toEqual([55, 44, 76]);
  }
});

test("flat's sidebar and its hairline are the guide's 290, and the guide for mods says the same", () => {
  const layout = JSON.parse(readFileSync(join(import.meta.dir, "../defaults/layouts/main.json"), "utf8"));
  const set = layout.options.style.set.flat;
  expect(set.sidebar.default_size.px + set.root.divider.width).toBe(290);
  const guide = readFileSync(join(import.meta.dir, "../defaults/AGENTS.md"), "utf8");
  expect(guide).toContain(`\`default_size\` (\`{ "px": ${set.sidebar.default_size.px} }\``);
  expect(guide.replace(/\s+/g, " ")).toContain("290 wide with its hairline");
});

test("a press on the list leaves the keyboard with the terminal, and Esc goes back to the pane the person was in", () => {
  const ran: unknown[][] = [];
  const { ListKeys } = load("sheet-side/list-keys.js", "{ ListKeys }", { run: (...a: unknown[]) => ran.push(a) });
  let focused = 0, stopped = 0;
  const cx: any = { focus_handle: () => ({ focus: () => focused++, is_focused: () => true }), timer: { after() {} }, notify() {}, stop_propagation: () => stopped++ };
  const keys = new ListKeys(cx);
  let opened = 0;
  keys.begin();
  const shelf = keys.reach({}, el("div"), { id: "shelf idle", press: () => opened++, open: false });
  const other = keys.reach({}, el("div"), { id: "helper", press() {} });
  const list = keys.list(el("div"));
  keys.end();
  keys.begin();
  const row = keys.reach({}, el("div"), { id: "shelf idle", press: () => opened++, open: false });
  // What tracks a focus handle takes the keyboard on a press, unless the press stops there.
  for (const taker of [list, row]) {
    expect(call(taker, "track_focus")).toBeDefined();
    const presses = taker.calls.filter(([k]: [string]) => k === "on_mouse_down");
    expect(presses.map(([, [button]]: any) => button).sort()).toEqual(["left", "middle", "right"]);
    stopped = 0;
    for (const [, [, press]] of presses) press({}, cx);
    expect(stopped).toBe(3);
  }
  for (const plain of [other, shelf]) expect(call(plain, "track_focus")).toBeUndefined();
  expect(focused).toBe(0);
  // Beside the first of two panes, "the one to the right" would be the wrong one.
  call(list, "on_key_down")[0]({ key: "escape" }, cx);
  expect(ran).toEqual([["pane.focus", {}]]);
});

test("Esc on Search, More and New goes back to the pane, not to what stands beside them", () => {
  const ran: unknown[][] = [];
  const SheetSide = load("sheet-side/main.js", "SheetSide", {
    ...elements, View: class {}, Button: { new: (id: string) => el("button").id(id) }, window: () => ({}), keys: () => [],
    updates: () => ({ app: {}, mode: "auto" }), run: (...a: unknown[]) => ran.push(a), openOverlay() {},
  });
  const press = call(new SheetSide().flatTop({}), "on_key_down")[0];
  press({ key: "escape" }, { stop_propagation() {} });
  press({ key: "right" }, { stop_propagation() {} });
  expect(ran).toEqual([["pane.focus", {}], ["pane.go", { direction: "right" }]]);
});
