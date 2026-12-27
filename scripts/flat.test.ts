// The frame around the list: the sidebar's top row and More menu, the
// Spaces shelf, the breadcrumb with its changes, and the pane header.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { loadMod } from "./mods.ts";

const strip = (path: string) => readFileSync(join(import.meta.dir, "..", path), "utf8")
  .replace(/^import [\s\S]*?;\n/gm, "").replace(/^export default /gm, "").replace(/^export /gm, "");
const load = (path: string, give: string, globals: Record<string, unknown>) => loadMod(`defaults/mods/${path}`, give, { settings: () => ({ zoom: 1 }), layout: () => null, ...globals });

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
  const row = view.searchRow({});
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

test("More is Settings, Connect a machine and Machines, then what has no other place, each with an icon of its own", () => {
  const ran: string[] = [];
  let folded = 0, width = 289, app: object = {};
  const SidebarMenu = load("sheet-side/menus.js", "SidebarMenu", {
    ...elements, ScrollHandle: { new: () => ({}) }, coreMachines: async () => [],
    spaces: () => [{ id: "s", active: true, machine: null }], machines: () => [{ name: null }, { name: "vps" }],
    shared: () => null, run: (c: string, a?: any) => ran.push(a?.section ? `${c} ${a.section}` : c), closeOverlay() {}, props: () => ({ overlay: "o" }),
    updates: () => ({ app, mode: "auto" }), layout: () => ({ children: [{ id: "sidebar", size: { px: width } }] }), sidebarMode: () => "rail", toggleSidebar: () => folded++, openOverlay: (o: any) => ran.push(`open ${o.props.menu} at ${o.at.x}`),
  });
  const menu = new SidebarMenu({ menu: "more", at: { x: 282, y: 46 } }, { focus_handle: () => ({ focus() {} }), spawn() {}, notify() {} });
  // On the rail it opens the sidebar, and a waiting update (the dot on More) is its first row.
  const labels = () => menu.moreItems().map((i: any) => i.label);
  width = 55;
  expect(labels().at(-1)).toBe("Expand sidebar");
  width = 289;
  app = { available: "2" };
  expect(labels()[0]).toBe("Update available");
  app = { ready: "2" };
  expect(labels()[0]).toBe("Restart to update");
  menu.moreItems()[0].action();
  expect(ran.splice(0)).toEqual(["app.settings updates"]);
  app = {};
  const items = menu.moreItems();
  expect(items.map((i: any) => i.label)).toEqual(["Settings", "Connect a machine", "Machines", "Keys", "Fold sidebar"]);
  expect(new Set(items.map((i: any) => i.icon)).size).toBe(items.length);
  items.forEach((i: any) => i.action());
  // Machines opens where More was, also for the keyboard.
  expect(ran).toEqual(["app.settings", "mod.open", "open machines at 282", "app.help"]);
  expect(folded).toBe(1);
});

// A layout that says itself which machine is away, as the shipped one.
const NOTICED = { children: [{ id: "work", floating: [{ id: "machine-notice", content: { mod: "machine-notice" } }] }] };
type Report = { state: string; kind?: string } | null;
const reached: string[] = [];
function shelf(open: Record<string, boolean>, spaceList: { name: string; reports: Report[]; active?: boolean; machine?: string }[], machineState = "connected", about = {}, repo = { ahead: 0, behind: 0 }) {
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
    shared: (k: string) => (k === "machines.link" ? Object.fromEntries(remotes.map(name => [name, machineState])) : null), setShared() {}, run() {}, checking: () => true, layoutOptions: () => ({}), layout: () => NOTICED,
    localStorage: { getItem: () => null, setItem() {} },
  });
  const view = new SpaceList({ timer: { every() {} } }, false);
  view.git = Object.fromEntries(spaces.map(s => [JSON.stringify([s.machine, s.folder]), { name: s.name, branch: "main", ...repo, repo: s.name }]));
  view.machines = remotes.map(name => ({ name, state: machineState, ...about }));
  const list = { shelves: open, keys: { reach: (_t: unknown, box: any) => box }, scrolls: { spaces: { scroll_to_item() {} } }, beside: () => null,
    shelf: (_t: unknown, s: { id: string; word: string }, count: number) => el("shelf").id(`shelf-${s.id}`).child(s.word).child(String(count)) };
  list.keys.reach = (_t: unknown, box: any, item: { id: string }) => { reached.push(item.id); return box; };
  const part = view.spaceShelf({}, list);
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

test("a space's row says how far its branch is ahead or behind", () => {
  const [, lumen] = shelf({ spaces: true }, SPACES, "connected", {}, { ahead: 2, behind: 1 });
  expect(texts(lumen)).toEqual(["lumen", "Permission", "This computer", "main", "\u21912", "\u21931", "1"]);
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

// The bar over a panel that ends where it does, as the shipped layout has it.
const BAR = { id: "tabs", content: { mod: "sheet-tabs" } };
const shownBar = ({ active = "changes", hidden = false }) => ({ type: "column", children: [BAR, { type: "row", children: [{ id: "main" },
  { id: "panel", type: "column", hidden, children: [{ id: "panel-body", type: "stack", active, children: [{ id: "files" }, { id: "changes" }] }] }] }] });
const tabsView = (project: string, names: string[]) => tabs(names, null, [{ id: "s1", name: project, active: true, tabs: names.map((name, i) => ({ id: `t${i}`, name, named: true, active: i === 0 })) }], { view: true });
function tabs(names: string[], changes: unknown = null, spaceList: any[] | null = null, { open = false, width = 0, view: only = false, tree = null as any, more = {} } = {}) {
  const Tabs = load("sheet-tabs/main.js", "Tabs", {
    ...elements, View: class {}, Keeper: class { count() {} }, ScrollHandle: { new: () => ({ scroll_to_item() {}, offset: () => ({ x: 0 }), viewport_size: () => ({ width: 0 }) }) },
    Button: { new: (id: string) => el("button").id(id) },
    window: () => null, props: () => null, theme: () => ({}), layout: () => tree ?? (open ? shownBar({ active: "changes" }) : null), layoutOptions: () => ({}), settings: () => ({ zoom: 1 }), run() {},
    spaces: () => spaceList ?? [{ id: "s1", name: "lumen-api", active: true, tabs: names.map((name, i) => ({ id: `t${i}`, name, named: true, active: i === 0 })) }],
    panes: () => [], agents: () => [], terminals: () => [], machines: () => [], shared: () => null, checking: () => true,
    focused: () => null, setShared() {}, localStorage: { getItem: () => null, setItem() {} }, ...more,
  });
  const view = new Tabs();
  view.init({}, { timer: { every() {} }, spawn() {} });
  view.changes = changes;
  if (width) view.rowWidth = width;
  if (only) return view;
  return view.render({ timer: { after: () => ({ cancel() {} }) } });
}

test("the bar joins the project and its tabs into a breadcrumb", () => {
  const one = tabs(["agents"]);
  expect(texts(find(one, "sheet-crumb"))).toEqual(["lumen-api"]);
  expect(icons(find(one, "sheet-crumb"))).toEqual(["folder"]);
  // One tab is the end of the breadcrumb, more are tabs with their icon.
  expect(icons(find(one, "tab-t0"))).toEqual([]);
  const two = tabs(["agents", "docs"]);
  expect(icons(find(two, "tab-t1"))).toEqual(["app-window"]);
  expect(texts(find(two, "tab-new"))).toEqual(["New"]);
});

test("a zoomed pane is told once, by its header: its tab has no mark of it", () => {
  const space = (zoomed: boolean) => [{ id: "s1", name: "lumen-api", active: true, tabs: ["agents", "docs"].map((name, i) => ({ id: `t${i}`, name, named: true, active: i === 0, zoomed })) }];
  expect(icons(find(tabs([], null, space(true)), "tab-t0"))).toEqual(["app-window"]);
  // Nor has the bar kept room for it: a tab goes as late as without it.
  for (let width = 300; width < 700; width += 10) {
    const bar = (zoomed: boolean) => ["tab-t0", "tab-t1", "tab-new", "more-right"].map((id) => Boolean(find(tabs([], null, space(zoomed), { width }), id)));
    expect(bar(true), String(width)).toEqual(bar(false));
  }
});

test("with no space open the bar offers nothing that has nothing to act on", () => {
  // The bar is only the window's own then.
  const bar = tabs([], null, []);
  for (const id of ["sheet-crumb", "tab-new", "panel-changes", "panel-files"]) expect(find(bar, id), id).toBeUndefined();
  // No "Spaces 0", and a machine that needs a hand still shows.
  expect(shelf({}, [])).toEqual([]);
  expect(shelf({ spaces: true }, [])).toEqual([]);
});

test("Changes is a round button while its panel is closed, and how much changed while it is open", () => {
  const button = (open: boolean, changes: unknown) => find(tabs(["a"], changes, null, { open, width: 1000 }), "panel-changes");
  const some = { files: 2, add: 24, del: 6 };
  for (const quiet of [button(false, some), button(true, { files: 0, add: 0, del: 0 })])
    expect([texts(quiet), call(quiet, "accessibility_label")[0]]).toEqual([[], "Changes"]);
  expect(texts(button(true, some))).toEqual(["2 files", "+24", "-6"]);
  // At the guide's own width (F18: 502 beside an open panel) New gives up its word for them.
  const tight = tabs(["agents", "docs"], some, null, { open: true, width: 807 - 306 });
  expect(texts(find(tight, "panel-changes"))).toEqual(["2 files", "+24", "-6"]);
  expect([texts(find(tight, "tab-new")), texts(find(tight, "tab-t1"))]).toEqual([[], ["docs"]]);
  // A tab or a letter never goes for them.
  expect(texts(find(tabs(["agents", "docs"], some, null, { open: true, width: 400 }), "panel-changes"))).toEqual([]);
  expect(call(button(true, some), "accessibility_label")[0]).toBe("Changes: 2 files, 24 added, 6 removed");
  // A side with nothing is never drawn.
  expect(texts(button(true, { files: 1, add: 1, del: 0 }))).toEqual(["1 file", "+1"]);
  // Files is reached inside the panel: no drawing has a button for it.
  expect(find(tabs(["a"], some), "panel-files")).toBeUndefined();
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
  expect(fit({ ...bar, project: 50, room: 270 }).project).toBe(50);
  const long = tabs(["agents working on the retry", "docs", "release notes", "more"], null, null, { width: 509 });
  expect(find(long, "tab-t0")).toBeDefined();
  expect(find(long, "more-right")).toBeDefined();
  expect(find(tabs(["agents", "docs"], null, null, { width: 848 }), "more-right")).toBeUndefined();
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

test("in the narrowest bar the tab on screen keeps its name: New goes, then the project, then the counts", () => {
  const { fit } = load("sheet-tabs/breadcrumb.js", "{ fit }", {});
  const bar = { project: 87, tabs: [140, 160, 150, 90], active: 1, word: 35, plain: 137 };
  const drawn = (p: any) => (p.project ? p.project + 22 : 0) + (p.counts ? 88 : 0) + (p.add ? 40 : 0) + p.active;
  const kept: string[] = [];
  for (let room = 400; room >= 104; room--) {
    const plan = fit({ ...bar, room });
    // Six letters and the ellipsis at the least: the counts beside it take no more.
    expect(plan.active, String(room)).toBeGreaterThanOrEqual(17 + 48);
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
  // That there are more tabs is said for as long as their name leaves room.
  expect(kept).toEqual(["new,counts,project", "counts,project", "counts", ""]);
  // 800 wide with Changes open: the bar has 203 beside the sidebar and the panel.
  const tree = tabs(["Booking sheet", "Trim the nightly build", "Port parser", "Draft release notes", "shell"], { files: 1, add: 1, del: 0 }, null, { open: true, width: 203 });
  expect(texts(find(tree, "tab-t0"))).toEqual(["Booking sheet"]);
  // Its name has the room its icons had.
  expect(icons(find(tree, "tab-t0"))).toEqual([]);
  expect(call(find(tree, "tab-t0"), "max_w")[0]).toBeGreaterThan(80);
  expect(find(tree, "panel-changes")).toBeDefined();
  expect(call(find(tree, "more-right"), "accessibility_label")[0]).toBe("4 more tabs");
  for (const gone of ["tab-new", "more-left", "sheet-crumb", "tab-t1"]) expect(find(tree, gone), gone).toBeUndefined();
  // What went is still told: the tab's tooltip names the project.
  expect(call(find(tree, "tab-t0"), "tooltip")[0]).toBe("lumen-api / Booking sheet");
});

test("git is asked how much changed only while the panel shows it, and at once when it opens", async () => {
  const world = { open: false, asked: 0 };
  const Tabs = load("sheet-tabs/main.js", "Tabs", {
    View: class {}, window: () => ({ visible: true, active: true }), focused: () => null, panes: () => [],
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

test("the pane header leaves folder and branch to the breadcrumb", () => {
  const head = (zoomed = false) => {
    const Pane = load("sheet-pane/main.js", "Pane", {
      ...elements, Button: { new: (id: string) => el("button").id(id) }, View: class {}, props: () => ({ pane: "p" }), theme: () => ({ accent: "#0000ff" }), home: () => "/home/x",
      panes: () => [{ pane: "p", terminal: "t", tab: "1", cwd: "/home/x/lumen", branch: "main", zoomed, program: { name: "bash", shell: true } }],
      layoutOptions: () => ({}), watch: () => null, reader: () => () => ({ state: null }),
      agents: () => [], terminals: () => [], machines: () => [], shared: () => null,
    });
    const drawn = new Pane().render();
    // A program without a mark leaves no hole where it would be.
    expect(all(drawn).flatMap(n => n.kids).every(kid => kid !== null)).toBe(true);
    return texts(drawn);
  };
  expect(head()).toEqual(["bash"]);
  // It says that panes are hidden, and the chip brings them back.
  expect(head(true)).toEqual(["bash", "Zoomed · 1 panes"]);
});

test("a narrow pane's header gives up words, never the state's glyph or More", () => {
  const { fits } = load("sheet-pane/main.js", "{ fits }", { View: class {} });
  const has = { mark: true, name: 90, zoomed: 0, state: true, word: 74 };
  const kept = (width: number, more = {}) => Object.entries(fits(width, { ...has, ...more })).filter(([part, on]) => on && part !== "tight").map(([part]) => part);
  expect(kept(400, { zoomed: 100 })).toEqual(["word", "zoomed", "name", "mark"]);
  // First Zoomed's words, then the state's, then the name; the program's mark stays longest.
  const order: string[] = [];
  for (let width = 400; width >= 60; width--) { const now = kept(width, { zoomed: 100 }).join(); if (order.at(-1) !== now) order.push(now); }
  expect(order).toEqual(["word,zoomed,name,mark", "word,name,mark", "name,mark", "mark", ""]);
  // What stays is never wider than the pane.
  for (let width = 80; width < 400; width++) {
    const now = fits(width, has), gap = now.tight ? 4 : 8;
    expect(16 + 28 + gap + 16 + gap + (now.word ? 79 : 0) + (now.mark ? 16 + gap : 0) + (now.name ? 24 : 0), String(width)).toBeLessThanOrEqual(width);
  }
  // Two panes beside Changes in a window of 560 have 98 each: the mark says whose it is.
  expect(kept(98)).toEqual(["mark"]);
  const Pane = load("sheet-pane/main.js", "Pane", {
    ...elements, Button: { new: (id: string) => el("button").id(id) }, View: class {}, props: () => ({ pane: "p" }), theme: () => ({}), layout: () => ({ terminal_padding: [6, 18] }),
    panes: () => [{ pane: "p", terminal: "t", tab: "1", program: { name: "Codex", icon: "icons/codex.svg", agent: true }, name: "Flaky test" }], spaces: () => [], layoutOptions: () => ({}), watch: () => null,
    reader: () => () => ({ state: "permission" }), agents: () => [], terminals: () => [], machines: () => [], shared: () => null, SAYS: {},
  });
  const pane = new Pane();
  expect(texts(pane.render())).toEqual(["Flaky test", "Permission"]);
  // It starts where the terminal's text does, also in a copy of an older layout.
  expect(call(find(pane.render(), "pane-head-p"), "pl")[0]).toBe(6);
  call(find(pane.render(), "pane-head-p"), "on_size_change")[0]({ width: 138 }, { notify() {} });
  const narrow = pane.render();
  expect(texts(narrow)).toEqual(["Flaky test"]);
  expect([call(find(narrow, "ph-state-t"), "tooltip")[0], icons(find(narrow, "ph-state-t")), Boolean(find(narrow, "ph-more-p"))]).toEqual(["Permission", ["shield-filled"], true]);
});

test("what waits is counted in the bar, left of the panel's button, and New goes before it", () => {
  const store: Record<string, any> = { "notices.folded": { count: 2, icon: "mods/workspace-chrome/key-filled.svg", tint: "ask", about: "2 alerts waiting", open: false } };
  const bar = (width: number, open = false) => tabs(["agents", "docs", "integration"], null, null, { width, open, more: {
    checking: () => false, nextCommand: () => new Promise(() => {}), spaces: () => [{ id: "s1", name: "lumen-api", active: true, tabs: ["agents", "docs", "integration"].map((name, i) => ({ id: `t${i}`, name, named: true, active: i === 0 })) }],
    shared: (k: string) => store[k], setShared: (k: string, v: any) => (store[k] = v), theme: () => ({ ask: "violet" }),
  }, view: true }).render({ timer: { after: () => ({ cancel() {} }) }, notify() {} });
  const wide = bar(900), pill = find(wide, "notices-waiting");
  expect([texts(pill), icons(pill), call(all(pill).find(n => n.tag === "svg"), "text_color")[0], call(pill, "accessibility_label")[0]]).toEqual([["2"], ["key-filled"], "violet", "2 alerts waiting"]);
  const right = all(wide).find(n => n.kids.includes(pill));
  expect(right.kids.map((n: any) => n.nid)).toEqual(["notices-waiting", "panel-changes"]);
  expect(store["notices.bar"]).toEqual({ "sheet-tabs": true });
  // A press asks for the list, each one anew.
  call(pill, "on_click")[0]({}, {});
  call(pill, "on_click")[0]({}, {});
  expect(store["notices.pressed"]).toBe(2);
  // As the bar narrows New goes, then the other tabs and a closed panel's button; the count stays.
  let added = true;
  for (let width = 500; width >= 210; width -= 5) {
    const now = bar(width);
    expect(Boolean(find(now, "notices-waiting")), String(width)).toBe(true);
    added = added && Boolean(find(now, "tab-new"));
    if (!added) expect(find(now, "tab-new"), String(width)).toBeUndefined();
    expect(find(now, "tab-t0"), String(width)).toBeDefined();
  }
  expect(added).toBe(false);
  // Where the tab on screen would go for it, the window's corner has the count again.
  expect(find(bar(150, true), "notices-waiting")).toBeUndefined();
  // As in a window of 560 with Changes open, where the other tabs keep their count.
  const tight = bar(197, true);
  expect([Boolean(find(tight, "notices-waiting")), Boolean(find(tight, "more-right"))]).toEqual([false, true]);
  expect(store["notices.bar"]).toEqual({ "sheet-tabs": false });
  store["notices.folded"] = null;
  expect(find(bar(900), "notices-waiting")).toBeUndefined();
});

test("a header's mark is the text's colour, and only greyer when another pane has the focus", () => {
  const mark = (focused: boolean) => {
    const Pane = load("sheet-pane/main.js", "Pane", {
      ...elements, Button: { new: (id: string) => el("button").id(id) }, View: class {}, props: () => ({ pane: "p" }), theme: () => ({ foreground: "fg", muted: "fg-2", dim: "fg-3" }), home: () => "/home/x",
      panes: () => [{ pane: "p", terminal: "t", tab: "1", cwd: "/x", focused, program: { name: "Codex", icon: "icons/codex.svg", tint: true } }],
      layoutOptions: () => ({}), watch: () => null, reader: () => () => ({ state: null }),
      agents: () => [], terminals: () => [], machines: () => [], shared: () => null, spaces: () => [],
    });
    const nodes = all(new Pane().render());
    const at = nodes.findIndex(n => call(n, "text_color") && icons(n)[0] === "codex" && n.tag === "svg");
    const box = nodes.find(n => n.tag === "div" && call(n, "flex_none") && icons(n)[0] === "codex");
    // More beside it is an icon like any other: the second grey.
    expect(call(find({ tag: "", args: [], calls: [], kids: nodes }, "ph-more-p"), "text_color")![0]).toBe("fg-2");
    return [call(nodes[at], "text_color")![0], call(box, "opacity")?.[0]];
  };
  expect(mark(true)).toEqual(["fg", undefined]);
  expect(mark(false)).toEqual(["fg-2", undefined]);
});

// One terminal, one name: the sidebar row, the pane header and the breadcrumb.
const CLAUDE = { name: "Claude Code", key: "claude", agent: true, icon: "icons/claude.svg", tint: true };
function names({ title = "", paneName = null as string | null, tabName = "claude", named = false } = {}) {
  const pane = { pane: "p", terminal: "t9", tab: "tb", title, name: paneName, program: CLAUDE, status: "working", focused: true };
  const space = { id: "s", name: "lumen-api", active: true, tabs: [{ id: "tb", name: tabName, named, active: true }] };
  const agent = { address: "t9", pane: "p", tab: "tb", space: "s", space_name: "lumen-api", program: CLAUDE, title, pane_name: paneName, status: "working", seq: 1, since: Date.now() };
  const world = {
    ...elements, agents: () => [agent], panes: () => [pane], spaces: () => [space], machines: () => [{ name: null, layout: "ready" }],
    terminals: () => [{ address: "t9", state: "live", program: CLAUDE, labels: {}, turn: 1, report: { state: "working" } }],
    shared: () => null, layoutOptions: () => ({}), theme: () => ({}), run() {}, window: () => ({ visible: true }),
    localStorage: { getItem: (k: string) => (k === "shelf.working" ? "true" : null), setItem() {} },
  };
  const dir = "defaults/mods/sheet-side/";
  const AgentList = load("sheet-side/agents.js", "AgentList",
    { ...world, ScrollHandle: { new: () => ({}) }, settings: () => ({}), focused: () => null, setAgentOrder() {}, hc() {}, openOverlay() {} });
  const row = find({ tag: "", args: [], calls: [], kids: [new AgentList({ timer: { every() {} } }, false).drawList({})] }, "agent-t9");
  const Pane = load("sheet-pane/main.js", "Pane",
    { ...world, Button: { new: (id: string) => el("button").id(id) }, View: class {}, props: () => ({ pane: "p" }), home: () => "/home/x", watch: () => null, reader: () => () => ({ state: null }) });
  const header = texts(new Pane().render())[0];
  const Tabs = load("sheet-tabs/main.js",
    "label", { View: class {} });
  return { row: texts(row)[0], header, tab: Tabs(space.tabs[0], pane) };
}

test("the row, the pane header and an unnamed tab call an agent the same", () => {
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

test("the rail is as wide from the tab bar as from the sidebar", () => {
  for (const mod of ["sheet-side", "sheet-tabs"]) {
    const rail = (platform: string) => load(`${mod}/sidebar.js`, "railWidth", { window: () => ({ platform }) })();
    expect([rail("linux"), rail("macos")], mod).toEqual([55, 76]);
  }
});

test("the sidebar and its hairline are the guide's 290, and the guide for mods says the same", () => {
  const layout = JSON.parse(readFileSync(join(import.meta.dir, "../defaults/layouts/main.json"), "utf8"));
  const sidebar = layout.children.find((n: any) => n.id === "sidebar");
  expect(sidebar.size.px + layout.divider.width).toBe(290);
  expect(load("sheet-side/sidebar.js", "DEFAULT_SIDEBAR_WIDTH", {})).toBe(sidebar.size.px);
  const guide = readFileSync(join(import.meta.dir, "../defaults/AGENTS.md"), "utf8");
  expect(guide).toContain(`\`default_size\` (\`{ "px": ${sidebar.size.px} }\``);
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
  const press = call(new SheetSide().searchRow({}), "on_key_down")[0];
  press({ key: "escape" }, { stop_propagation() {} });
  press({ key: "right" }, { stop_propagation() {} });
  expect(ran).toEqual([["pane.focus", {}], ["pane.go", { direction: "right" }]]);
});

// The sheet-side mod with its list classes, over one machine that was rebuilt.
const WHY = 'a different core answers there ("abc")';
function side(part: string, { machines = [{ name: null as string | null }, { name: "vps" }], tree = null as any, lights = false, width = 289, known = [] as any[], asked = [] as string[][], more = {} as Record<string, unknown>, timers = [] as [number, (cx: any) => void][] } = {}) {
  const spaces = [{ id: "lumen", name: "lumen", folder: "/w", active: true, machine: null, tabs: [] }];
  const store: Record<string, unknown> = {};
  const opened: any[] = [];
  const tasks: Promise<unknown>[] = [];
  const cx: any = { focus_handle: () => ({ focus() {}, is_focused: () => false }), timer: { every: (ms: number, fn: any) => timers.push([ms, fn]), after() {} }, notify() {}, stop_propagation() {}, spawn: (fn: any) => tasks.push(fn(cx)) };
  const SheetSide = load("sheet-side/main.js", "SheetSide", {
    ...elements, View: class {}, Button: { new: (id: string) => el("button").id(id) }, ScrollHandle: { new: () => ({ scroll_to_item() {} }) },
    props: () => ({ part }), checking: () => true, nextCommand() {}, layout: () => tree ?? { children: [{ id: "sidebar", size: { px: width } }] },
    spaces: () => spaces, panes: () => [], terminals: () => [], agents: () => [], machines: () => machines.map(m => ({ ...m, layout: "ready" })),
    shared: (k: string) => store[k], setShared: (k: string, v: unknown) => (store[k] = v), layoutOptions: () => ({}), theme: () => ({ ansi6: "#00ffff", dim: "#808080", muted: "#808080" }),
    window: () => ({ platform: lights ? "macos" : "linux" }), updates: () => ({ app: {}, mode: "auto" }), run() {}, setAgentOrder() {}, focused: () => null, keys: () => [], settings: () => ({}), openOverlay: (o: unknown) => opened.push(o),
    hc: async (args: string[]) => { asked.push(args); return { code: 0, stdout: "{}", stderr: "" }; },
    localStorage: { getItem: () => null, setItem() {} }, ...more,
  });
  const view = new SheetSide();
  view.init({}, cx);
  const list = view.spaces ?? view.shelved;
  if (list) list.machines = known;
  return { view, list, store, opened, asked, settle: () => Promise.all(tasks.splice(0)), render: () => view.render(), cx };
}
const REBUILT = [{ name: "vps", target: "me@vps", state: "unreachable", why: WHY }];
const LEGACY_TREE = { children: [{ id: "sidebar", size: { px: 289 }, children: ["top", "spaces", "agents", "foot"].map(part => ({ id: part, content: { mod: "sheet-side", props: { part } } })) }] };

test("a rebuilt machine has Connect in the shelf, closed or open, and it pairs again", async () => {
  const s = side("agents", { known: REBUILT });
  const drawn = s.render();
  const line = find(drawn, "machine-rebuilt-vps");
  expect(texts(line)).toEqual(["vps", "rebuilt", "Connect"]);
  call(find(line, "machine-connect-vps"), "on_click")[0]({}, s.cx);
  await s.settle();
  expect(s.asked.slice(0, 2)).toEqual([["machine", "rm", "vps", "--json"], ["machine", "add", "me@vps", "--name", "vps", "--json"]]);
});

test("a personal copy with its own Spaces block gets the shelf there and once", () => {
  const block = side("spaces", { tree: LEGACY_TREE, known: REBUILT });
  const drawn = block.render();
  expect(find(drawn, "space-lumen")).toBeDefined();
  expect(find(drawn, "machine-rebuilt-vps")).toBeDefined();
  expect(find(drawn, "sheet-new-space")).toBeDefined();
  // The space has a colour, and its folder half of it.
  expect(block.store["space.colors"]).toEqual({ lumen: "ansi6" });
  expect(call(all(find(drawn, "space-lumen")).find(n => n.tag === "svg"), "text_color")[0]).toBe("#40c0c0");
  // The agents' list leaves its own shelf out, and under window buttons the top row is the block's.
  const agents = side("agents", { tree: LEGACY_TREE, known: REBUILT, lights: true }).render();
  for (const id of ["agent-shelf-spaces", "machine-rebuilt-vps", "sheet-search"]) expect(find(agents, id), id).toBeUndefined();
  expect(find(side("spaces", { tree: LEGACY_TREE, lights: true }).render(), "sheet-search")).toBeDefined();
  // Without that block, or with it hidden, the shelf is under the agents.
  const hidden = { children: [{ id: "spaces", hidden: true, content: { mod: "sheet-side", props: { part: "spaces" } } }] };
  for (const tree of [null, hidden]) expect(find(side("agents", { tree, known: REBUILT }).render(), "machine-rebuilt-vps")).toBeDefined();
});

// A personal copy of 0.1.21's own layout, which has no notice about machines.
const OLD = JSON.parse(readFileSync(join(import.meta.dir, "fixtures/main-0.1.21.json"), "utf8"));
const oldCopy = (change: (sidebar: any, lists: any) => void = () => {}) => {
  const tree = structuredClone(OLD), sidebar = tree.children[0];
  change(sidebar, sidebar.children[1]);
  return tree;
};
const SHIPPED = JSON.parse(readFileSync(join(import.meta.dir, "../defaults/layouts/main.json"), "utf8"));

test("a layout without the notice about machines says in the sidebar which one is away, and how to log in", () => {
  const lines = (tree: any, state: string, { part = "spaces", listed = {}, gone = 3000, holds = null as string | null } = {}) => {
    let now = 1_000_000;
    const ran: any[] = [], late: number[] = [];
    const s = side(part, { tree, known: [{ name: "vps", target: "me@vps", state }], more: {
      machines: () => [{ name: null, layout: "ready" }, { name: "vps", layout: "unavailable" }], Date: { now: () => now }, run: (...a: any[]) => ran.push(a),
      agents: () => (holds ? [{ address: `${holds}/t1`, status: "idle", tab: "t" }] : []),
    } });
    Object.assign(s.store, { "machines.link": { vps: state }, "machines.listed": [{ name: "vps", state, ...listed }] });
    s.list.timer = { after: (ms: number) => late.push(ms) };
    const first = find(s.render(), "machine-away-vps");
    now += gone;
    const drawn = s.render();
    return { first, line: find(drawn, "machine-away-vps"), login: find(drawn, "machine-login-vps"), ran, late, s };
  };
  const { first, line, login, late } = lines(oldCopy(), "unreachable");
  // It is told once it has been away for a moment, not while it only dials.
  expect([first, late]).toEqual([undefined, [3000]]);
  expect([texts(line), icons(line), call(line, "tooltip")[0], login]).toEqual([["vps", "Offline"], ["monitor", "wifi-off"], "vps is offline", undefined]);
  expect(texts(lines(oldCopy(), "connecting").line)).toEqual(["vps", "Reconnecting"]);
  // A refused key has the way back in, also from the keyboard.
  const refused = lines(oldCopy(), "needs_login");
  expect(texts(refused.line)).toEqual(["vps", "Key refused", "Log in"]);
  call(refused.login, "on_click")[0]({}, refused.s.cx);
  refused.s.list.keys.items.find((i: any) => i.id === "machine vps").press();
  const asked = ["space.new", { machine: "", name: "Log in to vps", argv: ["hc", "machine", "login", "vps"] }];
  expect(refused.ran).toEqual([asked, asked]);
  // The spaces under the agents say it too, where a copy has the shelf there.
  expect(lines(oldCopy((_s, lists) => lists.children.shift()), "unreachable", { part: "agents" }).line).toBeDefined();
  // The notice says it where the layout has one on screen; hidden it says nothing.
  const float = { id: "machine-notice", content: { mod: "machine-notice" } };
  const floats = (hidden: boolean) => ({ ...oldCopy(), floating: [{ ...float, hidden }] });
  expect(lines(floats(false), "unreachable").line).toBeUndefined();
  expect(lines(floats(true), "unreachable").line).toBeDefined();
  expect(lines(SHIPPED, "needs_login", { part: "agents" }).line).toBeUndefined();
  // As the notice has it: a herd's machine sleeps most of the time, and one that is there for now is not told of.
  const herd = { listed: { network: "home" } };
  expect(lines(oldCopy(), "unreachable", herd).line).toBeUndefined();
  expect(lines(oldCopy(), "unreachable", { ...herd, holds: "vps" }).line).toBeDefined();
  expect(lines(oldCopy(), "needs_login", herd).line).toBeDefined();
  expect(lines(oldCopy(), "unreachable", { listed: { temporary: true } }).line).toBeUndefined();
});

test("only the list of spaces that is on screen asks git and the core, and it asks anew when it comes back", () => {
  const polling = (part: string, tree: any) => {
    const timers: [number, (cx: any) => void][] = [], asked: string[] = [];
    const world = { tree };
    const s = side(part, { more: { checking: () => false, layout: () => world.tree, nextCommand: () => new Promise(() => {}),
      machines: () => [{ name: null, layout: "ready" }], hc: async (args: string[]) => (asked.push(args.join(" ")), { code: 0, stdout: "{}" }), exec: async () => (asked.push("git"), { code: 1, stderr: "" }),
      window: () => ({ platform: "linux", visible: true, active: true }) }, timers });
    const tick = () => { asked.length = 0; timers.forEach(([, fn]) => fn(s.cx)); return [...new Set(asked)].sort(); };
    return { world, tick };
  };
  const all = ["git", "machine ls --json"];
  const hidden = oldCopy(sidebar => (sidebar.hidden = true));
  expect(polling("spaces", oldCopy()).tick()).toEqual(all);
  expect(polling("agents", oldCopy()).tick()).toEqual([]);
  // Neither, with the sidebar hidden: nobody sees them.
  for (const part of ["spaces", "agents"]) expect(polling(part, hidden).tick(), part).toEqual([]);
  // Its own block hidden, the shelf under the agents takes over.
  const folded = oldCopy((_s, lists) => (lists.children[0].hidden = true));
  expect([polling("spaces", folded).tick(), polling("agents", folded).tick()]).toEqual([[], all]);
  const back = polling("spaces", hidden);
  back.tick();
  back.world.tree = oldCopy();
  expect(back.tick()).toEqual(all);
});

test("a menu opened with a key stands by its row in every layout, not where the pointer was left", () => {
  const at = (part: string, tree: any, size: { width: number; height: number }, row: string, { zoom = 1, lights = false } = {}) => {
    const agent = { address: "t1", pane: "p1", tab: "tb", space: "lumen", space_name: "lumen", status: "blocked", since: 1, seq: 1, title: "", program: { name: "Codex", agent: true } };
    const s = side(part, { tree, lights, more: { agents: () => [agent], terminals: () => [{ address: "t1", state: "live", report: { state: "blocked", kind: "question" }, labels: {}, turn: 1 }], settings: () => ({ zoom }),
      globalThis: { window: { viewport_size: () => ({ width: 1280 * zoom, height: 800 * zoom }) } } } });
    const drawn = s.render();
    const sized = find(drawn, part === "spaces" ? "spaces-part" : "agents-part");
    call(sized, "on_size_change")[0]({ width: size.width * zoom, height: size.height * zoom }, s.cx);
    if (part === "agents" && find(drawn, "sheet-list")) call(find(drawn, "sheet-list"), "on_size_change")[0]({ height: size.height * zoom }, s.cx);
    s.render();
    const keys = (s.view.spaces ?? s.view.agents).keys;
    keys.at = row;
    keys.press({ key: "f10", modifiers: { shift: true } }, s.cx);
    return s.opened.at(-1).at;
  };
  // 0.1.21: Spaces under the top row of 46 and its own heading of 32; the agents end over the footer of 32.
  expect(at("spaces", oldCopy(), { width: 268, height: 360 }, "space lumen")).toEqual({ x: 216, y: 46 + 32 + 33 });
  expect(at("agents", oldCopy(), { width: 268, height: 361 }, "t1")).toEqual({ x: 216, y: 800 - 32 - 361 + 33 });
  expect(at("agents", oldCopy(), { width: 268, height: 361 }, "t1", { zoom: 1.5 })).toEqual({ x: 324, y: 1.5 * (800 - 32 - 361 + 33) });
  // The shipped layout, also with the window's own buttons over its top row, and a sidebar on the right.
  expect(at("agents", SHIPPED, { width: 289, height: 754 }, "t1")).toEqual({ x: 216, y: 46 + 33 });
  expect(at("agents", SHIPPED, { width: 289, height: 754 }, "t1", { lights: true })).toEqual({ x: 216, y: 46 + 46 + 33 });
  const right = { ...SHIPPED, children: [...SHIPPED.children].reverse() };
  expect(at("agents", right, { width: 289, height: 754 }, "t1")).toEqual({ x: 1280 - 289 + 216, y: 46 + 33 });
  // The rail's cells have theirs at its end.
  const rail = structuredClone(SHIPPED);
  rail.children[0].size.px = 55;
  expect(at("agents", rail, { width: 55, height: 754 }, "t1")).toEqual({ x: 55, y: 46 + 2 });
  // Where the layout doesn't tell, at the pointer.
  expect(at("agents", { floating: [{ id: "f", content: { mod: "sheet-side", props: { part: "agents" } } }] }, { width: 289, height: 300 }, "t1")).toBeUndefined();
});

test("a personal copy's footer is the machine switcher, also with one computer: never an empty strip", () => {
  const foot = side("foot");
  const drawn = foot.render();
  call(find(drawn, "sheet-machines"), "on_click")[0]();
  expect(foot.opened.map(o => o.props.menu)).toEqual(["machines"]);
  expect(find(drawn, "sheet-settings")).toBeUndefined();
  expect(texts(find(side("foot", { machines: [{ name: null }] }).render(), "sheet-machines"))).toEqual(["This computer"]);
});

test("the Machines menu goes to each machine and makes a space on any of them", () => {
  const ran: unknown[][] = [];
  const SidebarMenu = load("sheet-side/menus.js", "SidebarMenu", {
    ...elements, ScrollHandle: { new: () => ({}) }, spaces: () => [{ id: "s", active: true, machine: null }, { id: "r", machine: "vps" }],
    machines: () => [{ name: null }, { name: "vps" }], shared: () => null, run: (...a: unknown[]) => ran.push(a), closeOverlay() {}, props: () => ({ overlay: "o" }),
  });
  const items = new SidebarMenu({ menu: "machines" }, { focus_handle: () => ({ focus() {} }), spawn() {}, notify() {} }).machines();
  expect(items.map((i: any) => i.key ?? i.label)).toEqual(["machine:", "machine:vps", "new:", "new:vps", "Connect a machine", "Manage machines"]);
  items.slice(1, 4).forEach((i: any) => i.action());
  expect(ran).toEqual([["space.select", { id: "r" }], ["space.new", { machine: "" }], ["space.new", { machine: "vps" }]]);
});

test("the Machines menu says which machine is away, makes no space there, and leads back into one that refused the key", () => {
  const ran: unknown[][] = [];
  const known = { laptop: "unreachable", vps: "needs_login", nas: "connecting" };
  const SidebarMenu = load("sheet-side/menus.js", "SidebarMenu", {
    ...elements, ScrollHandle: { new: () => ({}) }, spaces: () => [{ id: "s", active: true, machine: null, tabs: [] }, { id: "l", machine: "laptop", tabs: [] }], terminals: () => [], panes: () => [],
    machines: () => [{ name: null, layout: "ready" }, ...Object.keys(known).map(name => ({ name, layout: "unavailable" }))], shared: (k: string) => (k === "machines.link" ? known : null),
    run: (...a: unknown[]) => ran.push(a), closeOverlay() {}, props: () => ({ overlay: "o" }),
  });
  const menu = new SidebarMenu({ menu: "machines" }, { focus_handle: () => ({ focus() {} }), spawn() {}, notify() {} });
  const drawn = menu.render({});
  const said = (id: string) => texts(find(drawn, `menu-item-${id}`));
  expect([said("machine:laptop"), said("machine:vps"), said("machine:nas")]).toEqual([["laptop", "Offline"], ["vps", "Key refused"], ["nas", "Reconnecting"]]);
  expect(menu.items().map((i: any) => i.key ?? i.label).filter((key: string) => /^(new|login):/.test(key))).toEqual(["login:vps", "new:"]);
  // The one with a space is still gone to: its last screens are there. The others have nothing to show.
  expect(["laptop", "vps", "nas"].map(name => Boolean(call(find(drawn, `menu-item-machine:${name}`), "on_click")))).toEqual([true, false, false]);
  call(find(drawn, "menu-item-login:vps"), "on_click")[0]({}, { notify() {} });
  expect(ran).toEqual([["space.new", { machine: "", name: "Log in to vps", argv: ["hc", "machine", "login", "vps"] }]]);
});

test("a panel draws its own head unless the layout's bar draws it over it", () => {
  const inBar = load("sheet-tabs/panel-head.js", "inBar", {});
  const bar = BAR, panel = { id: "panel", children: [{ id: "panel-body" }] };
  expect(inBar({ children: [bar, panel] })).toBe(true);
  expect(inBar({ children: [panel] })).toBe(false);
  expect(inBar({ children: [bar] })).toBe(false);
  expect(inBar({ children: [{ ...bar, hidden: true }, panel] })).toBe(false);
  expect(inBar({ children: [bar, { ...panel, hidden: true }] })).toBe(false);
  expect(inBar(JSON.parse(readFileSync(join(import.meta.dir, "../defaults/layouts/main.json"), "utf8").replace('"hidden": true', '"hidden": false')))).toBe(true);
  // A person's own copy of the bar has the head too.
  expect(inBar({ children: [{ ...bar, content: { mod: "sheet-tabs-copy" } }, panel] })).toBe(true);
  // Not over a panel with something beside it, or beside the bar itself.
  const row = (...children: any[]) => ({ type: "row", children });
  expect(inBar({ children: [bar, row({ id: "main" }, panel, { id: "sheet-right-margin", size: { px: 8 } })] })).toBe(false);
  expect(inBar({ children: [bar, row({ id: "main" }, panel, { id: "sheet-right-margin", hidden: true })] })).toBe(true);
  expect(inBar({ children: [bar, row(panel, { id: "main" })] })).toBe(false);
  expect(inBar(row({ children: [bar, { id: "main" }] }, panel))).toBe(false);
});

test("the bar has the head exactly where the panel leaves it out, and its window buttons with it", () => {
  const drawn = (tree: any) => {
    const root = tabs(["a"], null, null, { tree, width: 1000, more: { window: () => ({ buttons: true }) } });
    return [Boolean(find(root, "panel-head")), all(root).filter(n => n.nid === "close-window").length];
  };
  const flush = shownBar({}), margin = shownBar({});
  margin.children[1].children!.push({ id: "sheet-right-margin" } as any);
  expect([drawn(flush), drawn(margin)]).toEqual([[true, 1], [false, 1]]);
});

test("an older copy's left margin follows its sidebar, and no other layout is asked to change", () => {
  const asked = (sidebar: boolean, margin?: boolean) => {
    const ran: unknown[][] = [], tree = shownBar({ hidden: true });
    tree.children.unshift({ id: "sidebar", hidden: sidebar, size: { px: 289 } } as any);
    if (margin !== undefined) tree.children.push({ id: "sheet-left-margin", hidden: margin } as any);
    tabs(["a"], null, null, { tree, more: { run: (...a: unknown[]) => ran.push(a) } });
    return ran;
  };
  expect(asked(false, false)).toEqual([["layout.hide", { id: "sheet-left-margin" }]]);
  expect(asked(true, true)).toEqual([["layout.show", { id: "sheet-left-margin" }]]);
  expect([asked(false, true), asked(true, false), asked(true), asked(false)]).toEqual([[], [], [], []]);
});

test("the panel's one button closes whichever view is open, and is Files where only that is offered", () => {
  const press = (tree: any, offered: string[] | null = null) => {
    const ran: unknown[][] = [];
    const root = tabs(["a"], null, null, { tree, width: 1000, more: { run: (...a: unknown[]) => ran.push(a), shared: (k: string) => (k === "workspace.panels" ? offered : null) } });
    const button = find(root, "panel-changes") ?? find(root, "panel-files");
    if (button) call(button, "on_click")[0]({}, { timer: { after() {} } });
    return [button && call(button, "accessibility_label")[0], ran];
  };
  const opens = (child: string) => [["layout.select", { stack: "panel-body", child }], ["layout.show", { id: "panel" }]], closes = [["layout.hide", { id: "panel" }]];
  expect(press(shownBar({ hidden: true }))).toEqual(["Changes", opens("changes")]);
  expect(press(shownBar({ active: "changes" }))).toEqual(["Changes", closes]);
  expect(press(shownBar({ active: "files" }))).toEqual(["Files", closes]);
  expect(press(shownBar({ hidden: true }), ["files"])).toEqual(["Files", opens("files")]);
  expect(press(shownBar({ hidden: true }), [])).toEqual([undefined, []]);
});

test("the commands of the bar open, turn and close the panel, and leave a layout without it alone", () => {
  const does = (tree: any, view: string, offered: string[] | null = null) => {
    const ran: unknown[][] = [];
    tabs(["a"], null, null, { view: true, tree, more: { run: (...a: unknown[]) => ran.push(a), shared: (k: string) => (k === "workspace.panels" ? offered : null) } }).togglePanel(view, { timer: { after() {} } });
    return ran.map(([command, args]: any) => [command, args.child].filter(Boolean).join(" "));
  };
  expect(does(shownBar({ hidden: true }), "files")).toEqual(["layout.select files", "layout.show"]);
  expect(does(shownBar({ active: "changes" }), "files")).toEqual(["layout.select files", "layout.show"]);
  expect(does(shownBar({ active: "files" }), "files")).toEqual(["layout.hide"]);
  expect([does({ children: [BAR] }, "files"), does(shownBar({}), "other")]).toEqual([[], []]);
  // A panel the person left out isn't opened by its command, but one that is open closes.
  expect([does(shownBar({ hidden: true }), "files", ["changes"]), does(shownBar({ active: "changes" }), "files", ["changes"])]).toEqual([[], []]);
  expect(does(shownBar({ active: "files" }), "files", ["changes"])).toEqual(["layout.hide"]);
});

test("a folder's colour stays under every state's, and is seen on its ground, in both themes", () => {
  const { tint, PALETTE } = load("sheet-side/spaces.js", "{ tint, PALETTE }", {});
  const rgb = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  const strength = (hex: string) => Math.max(...rgb(hex)) - Math.min(...rgb(hex));
  const light = (hex: string) => rgb(hex).map(c => ((c /= 255) <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
  for (const name of ["onyx", "chalk"]) {
    const { ansi, background, colors } = JSON.parse(readFileSync(join(import.meta.dir, `../defaults/themes/${name}.json`), "utf8"));
    const least = Math.min(...["blocked", "ask", "working", "done", "error"].map(state => strength(colors[state])));
    const inks = PALETTE.map(([token]: string[]) => tint(ansi[Number(token.slice(4))], colors.dim));
    for (const ink of inks) {
      expect(strength(ink), `${name} ${ink}`).toBeLessThan(least);
      const [a, b] = [light(ink), light(background)].sort((x, y) => y - x);
      expect((a + 0.05) / (b + 0.05), `${name} ${ink}`).toBeGreaterThan(3);
    }
    // Still told apart.
    expect(new Set(inks).size).toBe(PALETTE.length);
  }
  // A colour that isn't one is left as it is.
  expect(tint("cyan", "#808080")).toBe("cyan");
});

test("an older copy's narrow Spaces block marks each space under its machine, and one that refused the key logs in", () => {
  const known = [{ name: "vps", target: "me@vps", state: "needs_login" }];
  const s = side("spaces", { tree: { children: [{ id: "sidebar", size: { px: 55 }, children: [{ id: "spaces", content: { mod: "sheet-side", props: { part: "spaces" } } }] }] }, known });
  const drawn = s.render();
  expect(all(drawn).map(n => n.nid).filter(id => /^(space|machine)-/.test(id ?? ""))).toEqual(["machine-local", "space-lumen", "machine-vps", "machine-new-vps"]);
  expect(call(find(drawn, "machine-vps"), "on_click")).toBeDefined();
  expect(call(find(drawn, "machine-local"), "on_click")).toBeUndefined();
});

test("pane gaps keep square panes with an outline that is seen in both themes, the same space around them as between them", () => {
  const read = (path: string) => JSON.parse(readFileSync(join(import.meta.dir, "../defaults", path), "utf8"));
  const layout = read("layouts/main.json");
  expect(Object.keys(layout.options)).not.toContain("style");
  for (const gap of [4, 8, 12]) {
    const set = layout.options.pane_gaps.set[gap];
    expect(set).toEqual({ main: { background: "chrome", padding: gap, content: { pane: { gap, border: { width: 1, color: "border" } } } } });
  }
  expect(JSON.stringify(layout)).not.toMatch(/corners|veil|pane_line|"card"/);
  // The ground is the same on both sides, so the line alone tells a pane's edge.
  const light = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
  for (const name of ["onyx", "chalk"]) {
    const { colors } = read(`themes/${name}.json`);
    const [a, b] = [light(colors.border), light(colors.chrome)].sort((x, y) => y - x);
    expect((a + 0.05) / (b + 0.05), name).toBeGreaterThan(1.25);
  }
});

test("More has the dot of a waiting update on the rail too", () => {
  const dot = (app: object, mode: string, width: number) => {
    const s = side("agents", { tree: { children: [{ id: "sidebar", size: { px: width }, children: [{ id: "agents", content: { mod: "sheet-side" } }] }] }, more: { updates: () => ({ app, mode }) } });
    const more = find(width < 160 ? s.render() : s.view.searchRow({ accent: "blue" }), "sheet-more");
    return all(more).filter(n => call(n, "size")?.[0] === 5).length;
  };
  for (const width of [55, 289]) {
    expect(dot({}, "auto", width), String(width)).toBe(0);
    expect(dot({ available: "2", downloading: true }, "auto", width), String(width)).toBe(0);
    expect(dot({ available: "2" }, "notify", width), String(width)).toBe(1);
    expect(dot({ ready: "2" }, "auto", width), String(width)).toBe(1);
  }
});

test("the tab on screen is there at every width, with letters, and only then does a closed panel's button go", () => {
  const { fit, HELD } = load("sheet-tabs/breadcrumb.js", "{ fit, HELD }", {});
  for (let room = -200; room < 1000; room += 3) for (const tabs of [[120], [140, 160, 150, 90], [30, 30]]) {
    const plan = fit({ project: 87, tabs, active: tabs.length - 1, word: 35, plain: tabs.at(-1), room });
    expect(plan.active, `${room} ${tabs}`).toBeGreaterThanOrEqual(Math.min(HELD, tabs.at(-1)!));
    expect(plan.project, `${room} ${tabs}`).toBeGreaterThanOrEqual(0);
  }
  for (let width = 20; width < 400; width += 7) for (const open of [false, true]) {
    const bar = tabs(["Booking sheet", "docs"], null, null, { width, open });
    expect(call(find(bar, "tab-t0"), "max_w")?.[0] ?? 999, String(width)).toBeGreaterThanOrEqual(HELD);
    // Its strip can't be squeezed below that either.
    if (!icons(find(bar, "tab-t0")).length) expect(call(find(bar, "tab-strip"), "min_w")[0], String(width)).toBeGreaterThanOrEqual(HELD);
    // An open panel always keeps the button that closes it.
    expect(Boolean(find(bar, "panel-changes")), `${width} ${open}`).toBe(open || width - 18 - 14 - 32 - 8 >= HELD);
  }
});

test("the tab on screen has its close button under the pointer, where its icon was, and nothing moves", () => {
  const ran: unknown[][] = [], timers: (() => void)[] = [];
  let now = 1000, active = 0;
  const cx: any = { notify() {}, stop_propagation() {}, timer: { every() {}, after: (_ms: number, fn: any) => timers.push(() => fn(cx)) } };
  const bar = (names: string[]) => {
    active = 0;
    const view = tabs(names, null, null, { view: true, more: {
      spaces: () => [{ id: "s1", name: "lumen", active: true, tabs: names.map((name, i) => ({ id: `t${i}`, name, named: true, active: i === active })) }],
      run: (...a: unknown[]) => ran.push(a), Date: { now: () => now }, keys: () => [{ section: "global", action: "tab.close", keys: "ctrl-shift-w" }], window: () => ({ platform: "linux" }),
    } });
    const hover = (id: string, on = true) => call(find(view.render(cx), id), "on_hover")[0](on, cx);
    return { view, hover, draw: () => view.render(cx) };
  };
  const two = bar(["agents", "docs"]);
  expect(icons(find(two.draw(), "tab-t0"))).toEqual(["app-window"]);
  two.hover("tab-t0");
  const tab = find(two.draw(), "tab-t0"), button = find(tab, "tab-close-t0");
  expect([icons(tab), texts(tab)]).toEqual([["x"], ["agents"]]);
  // A button of the design, in a slot as wide as the icon.
  expect([button.tag, call(button, "size")[0], call(button, "accessibility_label")[0], button.calls.findLast(([k]: [string]) => k === "tooltip")[1][0]])
    .toEqual(["button", 28, "Close tab", "Close tab · Ctrl ⇧ W"]);
  expect(call(all(tab).find(n => n.kids.includes(button)), "size")[0]).toBe(16);
  expect(call(tab, "w")).toBeUndefined();
  // The same command as the menu's Close, so the same question.
  call(button, "on_click")[0]({}, cx);
  // Letting go of it doesn't also select the tab.
  call(tab, "on_mouse_up")[1]({}, cx);
  expect(ran).toEqual([["tab.close", { id: "t0" }]]);
  // Another tab under the pointer has none, and leaving takes it away.
  two.hover("tab-t1");
  expect(find(two.draw(), "tab-close-t1")).toBeUndefined();
  two.hover("tab-t1", false);
  expect(icons(find(two.draw(), "tab-t0"))).toEqual(["app-window"]);
  // Pressing a tab brings it up: a double click there must not close it.
  two.hover("tab-t1");
  active = 1;
  expect(find(two.draw(), "tab-close-t1")).toBeUndefined();
  expect(timers.length).toBe(1);
  two.draw();
  expect(timers.length).toBe(1);
  now += 501;
  timers.splice(0).forEach(fire => fire());
  expect(find(two.draw(), "tab-close-t1")).toBeDefined();
  // The only tab has no icon: the slash before it gives its place, and the name is whole.
  const one = bar(["agents"]);
  const end = (on: boolean) => { call(find(one.draw(), "tab-end"), "on_hover")[0](on, cx); return find(one.draw(), "tab-end"); };
  const lone = end(true), cross = find(lone, "tab-close-t0"), dash = (n: any) => all(n).find(x => x.kids.includes("/"));
  expect([call(cross, "accessibility_label")[0], dash(lone).calls.findLast(([k]: [string]) => k === "opacity")[1][0], call(find(lone, "tab-t0"), "w")]).toEqual(["Close tab and its space", 0, undefined]);
  // Drawn last: it lies on the start of the tab, whose press would take its own.
  expect(lone.kids.at(-1)).toBe(cross);
  expect(dash(end(false)).calls.findLast(([k]: [string]) => k === "opacity")[1][0]).toBe(0.7);
  // Cut and behind a count it has neither: at its end, inside the width it had, where the name can spare it.
  const cutAt = (width: number) => {
    const s = bar(["docs", "a name that is long"]);
    active = 1;
    s.view.rowWidth = width;
    s.draw();
    now += 501;
    s.hover("tab-t1");
    return find(s.draw(), "tab-t1");
  };
  const cut = cutAt(330);
  expect([icons(cut), call(cut, "w")]).toEqual([["x"], call(cut, "max_w")]);
  expect(icons(cutAt(130))).toEqual([]);
});

test("a tab that went from under the pointer with its space has no close button when it is back", () => {
  let at = 0;
  const names = [["agents"], ["docs"], ["api", "web"]];
  const cx: any = { notify() {}, stop_propagation() {}, timer: { every() {}, after() {} } };
  const view = tabs([], null, null, { view: true, more: {
    spaces: () => names.map((tabs, s) => ({ id: `s${s}`, name: `space${s}`, active: s === at, tabs: tabs.map((name, i) => ({ id: `${s}${i}`, name, named: true, active: i === 0 })) })), Date: { now: () => 5000 }, keys: () => [], window: () => ({ platform: "linux" }),
  } });
  const closes = (id: string) => { view.settledAt = 0; const now = view.render(cx); view.settledAt = 0; return Boolean(find(view.render(cx), `tab-close-${id}`)) && Boolean(now); };
  for (const [space, box, id] of [[0, "tab-end", "00"], [2, "tab-20", "20"]] as const) {
    at = space;
    call(find(view.render(cx), box), "on_hover")[0](true, cx);
    expect(closes(id), id).toBe(true);
    // A key goes to another space: the tab is gone before GPUI can say that the pointer left it.
    at = 1;
    view.render(cx);
    at = space;
    expect(closes(id), id).toBe(false);
  }
});

// ---- the sidebar in a narrow window. The layout and what is stored outlive a
// restart; a command changes the layout after the draw that ran it.
function narrowing({ mode = "rail", px = 289, hidden = false, stored = {} as Record<string, unknown>, holds = "sheet-side" } = {}) {
  const sidebar: any = { id: "sidebar", hidden, size: { px }, children: [{ id: "agents", content: { mod: holds } }] };
  const world = { width: 1300, mode, deaf: false, name: "main", from: null as string | null };
  const ran: string[] = [], late: (() => void)[] = [];
  let timers: { ms: number; fn: (cx: any) => void }[] = [], redraw = false;
  const cx: any = { notify: () => (redraw = true), timer: { every() {}, after: (ms: number, fn: any) => timers.push({ ms, fn }) } };
  const Tabs = load("sheet-tabs/main.js", "Tabs", {
    ...elements, View: class {}, Keeper: class { count() {} }, ScrollHandle: { new: () => ({}) }, Button: { new: (id: string) => el("button").id(id) },
    globalThis: { window: { viewport_size: () => ({ width: world.width * 1.25, height: 800 }) } }, settings: () => ({ zoom: 1.25 }),
    window: () => ({ platform: "linux" }), props: () => null, theme: () => ({}), layout: () => ({ ...(world.from ? { cloned_from: { name: world.from } } : {}), children: [sidebar, { id: "tabs", content: { mod: "sheet-tabs" } }] }), layoutOptions: () => ({ sidebar_button: world.mode }),
    spaces: () => [], panes: () => [], agents: () => [], terminals: () => [], machines: () => [], focused: () => null, checking: () => false, nextCommand: () => new Promise(() => {}),
    shared: (k: string) => (k === "layout" ? world.name : stored[k]), setShared: (k: string, v: unknown) => (stored[k] = JSON.parse(JSON.stringify(v))), localStorage: { getItem: () => null, setItem() {} },
    run: (name: string, args: any) => {
      ran.push(name === "layout.resize" ? `${args.px}` : name.slice(7));
      late.push(() => { if (world.deaf) return; if (name === "layout.resize") sidebar.size = { px: args.px }; else sidebar.hidden = name === "layout.hide"; });
    },
  });
  let view: any;
  const start = () => { timers = []; view = new Tabs(); view.init({}, { ...cx, spawn() {} }); };
  // Draws, lets commands land and timers run, until nothing is left to do.
  const settle = () => {
    for (let i = 0; i < 12; i++) {
      redraw = false;
      view.render(cx);
      // A draw between a command and what it does.
      if (late.length) view.render(cx);
      late.splice(0).forEach(land => land());
      const due = timers.sort((a, b) => a.ms - b.ms);
      timers = [];
      view.render(cx);
      due.forEach(({ fn }) => fn(cx));
      if (!redraw && !late.length && !timers.length) return ran.splice(0);
    }
    throw new Error("it never settles");
  };
  const at = (width: number) => { world.width = width; return settle(); };
  const now = () => (sidebar.hidden ? "hidden " : "") + sidebar.size.px;
  start();
  settle();
  return { world, sidebar, stored, start, settle, at, now, draw: () => view.render(cx), toggle: () => { load("sheet-side/sidebar.js", "toggleSidebar", { layout: () => ({ children: [sidebar] }), layoutOptions: () => ({ sidebar_button: world.mode }), window: () => ({ platform: "linux" }),
    shared: (k: string) => (k === "layout" ? "main" : stored[k]), setShared: (k: string, v: unknown) => (stored[k] = v),
    run: (name: string, args: any) => { if (name === "layout.resize") sidebar.size = { px: args.px }; else sidebar.hidden = name === "layout.hide"; } })(); return settle(); } };
}

test("a narrow window folds the sidebar once, and gives it back its own width when it grows", () => {
  const w = narrowing({ px: 320 });
  expect([w.at(1000), w.now()]).toEqual([[], "320"]);
  expect([w.at(899), w.now()]).toEqual([["55"], "55"]);
  // Further, and between the two edges, nothing changes.
  for (const width of [800, 600, 899, 939]) expect([w.at(width), w.now()], String(width)).toEqual([[], "55"]);
  expect([w.at(940), w.now()]).toEqual([["320"], "320"]);
  expect([w.at(920), w.now()]).toEqual([[], "320"]);
  // Again the next time.
  expect([w.at(800), w.now()]).toEqual([["55"], "55"]);
});

test("a size the window only passes through folds nothing", () => {
  const w = narrowing();
  w.world.width = 700;
  w.draw();
  expect([w.at(1200), w.now(), w.stored[JSON.stringify(["sidebar.narrow", "main"])]]).toEqual([[], "289", undefined]);
});

test("a sidebar the person opens in a narrow window stays open, and one folded or hidden before stays so", () => {
  const w = narrowing();
  w.at(800);
  w.toggle();
  expect(w.now()).toBe("289");
  for (const width of [700, 850, 1200]) expect([w.at(width), w.now()]).toEqual([[], "289"]);
  // Opened and folded again by hand: that is their rail now.
  w.at(800);
  w.toggle();
  w.toggle();
  expect([w.at(1200), w.now()]).toEqual([[], "55"]);
  for (const chosen of [{ px: 55 }, { hidden: true }]) {
    const c = narrowing(chosen), was = c.now();
    expect([c.at(800), c.at(1200), c.now()]).toEqual([[], [], was]);
    // Nor is it folded once they open it while narrow.
    c.at(800);
    c.toggle();
    expect([c.at(700), c.now()]).toEqual([[], "289"]);
  }
});

test("a layout duplicated while the window has its sidebar folded unfolds as the original does", () => {
  for (const mode of ["rail", "hide"]) {
    const w = narrowing({ px: 300, mode });
    w.at(800);
    Object.assign(w.world, { name: "main-copy", from: "main" });
    expect([w.settle(), w.at(1200), w.now()], mode).toEqual([[], [mode === "hide" ? "show" : "300"], "300"]);
    // From then on it is its own: what the original does later is not taken over.
    w.stored[JSON.stringify(["sidebar.narrow", "main"])] = { by: "window", did: mode, px: 55, from: 200 };
    w.sidebar.size = { px: 55 };
    expect([w.at(1100), w.now()], mode).toEqual([[], "55"]);
  }
  // One whose sidebar the person had on the rail when it was duplicated stays there.
  const own = narrowing({ px: 55 });
  Object.assign(own.world, { name: "main-copy", from: "main" });
  own.settle();
  own.stored[JSON.stringify(["sidebar.narrow", "main"])] = { by: "window", did: "rail", px: 55, from: 300 };
  expect([own.at(800), own.at(1200), own.now()]).toEqual([[], [], "55"]);
});

test("hiding a sidebar the window folded keeps it hidden, and it comes back at its own width", () => {
  const w = narrowing({ px: 300 });
  w.at(800);
  w.sidebar.hidden = true;
  w.settle();
  expect([w.at(1200), w.now()]).toEqual([["300"], "hidden 300"]);
});

test("a restart goes on from where it was: folded by the window, or opened by the person", () => {
  const folded = narrowing();
  folded.at(800);
  folded.start();
  expect([folded.settle(), folded.now()]).toEqual([[], "55"]);
  folded.start();
  // The next window opens wide.
  expect([folded.at(1300), folded.now()]).toEqual([["289"], "289"]);
  const opened = narrowing();
  opened.at(800);
  opened.toggle();
  opened.start();
  expect([opened.settle(), opened.now()]).toEqual([[], "289"]);
});

test("where the Sidebar button hides, a narrow window hides, also when that was set while it is folded", () => {
  const w = narrowing({ mode: "hide" });
  expect([w.at(800), w.now()]).toEqual([["hide"], "hidden 289"]);
  expect([w.at(1200), w.now()]).toEqual([["show"], "289"]);
  // Shown by hand while narrow it stays.
  w.at(800);
  w.toggle();
  expect([w.settle(), w.at(1200), w.now()]).toEqual([[], [], "289"]);
  const turned = narrowing();
  turned.at(800);
  turned.world.mode = "hide";
  turned.settle();
  expect(turned.now()).toBe("hidden 289");
  turned.world.mode = "rail";
  turned.settle();
  expect(turned.now()).toBe("55");
  turned.world.mode = "hide";
  turned.settle();
  expect([turned.at(1200), turned.now()]).toEqual([["show"], "289"]);
});

test("a layout whose sidebar has no rail, or refuses to be sized, is left alone", () => {
  const other = narrowing({ holds: "my-notes" });
  expect([other.at(800), other.now()]).toEqual([[], "289"]);
  const fixed = narrowing();
  fixed.world.deaf = true;
  expect(fixed.at(800)).toEqual(["55"]);
  // Asked once, never again.
  expect([fixed.at(700), fixed.at(1200), fixed.now()]).toEqual([[], [], "289"]);
});
