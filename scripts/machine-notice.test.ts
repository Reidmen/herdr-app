// The offline, reconnecting and key-refused notice: when it speaks and what it says.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { loadMod } from "./mods.ts";

const read = (path: string) => readFileSync(new URL(`../defaults/mods/${path}`, import.meta.url), "utf8");
const strip = (source: string) => source.replace(/^import [\s\S]*?;\n/gm, "").replace(/^export /gm, "");
const N = new Function(`${strip(read("machine-notice/reason.js"))}\n${strip(read("machine-notice/notices.js"))}\nreturn { notices, words, clock, SETTLE, BACK };`)();

const gone = [{ name: null, layout: "ready" }, { name: "laptop", layout: "unavailable" }];
const up = [{ name: null, layout: "ready" }, { name: "laptop", layout: "ready" }];
const machine = (state: string, since_ms?: number) => [{ name: "laptop", state, since_ms }];
const NOW = new Date(2026, 0, 5, 9, 30).getTime();
const BROKE = new Date(2026, 0, 5, 9, 12).getTime();

test("says nothing until a machine has been away a while, then when it broke", () => {
  const seen = {};
  expect(N.notices(seen, machine("unreachable", BROKE), gone, NOW)).toEqual([]);
  const [n] = N.notices(seen, machine("unreachable", BROKE), gone, NOW + N.SETTLE);
  expect(N.words(n)).toEqual(["laptop is offline", "Since 09:12"]);
});

test("reconnecting and a refused key have their own words", () => {
  for (const [state, expected] of [["connecting", "Reconnecting"], ["needs_login", "Key refused"]]) {
    const seen = {};
    N.notices(seen, machine(state), gone, NOW);
    expect(N.words(N.notices(seen, machine(state), gone, NOW + N.SETTLE)[0])).toEqual([expected, "laptop"]);
  }
});

test("says it is connected once, briefly, only after having said it was gone", () => {
  const seen = {};
  N.notices(seen, machine("unreachable"), gone, NOW);
  N.notices(seen, machine("unreachable"), gone, NOW + N.SETTLE);
  const back = NOW + 10000;
  expect(N.words(N.notices(seen, machine("connected"), up, back)[0])).toEqual(["laptop is connected", null]);
  expect(N.notices(seen, machine("connected"), up, back + 1000)).toHaveLength(1);
  expect(N.notices(seen, machine("connected"), up, back + N.BACK)).toEqual([]);

  const blink = {};
  N.notices(blink, machine("connecting"), gone, NOW);
  expect(N.notices(blink, machine("connected"), up, NOW + 1000)).toEqual([]);
});

test("short-lived and removed machines get no notice", () => {
  const seen = {};
  N.notices(seen, [{ name: "tmp", state: "unreachable", temporary: true }], [], NOW);
  expect(N.notices(seen, [{ name: "tmp", state: "unreachable", temporary: true }], [], NOW + N.SETTLE)).toEqual([]);
  N.notices(seen, machine("unreachable"), gone, NOW);
  expect(N.notices(seen, [], gone, NOW + N.SETTLE)).toEqual([]);
  expect(seen).toEqual({});
});

type El = { tag: string; args: unknown[]; calls: [string, any[]][]; kids: any[] };
function el(tag: string, ...args: unknown[]): any {
  const node: El = { tag, args, calls: [], kids: [] };
  const proxy: any = new Proxy(node, {
    get(target, key: string) {
      if (key in target) return (target as any)[key];
      return (...a: any[]) => {
        if (key === "when") { if (a[0]) a[1](proxy); return proxy; }
        if (key === "child") target.kids.push(a[0]);
        else if (key === "children") target.kids.push(...a[0]);
        else target.calls.push([key, a]);
        return proxy;
      };
    },
  });
  return proxy;
}
const texts = (n: any): string[] => (typeof n === "string" ? [n] : n?.kids?.flatMap(texts) ?? []);

// The block itself, over what the layout's bar keeps in "machines.listed".
function block() {
  const store: Record<string, any> = {}, asked: string[][] = [], ran: [string, unknown][] = [], pills: Record<string, () => void> = {};
  const world = { slots: up as any[], answer: async () => ({ code: 0 }) as { code: number } };
  const names = {
    View: class {}, div: () => el("div"), h_flex: () => el("h_flex"), v_flex: () => el("v_flex"), svg: (p: string) => el("svg", p),
    theme: () => ({}), checking: () => false, window: () => ({ visible: true }), machines: () => world.slots, shared: (k: string) => store[k],
    setShared: () => { throw new Error("the notice only reads"); }, run: (name: string, args: unknown) => ran.push([name, args]), hc: async (args: string[]) => { asked.push(args); return world.answer(); },
    pill: (_t: unknown, _id: string, _icon: string, label: string, press: () => void) => { pills[label] = press; return el("pill").child(label); },
    circle: (_t: unknown, id: string, _icon: string, label: string, press: () => void) => { pills[label] = press; return el("circle").id(id); }, focused: () => ({ pane: "p1" }),
    spaces: () => [], panes: () => [], terminals: () => [],
  };
  const View = new Function(...Object.keys(names), `${["reason.js", "machine.js", "login.js", "notices.js", "main.js"].map((f) => strip(read(`machine-notice/${f}`)).replace(/^default /m, "")).join("\n")}\nreturn MachineNotice;`)(...Object.values(names));
  const view = new View();
  view.init({}, { timer: { every() {} }, spawn() {}, notify() {} });
  return { view, store, world, asked, ran, pills };
}

test("Log in runs on this computer, whatever space is open or with none", () => {
  const { view, store, world, ran, pills } = block();
  world.slots = gone;
  store["machines.listed"] = machine("needs_login");
  view.render();
  view.seen.laptop.at -= N.SETTLE;
  view.render();
  pills["Log in"]();
  // A space of its own on machine "": the space on screen can be on the machine that refuses.
  expect(ran).toEqual([["space.new", { machine: "", name: "Log in to laptop", argv: ["hc", "machine", "login", "laptop"] }]]);
});

test("with nothing to say the block draws nothing at all: no box, no padding", () => {
  const { view, store } = block();
  for (const listed of [undefined, [], machine("connected")]) {
    store["machines.listed"] = listed;
    const drawn = view.render();
    expect([drawn.tag, drawn.calls, drawn.kids]).toEqual(["div", [], []]);
  }
});

test("the block says what the layout's bar found, and asks nothing itself", () => {
  const { view, store, world, asked } = block();
  world.slots = gone;
  store["machines.listed"] = machine("needs_login");
  // Not at once: it may just be dialing.
  expect(view.render().kids).toEqual([]);
  view.seen.laptop.at -= N.SETTLE;
  expect(texts(view.render())).toEqual(["Key refused", "laptop", "Log in"]);
  expect(asked).toEqual([]);
  // Put away, the last card leaves nothing behind either.
  view.hidden.laptop = "refused";
  expect([view.render().tag, view.render().calls]).toEqual(["div", []]);
});

// Without a network every machine goes at once: one card, not one over the other.
const lost = (names: string[], state = "unreachable") => names.map((name) => ({ name, state, since_ms: BROKE }));
function shown(names: string[], listed = lost(names)) {
  const b = block();
  b.world.slots = [{ name: null, layout: "ready" }, ...names.map((name) => ({ name, layout: "unavailable" }))];
  b.store["machines.listed"] = listed;
  b.view.render();
  for (const entry of Object.values(b.view.seen) as any[]) entry.at -= N.SETTLE;
  return b;
}

test("machines that went alike share one card, and its Retry dials every one", () => {
  const { view, asked, pills } = shown(["laptop", "vps", "cloud"]);
  const tasks: Promise<unknown>[] = [];
  expect(texts(view.render())).toEqual(["3 machines are offline", "laptop, vps, cloud", "Retry"]);
  const cx = { notify() {}, spawn: (fn: any) => tasks.push(fn(cx)) };
  (pills.Retry as any)({}, cx);
  expect(asked.map((args) => args[2])).toEqual(["laptop", "vps", "cloud"]);
});

test("what needs the person stands first, one login at a time", () => {
  const { view, ran, pills } = shown(["a", "b", "c"], [...lost(["a"]), ...lost(["b", "c"], "needs_login")]);
  expect(texts(view.render())).toEqual(["Key refused", "b, c", "Log in", "a is offline", expect.stringMatching(/^Since .*09:12$/), "Retry"]);
  pills["Log in"]();
  expect(ran[0][1]).toMatchObject({ machine: "", name: "Log in to b" });
});

test("a long name gives way before what is said of it, and keeps the part that tells it from another", () => {
  const names = ["build-server-eu-west-1", "build-server-eu-west-2"];
  const { view, world } = shown(names, [...lost([names[1]]), { name: names[0], state: "connected", since_ms: BROKE }]);
  world.slots[1].layout = "ready";
  delete view.seen[names[0]];
  expect(texts(view.render()).slice(0, 2)).toEqual(["build-server-eu-west", "-2\u00a0is offline"]);
  // Alone it has no such part: its end goes, what is said of it stays.
  const lone = "a-machine-with-a-name-of-its-own";
  expect(texts(shown([lone]).view.render()).slice(0, 2)).toEqual([lone, "\u00a0is offline"]);
});

test("a Retry in vain says so, with the time it tried", async () => {
  for (const answer of [async () => ({ code: 255 }), async () => { throw Error("timed out"); }]) {
    const { view, pills, store, world } = shown(["laptop"]);
    let done!: () => void;
    const dialed = new Promise<void>((resolve) => { done = resolve; });
    const cx = { notify() {}, spawn: (fn: any) => fn(cx).then(done) };
    const dial = view.retry.bind(view);
    view.retry = (name: string, cx: unknown) => { world.answer = answer; dial(name, cx); };
    (pills.Retry ?? (view.render(), pills.Retry) as any)({}, cx);
    // While it dials the card is the one for that.
    expect(texts(view.render())).toEqual(["Reconnecting", "laptop", "Retry"]);
    await dialed;
    expect(texts(view.render())).toEqual(["laptop is still offline", expect.stringMatching(/^Tried \d\d:\d\d$/), "Retry"]);
    // Once it was back, the next time it goes is a new one.
    store["machines.listed"] = machine("connected");
    world.slots = up;
    view.render();
    expect(view.tried).toEqual({});
  }
  expect(N.words({ name: "laptop", state: "offline", since: "09:12" })).toEqual(["laptop is offline", "Since 09:12"]);
});

test("Escape in the notice gives the keyboard back to the terminal", () => {
  const { view, ran } = shown(["laptop"]);
  const press = view.render().calls.find(([k]: [string]) => k === "on_key_down")[1][0];
  press({ key: "a" }, { stop_propagation() {} });
  expect(ran).toEqual([]);
  press({ key: "escape" }, { stop_propagation() {} });
  expect(ran).toEqual([["pane.focus", { pane: "p1" }]]);
});

test("Log in uses the space of the login before it: shown again while it runs, replaced once it is over", () => {
  const ran: unknown[][] = [];
  let program: any = { name: "hc" }, spaces: any[] = [];
  const { logIn } = loadMod("shared/login.js", "{ logIn }", {
    run: (...a: unknown[]) => ran.push(a), spaces: () => spaces, panes: () => [{ tab: "c1", terminal: "t9" }], terminals: () => [{ address: "t9", program }],
  });
  const fresh = ["space.new", { machine: "", name: "Log in to laptop", argv: ["hc", "machine", "login", "laptop"] }];
  logIn("laptop");
  expect(ran.splice(0)).toEqual([fresh]);
  // Another machine's, and one of that name on another machine, are none of its business.
  spaces = [{ id: "s1", name: "Log in to vps", tabs: [{ id: "c1" }] }, { id: "s2", name: "Log in to laptop", machine: "vps", tabs: [{ id: "c1" }] }];
  logIn("laptop");
  expect(ran.splice(0)).toEqual([fresh]);
  spaces.push({ id: "s3", name: "Log in to laptop", machine: null, tabs: [{ id: "c1" }] });
  logIn("laptop");
  expect(ran.splice(0)).toEqual([["space.select", { id: "s3" }], ["pane.focus", {}]]);
  program = { name: "bash", shell: true };
  logIn("laptop");
  // Not confirmed: more behind that prompt is asked about.
  expect(ran).toEqual([fresh, ["space.close", { id: "s3" }]]);
});
