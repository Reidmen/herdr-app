// The flat frame around the list: the sidebar's top row and More menu, the
// Spaces shelf, the breadcrumb with its changes, and the pane header.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const strip = (path: string) => readFileSync(join(import.meta.dir, "..", path), "utf8")
  .replace(/^import [\s\S]*?;\n/gm, "").replace(/^export default /gm, "").replace(/^export /gm, "");
const load = (code: string, give: string, globals: Record<string, unknown>) =>
  new Function(...Object.keys(globals), `${code}\nreturn ${give};`)(...Object.values(globals));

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
  const ran: string[] = [], opened: any[] = [];
  const SheetSide = load(strip("defaults/mods/sheet-side/main.js"), "SheetSide", {
    ...elements, View: class {}, icon: (name: string) => el("svg", `${name}.svg`), formatShortcut: () => "",
    keys: () => [], updates: () => ({ app: {}, mode: "auto" }), run: (c: string) => ran.push(c), openOverlay: (o: unknown) => opened.push(o),
  });
  const view = new SheetSide();
  const row = view.flatTop({}, false);
  const [search, more, add] = ["sheet-search", "sheet-more", "sheet-new"].map(id => find(row, id));
  expect([search, more, add].map(b => call(b, "accessibility_label")[0])).toEqual(["Search", "More", "New"]);
  expect([search, more, add].map(icons)).toEqual([["search"], ["ellipsis"], ["plus"]]);
  call(search, "on_click")[0]();
  call(more, "on_click")[0]();
  call(add, "on_click")[0]();
  expect(ran).toEqual(["app.palette"]);
  expect(opened.map(o => [o.mod, o.props?.menu])).toEqual([["sheet-side", "more"], ["new-menu", undefined]]);
});

test("More holds what the footer and the toggle held", () => {
  const ran: string[] = [];
  let folded = 0;
  const SidebarMenu = load(strip("defaults/mods/sheet-side/menus.js"), "SidebarMenu", {
    ...elements, ScrollHandle: { new: () => ({}) }, coreMachines: async () => [],
    spaces: () => [{ id: "s", active: true, machine: null }], machines: () => [{ name: null }, { name: "vps" }],
    shared: () => null, run: (c: string) => ran.push(c), closeOverlay() {}, props: () => ({ overlay: "o" }),
    sidebarMode: () => "rail", toggleSidebar: () => folded++,
  });
  const menu = new SidebarMenu({ menu: "more" }, { focus_handle: () => ({ focus() {} }), spawn() {}, notify() {} });
  const items = menu.moreItems();
  expect(items.map((i: any) => i.label)).toEqual(["Settings", "Keys", "Fold sidebar", "This computer", "vps", "Add a machine", "Manage machines"]);
  items[0].action(); items[1].action(); items[2].action();
  expect(ran).toEqual(["app.settings", "app.help"]);
  expect(folded).toBe(1);
});

type Report = { state: string; kind?: string } | null;
function shelf(open: Record<string, boolean>, spaceList: { name: string; reports: Report[]; active?: boolean; machine?: string }[], machineState = "connected", about = {}) {
  const spaces = spaceList.map((s, i) => ({ id: s.name, name: s.name, folder: `/w/${s.name}`, active: s.active, machine: s.machine ?? null, tabs: [{ id: `tab${i}` }] }));
  const panes = spaceList.flatMap((s, i) => s.reports.map((_, j) => ({ tab: `tab${i}`, terminal: `${s.name}${j}`, cwd: `/w/${s.name}` })));
  const terminals = spaceList.flatMap(s => s.reports.map((report, j) => ({ address: `${s.name}${j}`, state: "live", report, turn: 1, labels: {} })));
  const agents = terminals.filter(t => t.report).map(t => ({
    address: t.address, status: t.report!.state === "working" ? "working" : t.report!.state === "done" ? "done" : "blocked", since: Date.now(),
  }));
  const remotes = [...new Set(spaceList.map(s => s.machine).filter(Boolean))];
  const SpaceList = load(strip("defaults/mods/sheet-side/reason.js") + strip("defaults/mods/sheet-side/spaces.js"), "SpaceList", {
    ...elements, spaces: () => spaces, panes: () => panes, terminals: () => terminals, agents: () => agents,
    machines: () => [{ name: null, layout: "ready" }, ...remotes.map(name => ({ name, layout: "ready" }))],
    shared: () => null, setShared() {}, run() {}, checking: () => true, layoutOptions: () => ({}),
    localStorage: { getItem: () => null, setItem() {} },
  });
  const view = new SpaceList({ timer: { every() {} } }, false);
  view.git = Object.fromEntries(spaces.map(s => [JSON.stringify([s.machine, s.folder]), { name: s.name, branch: "main", ahead: 0, behind: 0, repo: s.name }]));
  view.machines = remotes.map(name => ({ name, state: machineState, ...about }));
  const list = { shelves: open, shelf: (_t: unknown, s: { id: string; word: string }, count: number) => el("shelf").id(`shelf-${s.id}`).child(s.word).child(String(count)) };
  return view.flatShelf({}, list) as any[];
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

test("spaces without an agent fold under Empty spaces, the one on screen never", () => {
  expect(texts(shelf({ spaces: true }, SPACES).at(-1))).toEqual(["Empty spaces", "1"]);
  const open = shelf({ spaces: true, empty: true }, SPACES);
  expect(open.map(r => r.nid)).toContain("space-quiet");
  const onScreen = shelf({ spaces: true }, [{ name: "quiet", active: true, reports: [null] }]);
  expect(onScreen.map(r => r.nid)).toEqual(["shelf-spaces", "space-quiet"]);
});

test("a connected machine has one mark, a lost one says so", () => {
  const remote = [{ name: "deploy", machine: "vps", reports: [null], active: true }];
  expect(shelf({ spaces: true }, remote).map(r => r.nid)).toEqual(["shelf-spaces", "space-deploy"]);
  const lost = shelf({ spaces: true }, remote, "unreachable");
  const head = lost.find(r => r.nid === "machine-vps");
  expect(texts(head)).toEqual(["vps", "unreachable"]);
  expect(icons(head)).toEqual(["monitor"]);
  // No dot beside the glyph.
  expect(all(head).some(n => call(n, "size")?.[0] === 6)).toBe(false);
});

test("the closed Spaces shelf still shows the machines that need a hand, and only those", () => {
  const remote = [{ name: "deploy", machine: "vps", reports: [null], active: true }];
  expect(shelf({}, remote).map(r => r.nid)).toEqual(["shelf-spaces"]);
  expect(shelf({}, remote, "unreachable").map(r => r.nid)).toEqual(["shelf-spaces", "machine-vps"]);
  const [, leaves] = shelf({}, remote, "connected", { keeps_running_after_logout: false });
  expect(all(leaves).some(n => call(n, "accessibility_label")?.[0] === "Agents stop when you disconnect")).toBe(true);
  // The floating notice leaves a herd's machines out, so its login guidance is only here.
  const [, head, guidance] = shelf({}, remote, "needs_login", { network: "herd" });
  expect(head.nid).toBe("machine-vps");
  expect(texts(guidance)).toEqual(["needs a login: run", "hc machine login vps", "Copy"]);
});

// name.js as the tab bar imports it: beside its own `clean`, `telling` under another name.
const naming = () => `const titleSays = (() => { ${strip("defaults/mods/sheet-tabs/name.js")}; return telling; })();\n`;

function tabs(style: string, names: string[], changes: unknown = null, spaceList: any[] | null = null) {
  const code = naming() + strip("defaults/mods/sheet-tabs/reason.js") + strip("defaults/mods/sheet-tabs/sidebar.js")
    + strip("defaults/mods/sheet-tabs/totals.js") + strip("defaults/mods/sheet-tabs/main.js");
  const Tabs = load(code, "Tabs", {
    ...elements, View: class {}, Keeper: class { count() {} }, ScrollHandle: { new: () => ({ scroll_to_item() {}, offset: () => ({ x: 0 }), viewport_size: () => ({ width: 0 }) }) },
    PathBuilder: { fill: () => el("path") }, Background: { linear_gradient: () => null }, Button: { new: (id: string) => el("button").id(id) },
    window: () => null, props: () => null, theme: () => ({}), layout: () => null, layoutOptions: () => ({ style }), settings: () => ({ zoom: 1 }),
    spaces: () => spaceList ?? [{ id: "s1", name: "lumen-api", active: true, tabs: names.map((name, i) => ({ id: `t${i}`, name, named: true, active: i === 0 })) }],
    panes: () => [], agents: () => [], terminals: () => [], machines: () => [], shared: () => null, checking: () => true,
    globalThis: { window: { paint_path: () => el("path") } }, localStorage: { getItem: () => null, setItem() {} },
  });
  const view = new Tabs();
  view.init({}, { timer: { every() {} } });
  view.changes = changes;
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

test("with no space open flat offers nothing that has nothing to act on", () => {
  // The bar is only the window's own then, and Card keeps its New tab.
  const bar = tabs("flat", [], null, []);
  for (const id of ["sheet-crumb", "tab-new", "panel-changes", "panel-files"]) expect(find(bar, id), id).toBeUndefined();
  expect(find(tabs("card", [], null, []), "tab-new")).toBeDefined();
  // No "Spaces 0", and a machine that needs a hand still shows.
  expect(shelf({}, [])).toEqual([]);
  expect(shelf({ spaces: true }, [])).toEqual([]);
});

test("flat shows how much changed, else the Changes button alone", () => {
  const clean = find(tabs("flat", ["a"], { files: 0, add: 0, del: 0 }), "panel-changes");
  expect([texts(clean), call(clean, "accessibility_label")[0]]).toEqual([[], "Changes"]);
  const changed = find(tabs("flat", ["a"], { files: 2, add: 24, del: 6 }), "panel-changes");
  expect(texts(changed)).toEqual(["2 files", "+24", "-6"]);
  expect(call(changed, "accessibility_label")[0]).toBe("Changes: 2 files, 24 added, 6 removed");
});

test("totals count files from status and lines from numstat", () => {
  const totals = load(strip("defaults/mods/sheet-tabs/totals.js"), "totals", {});
  expect(totals(" M a.py\0?? new.txt\0 M logo.png\0", "3\t1\ta.py\0-\t-\tlogo.png\0")).toEqual({ files: 3, add: 3, del: 1 });
  expect(totals("", "")).toEqual({ files: 0, add: 0, del: 0 });
});

test("the flat pane header leaves folder and branch to the breadcrumb", () => {
  const head = (style: string) => {
    const Pane = load(strip("defaults/mods/sheet-pane/name.js") + strip("defaults/mods/sheet-pane/main.js"), "Pane", {
      ...elements, View: class {}, props: () => ({ pane: "p" }), theme: () => ({}), home: () => "/home/x",
      panes: () => [{ pane: "p", terminal: "t", tab: "1", cwd: "/home/x/lumen", branch: "main", program: { name: "bash", shell: true } }],
      layoutOptions: () => ({ style }), watch: () => null, reader: () => () => ({ state: null }),
      agents: () => [], terminals: () => [], machines: () => [], shared: () => null,
    });
    return texts(new Pane().render());
  };
  expect(head("card")).toEqual(["bash", "~/lumen · main"]);
  expect(head("flat")).toEqual(["bash"]);
});

test("a header's mark is the text's colour in flat, and only greyer when another pane has the focus", () => {
  const mark = (style: string, focused: boolean) => {
    const Pane = load(strip("defaults/mods/sheet-pane/name.js") + strip("defaults/mods/sheet-pane/main.js"), "Pane", {
      ...elements, View: class {}, props: () => ({ pane: "p" }), theme: () => ({ foreground: "fg", muted: "fg-2", dim: "fg-3" }), home: () => "/home/x",
      panes: () => [{ pane: "p", terminal: "t", tab: "1", cwd: "/x", focused, program: { name: "Codex", icon: "icons/codex.svg", tint: true } }],
      layoutOptions: () => ({ style }), watch: () => null, reader: () => () => ({ state: null }),
      agents: () => [], terminals: () => [], machines: () => [], shared: () => null, spaces: () => [],
    });
    const nodes = all(new Pane().render());
    const at = nodes.findIndex(n => call(n, "text_color") && icons(n)[0] === "codex" && n.tag === "svg");
    const box = nodes.find(n => call(n, "opacity") && icons(n)[0] === "codex");
    // More beside it is an icon like any other: the second grey.
    if (style === "flat") expect(call(nodes.find(n => call(n, "id")?.[0] === "ph-more-p"), "text_color")![0]).toBe("fg-2");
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
  const AgentList = load(["reason.js", "esc.js", "motion.js", "link.js", "name.js", "agents.js"].map(f => strip(dir + f)).join(""), "AgentList",
    { ...world, settings: () => ({}), focused: () => null, setAgentOrder() {}, hc() {}, openOverlay() {} });
  const row = find({ tag: "", args: [], calls: [], kids: new AgentList({ timer: { every() {} } }, false).rows({}, false) }, "agent-t9");
  const Pane = load(strip("defaults/mods/sheet-pane/name.js") + strip("defaults/mods/sheet-pane/main.js"), "Pane",
    { ...world, View: class {}, props: () => ({ pane: "p" }), home: () => "/home/x", watch: () => null, reader: () => () => ({ state: null }) });
  const header = texts(new Pane().render())[0];
  const Tabs = load(naming() + strip("defaults/mods/sheet-tabs/main.js"),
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
    const rail = (style: string, platform = "linux") => load(strip(`defaults/mods/${mod}/sidebar.js`), "railWidth", { layoutOptions: () => ({ style }), window: () => ({ platform }) })();
    expect([rail("flat"), rail("card"), rail("flat", "macos")], mod).toEqual([56, 44, 76]);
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
