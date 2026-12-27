// New while the machine it would start on is away: what can't start there is off.
import { expect, test } from "bun:test";
import { loadMod } from "./mods.ts";

type El = { calls: [string, any[]][]; kids: any[] };
function el(): any {
  const node: El = { calls: [], kids: [] };
  const proxy: any = new Proxy(node, { get: (target, key: string) => (key in target ? (target as any)[key] : (...a: any[]) => {
    if (key === "when") { if (a[0]) a[1](proxy); }
    else if (key === "child") target.kids.push(a[0]);
    else if (key === "children") target.kids.push(...a[0]);
    else target.calls.push([key, a]);
    return proxy;
  }) });
  return proxy;
}
const all = (n: any): any[] => (n?.kids ? [n, ...n.kids.flatMap(all)] : []);
const words = (n: any): string => (typeof n === "string" ? n : (n?.kids ?? []).map(words).join(""));
const idOf = (n: any) => n.calls.find(([k]: [string]) => k === "id")?.[1][0];

function open(layout: string) {
  const world = { layout, state: layout === "ready" ? "connected" : "unreachable" };
  const ran: unknown[][] = [], timers: ((cx: any) => void)[] = [], asked: unknown[] = [];
  const claude = { key: "claude", name: "Claude Code", run: ["claude"], installed: true };
  const New = loadMod("defaults/mods/new-menu/main.js", "NewMenu", {
    View: class {}, div: el, svg: el, image: el, h_flex: el, v_flex: el, theme: () => ({}), keys: () => [], settings: () => ({}), window: () => ({ visible: true }),
    panes: () => [], props: () => ({}), home: () => "/home/me", closeOverlay() {}, openOverlay() {}, setShared() {},
    spaces: () => [{ id: "s1", active: true, machine: "laptop", folder: "/home/me/work/api", tabs: [] }],
    machines: () => [{ name: null, layout: "ready" }, { name: "laptop", layout: world.layout }],
    shared: (key: string) => ({ "machine.here": "studio", "machines.link": { laptop: world.state }, "new-menu.agents": { laptop: [claude] } })[key],
    knownAgents: async (options: unknown) => { asked.push(options); if (world.layout !== "ready") throw Error("away"); return [claude]; },
    run: (...args: unknown[]) => ran.push(args),
  });
  const cx: any = { notify() {}, focus_handle: () => ({ focus() {} }), spawn: (fn: any) => fn(cx), timer: { every: (_ms: number, fn: any) => timers.push(fn) } };
  const menu = new New();
  menu.init({}, cx);
  const row = (key: string) => all(menu.render()).find((n) => idOf(n) === `menu-item-${key}`);
  return { menu, world, ran, asked, row, tick: () => timers.forEach((fn) => fn(cx)), pressable: (key: string) => row(key).calls.some(([k]: [string]) => k === "on_click") };
}

test("on a machine that is away nothing starts, the sheet says why, and a new space goes to this computer", async () => {
  const { menu, ran, row, pressable } = open("unavailable");
  await Promise.resolve();
  expect(["terminal", "agent:claude", "tab", "worktree", "worktree-open"].map(pressable)).toEqual([false, false, false, false, false]);
  const where = words(all(menu.render()).find((n) => idOf(n) === "where"));
  expect(where).toBe("laptop~/work/apiOffline");
  // One reason, once.
  expect(words(menu.render())).not.toContain("Could not check");
  expect(words(row("space"))).toBe("New spaceon studio");
  menu.choose({ key: "tab" });
  menu.choose({ key: "space" });
  expect(ran).toEqual([["space.new", { machine: "" }]]);
});

test("a machine that comes back while the sheet is open gets its rows and is asked for its agents again", async () => {
  const { world, asked, tick, pressable } = open("unavailable");
  await Promise.resolve();
  Object.assign(world, { layout: "ready", state: "connected" });
  tick();
  expect(asked).toHaveLength(2);
  expect(["terminal", "agent:claude", "tab"].map(pressable)).toEqual([true, true, true]);
  tick();
  expect(asked).toHaveLength(2);
});

test("rows stay and do what they did while New is open: agents that come late are last, one that went is off", async () => {
  const { menu, ran, row, world } = open("ready");
  await Promise.resolve();
  const drawn = () => all(menu.render()).filter((n) => /^menu-item-/.test(idOf(n) ?? "")).map((n) => idOf(n).slice(10));
  expect(drawn()).toEqual(["terminal", "agent:claude", "tab", "space", "worktree", "worktree-open"]);
  const height = () => all(menu.render()).find((n) => idOf(n) === "new-agents").calls.find(([k]: [string]) => k === "h")[1][0];
  const before = height();
  menu.agents = [{ key: "amp", name: "Amp", run: ["amp"], installed: true }];
  expect(drawn()).toEqual(["terminal", "agent:claude", "agent:amp", "tab", "space", "worktree", "worktree-open"]);
  expect(row("agent:claude").calls.some(([k]: [string]) => k === "on_click")).toBe(false);
  // The places under them don't move either.
  expect(height()).toBe(before);
  // Opened for this machine, New space never turns into one on another.
  world.layout = "unavailable";
  expect(words(row("space"))).toBe("New space");
  menu.choose({ key: "space" });
  expect(ran).toEqual([]);
  world.layout = "ready";
  menu.choose({ key: "space" });
  expect(ran).toEqual([["space.new", {}]]);
});
