// The app's badge and why a machine is away: one mod of each layout keeps them,
// and no two ever write over each other.
import { expect, test } from "bun:test";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "../defaults");
const read = (path: string) => readFileSync(join(root, path), "utf8");
const strip = (path: string) => read(path).replace(/^import [\s\S]*?;\n/gm, "").replace(/^export (default )?/gm, "");

type Machine = { name: string; state: string; since_ms?: number; temporary?: boolean };
function app() {
  const store: Record<string, any> = {}, writes: string[] = [], badges: (string | null)[] = [], timers: ((cx: any) => void)[] = [];
  const world = { slots: [{ name: null, layout: "ready" }] as any[], listed: [] as Machine[], code: 0, asked: 0, agents: [] as any[], terminals: [] as any[], checking: false, visible: true };
  const tasks: Promise<void>[] = [];
  const cx: any = { notify() {}, spawn: (fn: any) => tasks.push(fn(cx)), timer: { every: (_ms: number, fn: any) => timers.push(fn), after() {} } };
  const host = {
    checking: () => world.checking, window: () => ({ visible: world.visible }), machines: () => world.slots, agents: () => world.agents, terminals: () => world.terminals,
    shared: (k: string) => store[k] ?? null, setShared: (k: string, v: unknown) => { store[k] = v; writes.push(k); }, setBadge: (text: string | null) => badges.push(text),
    hc: async (args: string[]) => { expect(args).toEqual(["machine", "ls", "--json"]); world.asked++; return { code: world.code, stdout: JSON.stringify({ machines: world.listed }) }; },
  };
  const { Keeper, AWAY, WELL } = new Function(...Object.keys(host), `${strip("mods/sheet-tabs/reason.js")}${strip("mods/sheet-tabs/keeper.js")}\nreturn { Keeper, AWAY, WELL };`)(...Object.values(host));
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
