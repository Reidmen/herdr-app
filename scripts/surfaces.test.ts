// Every shipped surface reads an agent's state from reason.js: none maps a
// status to a look itself, and none calls a failed agent one that needs you.
import { expect, test } from "bun:test";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");
function walk(dir: string): string[] {
  return readdirSync(join(root, dir), { withFileTypes: true })
    .flatMap(e => (e.isDirectory() ? walk(`${dir}/${e.name}`) : e.name.endsWith(".js") ? [`${dir}/${e.name}`] : []));
}
const scripts = walk("defaults").filter(p => !p.endsWith("/reason.js") && !p.endsWith("release-notes.js") && !p.includes("/art/"));

test("no file but reason.js turns a status into a colour, a glyph or a word", () => {
  const found = scripts.flatMap(path => read(path).split("\n").flatMap((line, i) => {
    // When a row last changed: done and idle count as one.
    const code = line.replace(/a\.status === "done" \? "idle" : a\.status/, "");
    return /\.status\s*[!=]==\s*"(blocked|done|error)"|\b\w+\[[\w?]+\.status\]/.test(code) ? [`${path}:${i + 1}: ${line.trim()}`] : [];
  }));
  expect(found).toEqual([]);
});

test("a mod that draws a state loads reason.js", () => {
  // The state glyphs, the ring aside, are drawn only through reason.js, or by a
  // mod that carries it, or in a list of filters and checks that are not an agent's.
  const glyph = /(shield-filled|help-circle-filled|key-filled|user-exclamation-filled|alert-circle-filled|circle-check-filled)\.svg/;
  const missing = scripts.filter(path => glyph.test(read(path)) && !existsSync(join(root, path, "../reason.js"))
    && !existsSync(join(root, path, "../../reason.js")));
  expect(missing).toEqual([]);
});

// ---- each surface, with one agent that failed and one that asks

type Node = { tag: string; args: any[]; calls: [string, any[]][]; kids: any[] };
function el(tag: string, ...args: any[]): any {
  const node: Node = { tag, args, calls: [], kids: [] };
  const proxy: any = new Proxy(node, {
    get(target, key: string) {
      if (key in target) return (target as any)[key];
      return (...a: any[]) => {
        if (key === "when") { if (a[0]) a[1](proxy); return proxy; }
        if (key === "map") return a[0](proxy);
        if (key === "child") target.kids.push(a[0]);
        if (key === "children") target.kids.push(...a[0]);
        target.calls.push([key, a]);
        return proxy;
      };
    },
  });
  return proxy;
}
const all = (n: any): any[] => (n && typeof n === "object" && n.kids ? [n, ...n.kids.flatMap(all)] : []);
// Everything a person can read in a tree: its words, tooltips and names.
const said = (n: any): string => (typeof n === "string" ? n : !n?.kids ? "" : [
  ...n.kids.map(said),
  ...n.calls.filter(([k]: [string]) => ["tooltip", "accessibility_label"].includes(k)).map(([, a]: [string, any[]]) => a[0]),
].join(" | "));
const glyphs = (n: any) => all(n).filter(x => x.tag === "svg").map(x => String(x.args[0]).split("/").at(-1));

const program = { name: "Codex", key: "codex", agent: true, icon: "icons/codex.svg", tint: true };
function world(report: { state: string; kind?: string }) {
  const agent = { address: "t1", pane: "p1", tab: "c1", tab_name: "work", space: "s1", space_name: "tide", program, title: "Migrate", seq: 1,
    status: report.state === "error" || report.state === "blocked" ? "blocked" : report.state, since: Date.now() };
  const space = { id: "s1", name: "tide", machine: null, active: true, folder: "", tabs: [{ id: "c1", name: "work", named: true, active: true, status: agent.status }], status: agent.status };
  return {
    agent,
    globals: {
      div: () => el("div"), h_flex: () => el("h_flex"), v_flex: () => el("v_flex"), svg: (p: string) => el("svg", p), image: (p: string) => el("image", p),
      View: class {}, agents: () => [agent], terminals: () => [{ address: "t1", state: "live", program, report, turn: 1, labels: {} }],
      panes: () => [{ pane: "p1", tab: "c1", terminal: "t1", program, title: "Migrate", status: agent.status, focused: true }],
      spaces: () => [space], machines: () => [], shared: () => null, theme: () => ({}), run() {}, setShared() {}, props: () => ({}),
      window: () => ({}), layout: () => null, settings: () => ({ zoom: 1 }), keys: () => [], home: () => "/home/x", openOverlay() {}, closeOverlay() {},
      focused: () => null, setAgentOrder() {}, localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    },
    space,
  };
}

const strip = (path: string) => read(path).replace(/^import [\s\S]*?;\n/gm, "").replace(/^export default /gm, "").replace(/^export /gm, "");
function load(mod: string, file: string, names: Record<string, unknown>, result: string, extra: string[] = []) {
  const source = [`defaults/mods/${mod}/reason.js`, ...extra, `defaults/mods/${mod}/${file}`].map(strip).join("\n");
  return new Function(...Object.keys(names), `${source}\nreturn ${result};`)(...Object.values(names));
}

// name -> what the surface draws for the world
const SURFACES: [string, (w: ReturnType<typeof world>) => any][] = [
  ["mods/agents", w => {
    const Agents = load("agents", "main.js", w.globals, "Agents");
    const view = new Agents();
    view.init({}, { timer: { every() {} } });
    return view.render({});
  }],
  ["mods/tabs", w => {
    const ScrollHandle = { new: () => ({ scroll_to_item() {} }) };
    const Tabs = load("tabs", "main.js", { ...w.globals, ScrollHandle, Keeper: class { count() {} } }, "Tabs");
    const view = new Tabs();
    view.init();
    return view.render();
  }],
  ["mods/workspace-status", w => new (load("workspace-status", "main.js", w.globals, "WorkspaceStatus"))().render()],
  ["mods/terminals-bar", w => new (load("terminals-bar", "main.js", { ...w.globals, win: () => ({}) }, "TerminalsBar"))().render()],
  ["mods/spaces rail", w => {
    const Spaces = load("spaces", "main.js", w.globals, "Spaces");
    return Spaces.prototype.compact.call({}, { w: w.space, i: 0 }, {});
  }],
];

for (const [name, draw] of SURFACES) test(`${name}: a failed agent has Error's shape and is never said to need you`, () => {
  const failed = draw(world({ state: "error" }));
  expect(said(failed)).not.toMatch(/needs? you/i);
  if (name === "mods/workspace-status") return expect(said(failed)).toContain("1 error");
  expect(glyphs(failed)).toContain("alert-circle-filled.svg");
  const asking = draw(world({ state: "blocked", kind: "permission" }));
  expect(glyphs(asking)).toContain("shield-filled.svg");
  expect(glyphs(asking)).not.toContain("alert-circle-filled.svg");
});

test("Herdr 98 names a failure as one, in words and in its badge", () => {
  const w = world({ state: "error" });
  const kit = load("win98", "kit.js", { ...w.globals, PathBuilder: {}, Background: {}, playSound() {}, exec() {}, appWindow: () => ({}) },
    "{ lookAgents, stateOfTabs, wordOf, badgeFor }");
  expect(kit.stateOfTabs(["c1"])).toBe("error");
  expect(kit.wordOf(kit.lookAgents()("t1").state)).toBe("Error");
  expect(kit.badgeFor("error")).toBe("error-badge");
  expect(["permission", "question", "signin", "needs", "working", "done", "idle", null].map(kit.badgeFor))
    .toEqual(["warn-badge", "warn-badge", "warn-badge", "warn-badge", "hourglass", "check-badge", null, null]);
  for (const size of ["sm", "xs"]) expect(existsSync(join(root, `defaults/mods/win98/icons/error-badge-${size}.svg`))).toBe(true);

  const balloons: string[] = [];
  const names = { ...w.globals, placement: () => null, lookAgents: kit.lookAgents, C: {}, ASSETS: "", unit: () => (n: number) => n,
    root: () => el("div"), button: () => el("div"), label: () => el("div"), sfx() {}, own: (x: unknown) => x,
    agents: () => [{ ...w.agent, focused: false }] };
  const Clippy = load("win98", "clippy.js", names, "Clippy");
  const clippy = new Clippy();
  clippy.init();
  balloons.push(said(clippy.render({})));
  expect(balloons[0]).toContain("ran into an error");
  expect(balloons[0]).not.toContain("waiting for you");
});

test("the picker's Needs you filter holds requests only; a failed agent leads All under Error", () => {
  const listRows = load("picker", "list.js", {}, "listRows", ["defaults/mods/picker/name.js"]);
  const draw = (state: string, filter: string) => {
    const w = world({ state });
    return listRows({ spaces: [w.space], panes: w.globals.panes(), agents: w.globals.agents(), terminals: w.globals.terminals(), slots: [], links: null, filter, now: Date.now() })
      .map((r: any) => r.state);
  };
  expect(draw("error", "needs")).toEqual([]);
  expect(draw("error", "all")).toEqual(["error"]);
  expect(draw("blocked", "needs")).toEqual(["needs"]);
});

test("the close question names why a machine is away, as its row does", () => {
  for (const [link, word] of [["connecting", "Reconnecting"], ["needs_login", "Key refused"], ["unreachable", "Offline"]]) {
    const w = world({ state: "working" });
    const names = {
      ...w.globals, terminals: () => [{ address: "vps/t1", state: "live", program, report: { state: "working" }, turn: 1, labels: {} }], agents: () => [],
      machines: () => [{ name: null, layout: "ready" }, { name: "vps", layout: "unavailable" }],
      shared: (key: string) => (key === "machines.link" ? { vps: link } : null), pill: () => el("pill"), theme: () => ({}),
      props: () => ({ title: "Close this tab?", command: { name: "tab.close" }, ends: [{ terminal: "vps/t1", name: "Codex", state: "working" }, { terminal: "vps/t2", name: "zsh", state: null }] }),
    };
    const Confirm = load("confirm", "main.js", names, "Confirm", ["defaults/mods/confirm/motion.js"]);
    expect(said(new Confirm().render({})), link).toContain(word);
  }
});
