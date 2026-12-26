// The app's badge and why a machine is away: one mod of each layout keeps them,
// and no two ever write over each other.
import { expect, test } from "bun:test";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { loadMod } from "./mods.ts";

const root = join(import.meta.dir, "../defaults");
const read = (path: string) => readFileSync(join(root, path), "utf8");

type Machine = { name: string; state: string; since_ms?: number; temporary?: boolean };
function app() {
  const store: Record<string, any> = {}, writes: string[] = [], badges: (string | null)[] = [], timers: ((cx: any) => void)[] = [];
  const world = { slots: [{ name: null, layout: "ready" }] as any[], listed: [] as Machine[], code: 0, asked: 0, agents: [] as any[], terminals: [] as any[], checking: false, visible: true, labels: [] as string[][], removed: [] as string[], named: [] as string[], name: { code: 1, stdout: "" } };
  const tasks: Promise<void>[] = [];
  const cx: any = { notify() {}, spawn: (fn: any) => tasks.push(fn(cx)), timer: { every: (_ms: number, fn: any) => timers.push(fn), after() {} } };
  const host = {
    checking: () => world.checking, window: () => ({ visible: world.visible }), machines: () => world.slots, agents: () => world.agents, terminals: () => world.terminals,
    shared: (k: string) => store[k] ?? null, setShared: (k: string, v: unknown) => { store[k] = v; writes.push(k); }, setBadge: (text: string | null) => badges.push(text),
    hc: async (args: string[]) => { if (args[1] === "server") { world.named.push(args.join(" ")); return world.name; } if (args[0] === "label") { world.labels.push(args); return { code: world.code }; } if (args[1] === "rm") { world.removed.push(args[2]); world.listed = world.listed.filter((m) => m.name !== args[2]); return { code: 0 }; } expect(args).toEqual(["machine", "ls", "--json"]); world.asked++; return { code: world.code, stdout: JSON.stringify({ machines: world.listed }) }; },
  };
  const { Keeper, AWAY, WELL } = loadMod("defaults/mods/sheet-tabs/keeper.js", "{ Keeper, AWAY, WELL }", host);
  return { store, writes, badges, world, cx, AWAY, WELL, keeper: () => new Keeper(cx), settle: () => Promise.all(tasks.splice(0)) };
}

// Every mod a shipped layout draws, always (not in a popup it may open).
function placed(node: any): string[] {
  const own = node.content?.mod ? [node.content.mod] : [];
  return [...own, ...[...(node.children ?? []), ...(node.floating ?? [])].flatMap(placed)];
}
const layouts = readdirSync(join(root, "layouts")).filter((f) => f.endsWith(".json"));

test("each shipped layout has exactly one mod that keeps the badge and the machines", () => {
  expect(layouts.sort()).toEqual(["main.json", "terminals.json", "win98.json"]);
  const keeps = Object.fromEntries(layouts.map((f) => [f, [...new Set(placed(JSON.parse(read(`layouts/${f}`))))].filter((mod) => existsSync(join(root, "mods", mod, "keeper.js")))]));
  expect(keeps).toEqual({ "main.json": ["sheet-tabs"], "terminals.json": ["terminals-bar"], "win98.json": ["win98"] });
  // And it makes one.
  for (const path of ["sheet-tabs/main.js", "terminals-bar/main.js", "win98/taskbar.js", "tabs/main.js"]) {
    expect(read(`mods/${path}`), path).toContain("this.keeper = new Keeper(cx)");
    expect(read(`mods/${path}`), path).toMatch(/this\.keeper\?\.count\(/);
  }
});

test("nothing else sets the badge or writes what is known of the machines", () => {
  const files = [...new Bun.Glob("{mods,frame}/**/*.js").scanSync(root)].filter((path) => !path.endsWith("/keeper.js"));
  expect(files.filter((path) => /setBadge\(|setShared\(\s*["'`]machines\.(link|listed)/.test(read(path)))).toEqual([]);
});

test("why a machine is away is written once per change, and two keepers never fight over it", async () => {
  const { store, writes, world, cx, AWAY, keeper, settle } = app();
  world.slots.push({ name: "laptop", layout: "unavailable" });
  world.listed = [{ name: "laptop", state: "connecting", since_ms: 5 }];
  const both = [keeper(), keeper()];
  await settle();
  expect(store["machines.link"]).toEqual({ laptop: "connecting" });
  expect(store["machines.listed"]).toEqual([{ name: "laptop", state: "connecting", since_ms: 5, temporary: false, network: null }]);
  const look = async (after: number) => { for (const k of both) k.look(cx, Date.now() + after); await settle(); };
  for (let i = 1; i <= 5; i++) await look(i * AWAY);
  expect(writes).toEqual(["machines.link", "machines.listed"]);
  world.listed = [{ name: "laptop", state: "needs_login", since_ms: 5 }];
  await look(20 * AWAY);
  expect(store["machines.link"]).toEqual({ laptop: "needs_login" });
  expect(writes).toHaveLength(4);
  // An answer that failed changes nothing.
  world.code = 1;
  world.listed = [];
  await look(40 * AWAY);
  expect(writes).toHaveLength(4);
});

test("it asks often while a machine is away, seldom while all are well, and never with none", async () => {
  const { world, cx, AWAY, WELL, keeper, settle, store } = app();
  world.slots.push({ name: "laptop", layout: "ready" });
  world.listed = [{ name: "laptop", state: "connected" }];
  const k = keeper();
  await settle();
  expect(world.asked).toBe(1);
  k.look(cx, Date.now() + AWAY + 10); await settle();
  expect(world.asked).toBe(1);
  k.look(cx, Date.now() + WELL + 10); await settle();
  expect(world.asked).toBe(2);
  world.slots[1].layout = "unavailable";
  k.look(cx, Date.now() + WELL + AWAY + 20); await settle();
  expect(world.asked).toBe(3);
  world.slots.pop();
  k.look(cx, Date.now() + 10 * WELL); await settle();
  expect(world.asked).toBe(3);
  expect([store["machines.link"], store["machines.listed"]]).toEqual([{}, []]);
});

test("what an earlier run saved is put right as soon as a layout starts", async () => {
  const one = app();
  one.store["machines.link"] = { laptop: "needs_login" };
  one.world.slots.push({ name: "laptop", layout: "unavailable" });
  one.world.listed = [{ name: "laptop", state: "unreachable" }];
  one.keeper();
  await one.settle();
  expect(one.store["machines.link"]).toEqual({ laptop: "unreachable" });
  const gone = app();
  gone.store["machines.link"] = { laptop: "needs_login" };
  gone.keeper();
  expect(gone.store["machines.link"]).toEqual({});
  // A check of the mod touches nothing.
  const checked = app();
  checked.world.checking = true;
  checked.keeper().count();
  expect([checked.writes, checked.badges, checked.world.asked]).toEqual([[], [], 0]);
});

test("the badge is the rows that need you, set once per change and by each new layout, cleared at zero", () => {
  const { badges, world, keeper } = app();
  world.agents = [{ address: "a", status: "blocked" }, { address: "b", status: "blocked" }, { address: "c", status: "done" }];
  world.terminals = [{ state: "blocked" }, { state: "error" }, { state: "done" }].map((report, i) => ({ address: "abc"[i], state: "live", report }));
  const main = keeper();
  main.count();
  main.count();
  expect(badges).toEqual(["2"]);
  // Answered while another layout shows: its own copy says so, though it never set the 2.
  world.agents = [];
  world.terminals = [];
  const win98 = keeper();
  win98.count();
  win98.count();
  expect(badges).toEqual(["2", null]);
});

test("this computer's own name is asked once, without its network's part", async () => {
  const { store, writes, world, keeper, settle } = app();
  world.name = { code: 0, stdout: JSON.stringify({ core: { name: "studio.local" } }) };
  keeper();
  await settle();
  expect([world.named, store["machine.here"]]).toEqual([["--json server status"], "studio"]);
  keeper();
  await settle();
  expect(writes.filter((k) => k === "machine.here")).toEqual(["machine.here"]);
  // No answer leaves what was known.
  world.name = { code: 1, stdout: "" };
  keeper();
  await settle();
  expect(store["machine.here"]).toBe("studio");
});

test("a turn the person ended with Esc is marked as looked at and stopped, once; one that ends by itself is not", async () => {
  const { store, world, keeper, settle } = app();
  const agent = { address: "t1", state: "live", turn: 3, report: { state: "working" } };
  world.terminals = [agent, { ...agent, address: "t2", turn: 4, report: { state: "done" } }];
  store["esc.sent"] = { t1: { at: Date.now(), turn: 3 } };
  const one = keeper();
  one.count();
  await settle();
  // Still at work: nothing ended yet.
  expect(world.labels).toEqual([]);
  world.terminals = [{ ...agent, turn: 4, report: { state: "idle" } }, world.terminals[1]];
  one.count();
  one.count();
  await settle();
  expect(world.labels).toEqual([["label", "t1", "herdr.seen=4", "herdr.stopped=4"]]);
  // Its next turn is news again.
  world.terminals = [{ ...agent, turn: 5, report: { state: "done" } }];
  one.count();
  await settle();
  expect(world.labels.length).toBe(1);
});

test("a machine whose adding was called off is taken out when hc adds it after all, also with the page closed", async () => {
  const { store, world, cx, AWAY, keeper, settle } = app();
  world.slots.push({ name: "vps", layout: "ready" });
  world.listed = [{ name: "vps", state: "connected" }];
  const start = Date.now();
  store["machines.unwanted"] = { "me@box": start };
  const k = keeper();
  await settle();
  // Not there yet: looked for again soon, though every machine is well.
  expect([world.removed, store["machines.unwanted"]]).toEqual([[], { "me@box": start }]);
  world.listed.push({ name: "box", target: "me@box", state: "connected" } as Machine);
  k.look(cx, start + AWAY + 100);
  await settle();
  expect([world.removed, store["machines.unwanted"]]).toEqual([["box"], {}]);
  // hc has its answer by then: a machine added later is the person's own.
  store["machines.unwanted"] = { cloud: start };
  k.look(cx, start + 60000);
  await settle();
  world.listed.push({ name: "cloud", state: "connected" });
  k.look(cx, start + 80000);
  await settle();
  expect([world.removed, world.listed.map((m) => m.name)]).toEqual([["box"], ["vps", "cloud"]]);
});
