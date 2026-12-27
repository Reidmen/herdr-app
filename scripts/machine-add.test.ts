import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
// @ts-ignore: a mod's plain JavaScript
import * as checks from "../defaults/mods/machine-add/checks.js";
import { loadMod } from "./mods.ts";

const path = "defaults/mods/machine-add/main.js";
const source = await readFile(new URL(`../${path}`, import.meta.url), "utf8");

function setup(result: any, given: Record<string, unknown> = {}) {
  const calls: string[][] = [];
  const overlays: unknown[] = [];
  const machines: any[] = [];
  const probes: unknown[] = [];
  const ran: unknown[][] = [];
  const timers: ((cx: any) => void)[] = [], store: Record<string, any> = {};
  let task: Promise<void>;
  const values = {
    View: class {}, div() {}, svg() {}, TextView: {}, v_flex() {}, h_flex() {},
    InputState: { new: () => ({ on() {}, focus() {}, set_value() {} }) }, Input: {},
    home: () => "/home/test", readTextFile: async () => null, shared: (k: string) => store[k] ?? null, setShared: (k: string, v: unknown) => { store[k] = v; },
    theme() {}, props: () => ({ tab: "ssh" }), closeOverlay() {},
    openOverlay: (...args: unknown[]) => overlays.push(args),
    exec: async (_cmd: string, _args: string[], options: any) => {
      probes.push(options.on);
      return { stdout: "Darwin\n/remote/herdr-core\n" };
    },
    hc: async (args: string[]) => {
      calls.push(args);
      if (args[1] === "add") {
        if (result.code === 0) machines.push({ target: args[2], name: args[2] });
        return result;
      }
      return { code: 0, stdout: JSON.stringify({ machines }) };
    },
    run: (name: string, args: unknown) => ran.push([name, args]), settings: () => ({}),
    ...given,
  };
const MachineAdd = loadMod(path, "MachineAdd", values);
  const view = new MachineAdd();
  const cx = {
    notify() {}, focus_handle: () => ({ focus() {} }), sleep: () => new Promise((done) => setTimeout(done, 0)),
    spawn(fn: any) { const run = fn(cx); task = task ? Promise.all([task, run]).then(() => {}) : run; },
    timer: { after() {}, every(_ms: number, fn: any) { timers.push(fn); } },
  };
  view.init({}, cx);
  return {
    view, calls, overlays, machines, probes, ran,
    async add(target = "my-host") {
      await task;
      view.typed = target;
      view.add(` ${target} `, cx);
      await task;
    },
    async poll() { timers.forEach((fn) => fn(cx)); await task; },
  };
}

// What the page says after hc's answer: its rows, its sentence, and the two pills.
type Drawn = { tag: string; args: any[]; calls: [string, any[]][]; kids: any[] };
function el(tag: string, ...args: any[]): any {
  const node: Drawn = { tag, args, calls: [], kids: [] };
  const proxy: any = new Proxy(node, { get: (target, key: string) => (key in target ? (target as any)[key] : (...a: any[]) => {
    if (key === "when") { if (a[0]) a[1](proxy); } else if (key === "child") target.kids.push(a[0]);
    else if (key === "children") target.kids.push(...a[0]); else target.calls.push([key, a]);
    return proxy;
  }) });
  return proxy;
}
const all = (n: any): any[] => (n?.kids ? [n, ...n.kids.flatMap(all)] : []);
const words = (n: any): string => (typeof n === "string" ? n : (n?.kids ?? []).map(words).join(""));
const idOf = (n: any) => n.calls.find(([k]: [string]) => k === "id")?.[1][0];
const drawing = {
  div: () => el("div"), h_flex: () => el("h_flex"), v_flex: () => el("v_flex"), svg: (p: string) => el("svg", p), image: (p: string) => el("image", p),
  Input: { new: () => el("input") }, Button: { new: (id: string) => el("button").id(id) }, theme: () => ({}), window: () => ({}), settings: () => ({}),
  spaces: () => [], terminals: () => [] as any[], layout: () => null,
};
async function refused(error: any, target = "vps", known = false) {
  const s = setup({ code: 1, stdout: JSON.stringify({ error }) }, drawing);
  if (known) s.machines.push({ target, name: target, state: "needs_login" });
  await s.add(target);
  const tree = s.view.render();
  const row = (id: string) => all(tree).find((n) => idOf(n) === id);
  const pills = all(tree).filter((n) => ["ma-copy-" + target, "ma-back", "ma-retry"].includes(idOf(n)));
  return {
    s, tree, said: words(tree),
    rows: all(tree).filter((n) => /^ma-check-/.test(idOf(n) ?? "")).map((n) => words(n)),
    circle: all(row("ma-step-checks")).find((n) => n.tag === "svg").args[0].split("/").pop(),
    pills: pills.map((n) => [words(n), n.calls.find(([k]: [string]) => k === "bg")[1][0]]),
  };
}

for (const kind of ["login_needed", "needs_login", "auth_failed", "host_key"]) {
  test(`${kind}: only the checks reached are listed, the circle says it failed, and the command to run is the blue pill`, async () => {
    const r = await refused({ kind, message: "vps wants a login typed by a person: ssh said Permission denied (publickey)" });
    expect(r.rows).toEqual(["Machine reachedOK", "LoginRefused"]);
    expect(r.circle).toBe("alert-circle-filled.svg");
    expect(r.said).toContain("Run\u00a0hc machine add vps, then retry.");
    // hc's and ssh's own words stay out of it, and so does markup.
    expect(r.said).not.toMatch(/Permission denied|publickey|`/);
    expect(r.pills.map(([word]) => word)).toEqual(["Copy command", "Retry"]);
    expect(r.s.view.isAdded("vps")).toBe(false);
    expect(r.s.calls.every((args) => args[0] === "machine")).toBe(true);
    expect(r.s.overlays).toEqual([]);
  });
}

test("a machine hc already has is logged in to again; one it hasn't is added in a terminal", async () => {
  const why = { kind: "needs_login" };
  expect((await refused(why, "vps", true)).said).toContain("hc machine login vps, then retry.");
  // `hc machine login vps` answers "unknown machine" for one that isn't added.
  expect(checks.wayPast(why, "vps", "vps", false)).toEqual({ command: "hc machine add vps" });
});

test("a name that leads nowhere is not found, and the way on is another name", async () => {
  const r = await refused({ kind: "unreachable", message: "cannot reach vps: ssh: Could not resolve hostname vps: Name or service not known" });
  expect(r.rows).toEqual(["MachineNot found"]);
  expect(r.said).toContain("vps was not found");
  expect(r.said).toContain("Check the name, then retry.");
  expect(r.said).not.toMatch(/ssh:|hostname|password/);
  expect(r.pills.map(([word]) => word)).toEqual(["Change the host", "Retry"]);
});

test("a machine that is there but doesn't answer says so", async () => {
  const r = await refused({ kind: "unreachable", message: "cannot reach vps: ssh: connect to host vps port 22: Connection refused" });
  expect(r.rows).toEqual(["MachineNo answer"]);
  expect(r.said).toContain("Run\u00a0ssh vps, then retry.");
  expect(r.said).not.toContain("port 22");
});

test("while hc works only the first check is on its way: it answers once, at the end", async () => {
  const s = setup({ code: 0, stdout: "{}" }, drawing);
  s.view.state.vps = "adding";
  Object.assign(s.view, { step: "checks", target: "vps" });
  const rows = all(s.view.render()).filter((n) => /^ma-check-/.test(idOf(n) ?? "")).map((n) => words(n));
  expect(rows).toEqual(["MachineChecking"]);
});

// hc answers when the test says so.
function slow(known: string[] = [], withBar = true) {
  const answers: ((r: unknown) => void)[] = [], calls: string[][] = [], store: Record<string, any> = {}, timers: ((cx: any) => void)[] = [];
  const machines = known.map((name) => ({ name, target: name, state: "needs_login" }));
  const closed: unknown[] = [];
  let held: Promise<unknown> = Promise.resolve();
  const hold = () => { let go!: () => void; held = new Promise<void>((done) => { go = done; }); return go; };
  const host = {
    View: class {}, InputState: { new: () => ({ on() {}, focus() {}, set_value(v: string) { (this as any).v = v; }, value() { return (this as any).v; } }) },
    home: () => "/home/test", readTextFile: async () => null, shared: (k: string) => store[k], setShared: (k: string, v: unknown) => { store[k] = v; }, props: () => ({ tab: "ssh" }),
    exec: async () => ({ stdout: "" }), run() {}, ...drawing, closeOverlay: (id: unknown) => closed.push(id),
    hc: (args: string[]) => {
      calls.push(args);
      if (args[1] === "add") return new Promise((done) => answers.push((r: any) => { const name = args[2].split("@").pop()!; if (r.code === 0 && !machines.some((m) => m.name === name)) machines.push({ name, target: args[2], state: "connected" }); done(r.code === 0 ? { ...r, stdout: JSON.stringify({ name, target: args[2] }) } : r); }));
      if (args[1] === "rm") return held.then(() => { machines.splice(machines.findIndex((m) => m.name === args[2]), 1); return { code: 0, stdout: "" }; });
      return Promise.resolve({ code: 0, stdout: JSON.stringify({ machines }) });
    },
  };
  const MachineAdd = loadMod(path, "MachineAdd", host);
  // The layout's bar, with tasks that outlive the page.
  const { Keeper } = loadMod("defaults/mods/sheet-tabs/keeper.js", "{ Keeper }", { ...host, learnHere() {}, checking: () => false, window: () => ({ visible: true }), machines: () => [], agents: () => [], setBadge() {} });
  const barCx: any = { notify() {}, spawn: (fn: any) => fn(barCx), timer: { every() {} } };
  let bar = withBar ? new Keeper(barCx) : null;
  const newBar = () => { bar = new Keeper(barCx); };
  // What a page waits for ends with it: its sleep never returns, as in the app.
  let page = 0;
  const wait = (mine: number) => new Promise<void>((done) => setTimeout(() => { if (mine === page) done(); }, 0));
  const cx: any = { notify() {}, stop_propagation() {}, focus_handle: () => ({ focus() {} }), sleep: () => wait(page), spawn: (fn: any) => { fn(cx); }, timer: { after() {}, every: (_ms: number, fn: any) => timers.push(fn) } };
  const open = () => { const page = new MachineAdd(); page.init({}, cx); return page; };
  const view = open();
  // All that can go on without an answer of hc's.
  const settle = async () => { for (let i = 0; i < 40; i++) { bar?.adds(); await new Promise((done) => setTimeout(done, 0)); } };
  const leave = () => { page += 1; };
  const row = (id: string) => all(view.render()).find((n) => idOf(n) === id);
  return { view, open, hold, leave, newBar, cx, answers, calls, store, machines, closed, settle, row, press: (id: string) => row(id).calls.find(([k]: [string]) => k === "on_click")[1][0](null, cx), names: () => machines.map((m) => m.name) };
}

test("the page has a name and a way out, and from the checks the cross calls off what hc is at", async () => {
  const s = slow();
  await s.settle();
  expect(words(s.row("page-crumbs"))).toBe("Connect a machine");
  s.view.add("vps", s.cx);
  await s.settle();
  s.press("ma-close");
  expect(s.closed).toHaveLength(1);
  s.answers[0]({ code: 0 });
  await s.settle();
  expect(s.names()).toEqual([]);
});

test("opened from Settings, its first step leads back there", async () => {
  const s = setup({ code: 0, stdout: "{}" }, { ...drawing, props: () => ({ tab: "ssh", from: "settings" }) });
  const step = all(s.view.render()).find((n) => idOf(n) === "page-step-0");
  expect(words(step)).toBe("Settings");
  step.calls.find(([k]: [string]) => k === "on_click")[1][0](null, { notify() {}, stop_propagation() {} });
  expect(s.ran).toEqual([["app.settings", { section: "machines" }]]);
});

test("Next is off while there is nothing to go on with, and does what Enter does", async () => {
  const s = slow();
  await s.settle();
  const on = () => s.row("ma-next").calls.some(([k]: [string]) => k === "on_click");
  expect(on()).toBe(false);
  s.view.typed = "  ";
  expect(on()).toBe(false);
  s.view.typed = "vps";
  expect(on()).toBe(true);
  // The arrows stand on a listed host: that one.
  Object.assign(s.view, { typed: "", hosts: [{ alias: "build", aliases: [], user: "dev", hostname: "build.example.com" }], at: "build" });
  s.press("ma-next");
  expect([s.view.step, s.view.target]).toEqual(["checks", "build"]);
  expect(words(s.row("ma-about"))).toBe("Connecting to builddev@build.example.com");
});

test("every outcome names the machine", () => {
  const said = (result: unknown) => checks.outcome(result, "vps");
  expect([said("adding"), said("ok"), said({ kind: "needs_login" }), said({ kind: "hc_missing" }), said({ kind: "incompatible" }), said({ kind: "unreachable", message: "timed out" }), said({ kind: "odd" })]).toEqual([
    "Connecting to vps", "vps is connected", "vps refused the login", "vps has no herdr-core", "herdr-core on vps is too old", "vps did not answer", "vps was not added"]);
});

test("while hc works the page says for how long, and nothing of how far", async () => {
  const s = slow();
  await s.settle();
  s.view.add("vps", s.cx);
  s.view.tries.vps.at -= 65_000;
  expect(words(s.row("ma-check-reached"))).toBe("MachineChecking 1:05");
  expect(all(s.view.render()).filter((n) => /^ma-(check-|cancel)/.test(idOf(n) ?? "")).map(idOf)).toEqual(["ma-check-reached", "ma-cancel"]);
});

test("Cancel and Escape go back to the host, its name still there, and what hc adds after all is not kept", async () => {
  for (const cancel of [(s: any) => s.press("ma-cancel"), (s: any) => s.view.key({ key: "escape" }, s.cx), (s: any) => s.press("ma-step-host")]) {
    const s = slow();
    await s.settle();
    s.view.add("vps", s.cx);
    await s.settle();
    cancel(s);
    expect([s.view.step, s.view.typed, s.closed]).toEqual(["host", "vps", []]);
    await s.settle();
    s.answers[0]({ code: 0 });
    await s.settle();
    expect([s.names(), s.view.step]).toEqual([[], "host"]);
    // Now Escape leaves.
    s.view.key({ key: "escape" }, s.cx);
    expect(s.closed).toHaveLength(1);
  }
});

test("called off and wanted again, the host is asked for once and kept", async () => {
  const s = slow();
  await s.settle();
  s.view.add("vps", s.cx);
  s.press("ma-cancel");
  s.view.add("vps", s.cx);
  await s.settle();
  s.answers[0]({ code: 0 });
  await s.settle();
  expect([s.calls.filter((c) => c[1] === "add").length, s.names(), s.view.step]).toEqual([1, ["vps"], "connected"]);
});

test("called off before hc was asked, it never is", async () => {
  const s = slow();
  await s.settle();
  s.view.add("vps", s.cx);
  s.press("ma-cancel");
  await s.settle();
  expect([s.calls.some((c) => c[1] === "add"), s.store["machines.adding"], s.view.step]).toEqual([false, {}, "host"]);
});

test("a machine is taken out by the name hc gave it, also after the page closed, and nothing is kept for later", async () => {
  const s = slow();
  await s.settle();
  s.view.add("me@box", s.cx);
  await s.settle();
  s.press("ma-cancel");
  s.view.key({ key: "escape" }, s.cx);
  s.leave();
  s.answers[0]({ code: 0 });
  await s.settle();
  expect(s.calls.filter((c) => c[1] === "rm")).toEqual([["machine", "rm", "box"]]);
  expect([s.names(), s.store["machines.adding"]]).toEqual([[], {}]);
  // The same name, added in a terminal a moment later, stays.
  s.machines.push({ name: "box", target: "me@box", state: "connected" });
  await s.settle();
  s.newBar();
  await s.settle();
  expect(s.names()).toEqual(["box"]);
});

test("a page that closes just as hc answers leaves nothing it called off", async () => {
  const s = slow();
  await s.settle();
  s.view.add("vps", s.cx);
  await s.settle();
  s.leave();
  s.answers[0]({ code: 0 });
  await s.settle();
  s.press("ma-cancel");
  await s.settle();
  expect([s.names(), s.store["machines.adding"]]).toEqual([[], {}]);
});

test("a layout without a bar that does it still adds and takes out, and a new bar adds nothing an earlier run asked for", async () => {
  const s = slow([], false);
  await s.settle();
  s.view.add("vps", s.cx);
  await s.settle();
  s.press("ma-cancel");
  s.answers[0]({ code: 0 });
  await s.settle();
  expect([s.names(), s.view.step]).toEqual([[], "host"]);
  s.view.add("vps", s.cx);
  await s.settle();
  s.answers[1]({ code: 0 });
  await s.settle();
  expect([s.names(), s.view.step]).toEqual([["vps"], "connected"]);
  // Asked for as the app quit, or called off and never answered: over.
  s.leave();
  s.store["machines.adding"] = { box: { at: 1 }, cloud: { at: 2, taken: true, off: true, answer: { code: 0 }, added: "vps" } };
  s.newBar();
  await s.settle();
  expect([s.answers.length, s.names(), s.store["machines.adding"]]).toEqual([2, ["vps"], {}]);
});

test("a machine the person adds after calling one off is never taken out", async () => {
  // Added in a terminal while hc was still at the one called off: hc refuses that one.
  const s = slow();
  await s.settle();
  s.view.add("studio", s.cx);
  await s.settle();
  s.press("ma-cancel");
  s.machines.push({ name: "studio", target: "studio", state: "connected" });
  s.answers[0]({ code: 1, stdout: JSON.stringify({ error: { kind: "name_taken" } }) });
  await s.settle();
  expect([s.names(), s.calls.some((c) => c[1] === "rm")]).toEqual([["studio"], false]);
  // Wanted again on a page opened anew: hc is asked once, and its answer is that page's.
  const again = slow();
  await again.settle();
  again.view.add("studio", again.cx);
  await again.settle();
  again.press("ma-cancel");
  again.leave();
  const page = again.open();
  page.add("studio", again.cx);
  await again.settle();
  expect(again.answers).toHaveLength(1);
  again.answers[0]({ code: 0 });
  await again.settle();
  expect([again.names(), page.step, again.calls.some((c) => c[1] === "rm")]).toEqual([["studio"], "connected", false]);
});

test("a host wanted again while it is being taken out is asked for anew after that", async () => {
  const s = slow();
  await s.settle();
  s.view.add("vps", s.cx);
  await s.settle();
  s.press("ma-cancel");
  const go = s.hold();
  s.answers[0]({ code: 0 });
  await s.settle();
  s.view.add("vps", s.cx);
  await s.settle();
  expect(s.answers).toHaveLength(1);
  go();
  await s.settle();
  expect([s.answers.length, s.names()]).toEqual([2, []]);
  s.answers[1]({ code: 0 });
  await s.settle();
  expect([s.names(), s.view.step]).toEqual([["vps"], "connected"]);
});

test("Cancel never takes out a machine that was there before", async () => {
  const s = slow(["vps"]);
  await s.settle();
  s.view.add("vps", s.cx);
  await s.settle();
  s.press("ma-cancel");
  s.answers[0]({ code: 0 });
  await s.settle();
  expect([s.names(), s.calls.some((c) => c[1] === "rm")]).toEqual([["vps"], false]);
});

test("an answer that never came is a machine that did not answer", async () => {
  const s = setup({}, { ...drawing, hc: async (args: string[]) => { if (args[1] === "add") throw Error("hc took longer than 30 s and was stopped"); return { code: 0, stdout: "{}" }; } });
  await s.add("vps");
  const said = words(s.view.render());
  expect(said).toContain("MachineNo answer");
  expect(said).not.toContain("stopped");
});

test("connected: every check passed, on the Checks step, and what runs there with the way to it", async () => {
  const claude = { agent: true, key: "claude", name: "Claude Code", icon: "icons/claude.svg", tint: false };
  const s = setup({ code: 0, stdout: "{}" }, { ...drawing, terminals: () => [{ address: "vps/t1", state: "live", program: claude }] });
  await s.add("vps");
  const tree = s.view.render();
  expect(all(tree).filter((n) => /^ma-check-/.test(idOf(n) ?? "")).map((n) => words(n))).toEqual(["Machine reachedOK", "Logged inOK", "herdr-core foundOK"]);
  expect(all(all(tree).find((n) => idOf(n) === "ma-step-checks")).find((n) => n.tag === "svg").args[0]).toEndWith("/check.svg");
  // It runs without a space: it can be opened. Enter presses the same.
  expect(words(all(tree).find((n) => idOf(n) === "ma-show"))).toBe("Open Claude Code");
  s.view.handle = { is_focused: () => true };
  s.view.key({ key: "enter" }, { stop_propagation() {} });
  expect(s.ran).toEqual([["terminal.peek", { terminal: "vps/t1" }]]);
});

for (const [target, quoted] of [
  ["ssh://user@[::1]:2222", "'ssh://user@[::1]:2222'"],
  ["host';echo $HOME", "'host'\\'';echo $HOME'"],
]) {
  test(`the command quotes ${target} as one shell argument`, async () => {
    const r = await refused({ kind: "host_key" }, target);
    expect(r.said).toContain(`hc machine add ${quoted}`);
    expect(r.s.calls.find((args) => args[1] === "add")?.[2]).toBe(target);
    const shell = Bun.spawnSync(["sh", "-c", `printf '%s' ${quoted}`]);
    expect(shell.exitCode).toBe(0);
    expect(shell.stdout.toString()).toBe(target);
  });
}

test("pending guidance clears when another terminal adds the host and checks Mac permissions", async () => {
  const s = setup({ code: 1, stdout: JSON.stringify({ error: { kind: "host_key" } }) });
  await s.add();
  await s.poll();
  expect(s.view.pending.has("my-host")).toBe(true);
  expect(s.view.state["my-host"]).toBe("failed");
  expect(s.probes).toEqual([]);
  s.machines.push({ target: "my-host", name: "remote" });
  await s.poll();
  expect(s.view.isAdded("my-host")).toBe(true);
  expect(s.view.state["my-host"]).toBeUndefined();
  expect(s.view.pending.size).toBe(0);
  expect(s.view.typed).toBe("");
  expect(s.view.macs["my-host"]).toEqual({ name: "remote", core: "/remote/herdr-core" });
  expect(s.probes).toEqual(["remote"]);
  const count = s.calls.length;
  await s.poll();
  expect(s.calls.length).toBeGreaterThan(count);
});

test("a machine that can't be reached is not polled for", async () => {
  const s = setup({ code: 1, stdout: JSON.stringify({ error: { kind: "offline", message: "connection refused" } }) });
  await s.add();
  expect(s.view.why["my-host"].message).toBe("connection refused");
  const count = s.calls.length;
  await s.poll();
  expect(s.calls.length).toBe(count);
});

test("success refreshes the list and clears the typed target without opening anything", async () => {
  const s = setup({ code: 0, stdout: "{}" });
  await s.add();
  expect(s.view.isAdded("my-host")).toBe(true);
  expect(s.view.state["my-host"]).toBeUndefined();
  expect(s.view.typed).toBe("");
  expect(s.probes).toEqual(["my-host"]);
  expect(s.calls.every((args) => args[0] === "machine")).toBe(true);
  expect(s.overlays).toEqual([]);
});

// The ssh config reading with real files and a real sh, started the way Herdr
// starts programs, so a Windows home (C:\Users\...) behaves as it does there.
async function hostsUnder(prefix: string) {
  const home = await mkdtemp(join(tmpdir(), prefix));
  try {
    await mkdir(join(home, ".ssh", "config.d"), { recursive: true });
    const config = "Include config.d/*\nHost direct\n";
    await writeFile(join(home, ".ssh", "config"), config);
    await writeFile(join(home, ".ssh", "config.d", "a-work"), "Host work\n  HostName 10.0.0.1\n");
    await writeFile(join(home, ".ssh", "config.d", "b-lab"), "Host lab\n");
    const values = {
      View: class {}, div() {}, svg() {}, TextView: {}, v_flex() {}, h_flex() {}, InputState: {}, Input: {},
      hc() {}, theme() {}, props: () => ({ tab: "ssh" }), closeOverlay() {}, openOverlay() {},
      home: () => home,
      readTextFile: (file: string) => readFile(file, "utf8"),
      exec: async (program: string, args: string[]) => {
        const p = Bun.spawnSync([program, ...args]);
        return { code: p.exitCode, stdout: p.stdout.toString(), stderr: p.stderr.toString() };
      },
    };
    const body = source.replace(/^import .*;\r?\n/gm, "").replace("export default class MachineAdd", "class MachineAdd");
    const parseConfig = new Function(...Object.keys(values), `${body}; return parseConfig;`)(...Object.values(values));
    return (await parseConfig(config)).map((h: any) => [h.alias, h.hostname]);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
}

test("every file a wildcard Include matches is listed", async () => {
  expect(await hostsUnder("herdr-ssh-")).toEqual([["work", "10.0.0.1"], ["lab", null], ["direct", null]]);
});

test("a wildcard Include is listed under a home with a space", async () => {
  expect(await hostsUnder("herdr ssh ")).toEqual([["work", "10.0.0.1"], ["lab", null], ["direct", null]]);
});

const buttonSource = await readFile(new URL("../defaults/mods/machine-add/button.js", import.meta.url), "utf8");
const herdSource = await readFile(new URL("../defaults/mods/machine-add/herd.js", import.meta.url), "utf8");

function herdSetup(respond: (args: string[], options: { on?: string }) => unknown, status = { joined: true, admin: true }) {
  const calls: string[][] = [];
  const closed: string[] = [];
  const returned: unknown[][] = [];
  const saved = new Map();
  const tasks: Promise<void>[] = [];
  const timers: ((cx: any) => void)[] = [];
  const buttons = new Map<string, () => void>();
  const polygons: number[][][] = [];
  let visible = true;
  const cx = {
    notify() {}, stop_propagation() {}, write_to_clipboard(_value: string) {},
    open_url() {},
    spawn(task: (cx: any) => Promise<void>) { tasks.push(task(cx)); },
    timer: { every(_ms: number, tick: (cx: any) => void) { timers.push(tick); } },
  };
  function element() {
    let id = "";
    const el: any = new Proxy({}, {
      get: (_, method) => {
        if (method === "id") return (value: string) => { id = value; return el; };
        if (method === "on_click") return (click: any) => { buttons.set(id, () => click(null, cx)); return el; };
        if (method === "when") return (show: boolean, build: any) => show ? build(el) : el;
        return () => el;
      },
    });
    return el;
  }
  const values = {
    View: class {}, settings: () => ({ font_family: "Fira Code" }), div: element, h_flex: element, v_flex: element, svg: element,
    PathBuilder: { fill: () => ({ add_polygon: (points: number[][]) => polygons.push(points), build: () => polygons }) },
    Input: { new: element },
    InputState: { new: () => {
      let value = "";
      return { on() {}, set_value(next: string) { value = next; }, value: () => value };
    } },
    setShared: (key: string, value: unknown) => saved.set(key, value),
    window: () => ({ visible }),
    exec: async (_program: string, [_, ...args]: string[], options: { on?: string }) => {
      calls.push(args);
      const data = await (args.join(" ") === "network status" ? status
        : args.join(" ") === "server status" ? { core: { name: "desktop" } }
          : respond(args, options));
      return { code: (data as any)?.error ? 1 : 0, stdout: JSON.stringify(data) };
    },
  };
  // The real pill, drawn with the same fake elements.
  const pillSource = buttonSource.replace(/^import .*;\n/gm, "").replace(/^export /gm, "");
  Object.assign(values, new Function("div", "svg", "h_flex", "Button", `${pillSource}\nreturn { alpha, pill };`)(element, element, element, { new: (id: string) => element().id(id) }));
  const { Copied } = loadMod("defaults/mods/machine-add/copied.js", "{ Copied }", values);
  const HerdAdd = new Function(...Object.keys(values), herdSource.replace(/^import .*;\n/gm, "").replace("export class HerdAdd", "return class HerdAdd"))(...Object.values(values));
  const MachineAdd = loadMod(path, "MachineAdd", { ...values, props: () => ({ overlay: "add" }), closeOverlay: (id: string) => closed.push(id),
    run: (command: string, args: unknown) => returned.push([command, args]) });
  const view = new MachineAdd();
  view.copied = new Copied();
  view.herd = new HerdAdd(view, {}, cx);
  async function settled() {
    while (tasks.length) await Promise.all(tasks.splice(0));
  }
  return { view, herd: view.herd, calls, closed, returned, saved, cx, buttons, polygons, settled,
    setVisible(value: boolean) { visible = value; },
    tick() { timers.forEach(timer => timer(cx)); },
  };
}

const fullInvite = { id: "full", token: "herdr-invite/2:full", expires_at: 4_000_000_000, admin: true };
const herdTheme = { muted: "#ccc", accent: "#abc", foreground: "#eee" };

test("dismissing waits for a slow invite to be created and cancels it before closing", async () => {
  const creation = Promise.withResolvers<typeof fullInvite>();
  const started = Promise.withResolvers<void>();
  const screen = herdSetup(args => {
    if (args.length === 1) { started.resolve(); return creation.promise; }
    return { cancelled: 1 };
  });
  await started.promise;
  screen.view.key({ key: "escape" }, screen.cx);
  expect(screen.closed).toEqual([]);
  expect(screen.calls).toEqual([["network", "status"], ["invite"]]);
  creation.resolve(fullInvite);
  await screen.settled();
  expect(screen.calls.at(-1)).toEqual(["invite", "--cancel", "full"]);
  expect(screen.closed).toEqual(["add"]);
});

test("dismissing waits for the temporary SSH add and removes it without joining", async () => {
  const adding = Promise.withResolvers<{ name: string }>();
  const started = Promise.withResolvers<void>();
  const screen = herdSetup(args => {
    if (args.length === 1) return fullInvite;
    if (args[1] === "add") { started.resolve(); return adding.promise; }
    return {};
  });
  await screen.settled();
  screen.herd.invite(screen.cx, false, { name: "lab", target: "lab" });
  await started.promise;
  screen.view.key({ key: "escape" }, screen.cx);
  expect(screen.closed).toEqual([]);
  expect(screen.calls).not.toContainEqual(["machine", "rm", "--ssh", "herd-setup-full"]);
  adding.resolve({ name: "herd-setup-full" });
  await screen.settled();
  expect(screen.calls.filter(args => args[0] === "machine")).toEqual([
    ["machine", "add", "--temp", "--name", "herd-setup-full", "--", "lab"],
    ["machine", "rm", "--ssh", "herd-setup-full"],
  ]);
  expect(screen.calls.some(args => args[0] === "join")).toBe(false);
  expect(screen.closed).toEqual(["add"]);
});

test("failed SSH joining removes the temporary route and retains a copyable fallback", async () => {
  const screen = herdSetup((args, options) => {
    if (args.length === 1) return fullInvite;
    if (args[0] === "join") {
      expect(options.on).toBe("herd-setup-full");
      return { error: { message: "unreachable" } };
    }
    return {};
  });
  await screen.settled();
  screen.herd.invite(screen.cx, false, { name: "lab", target: "lab" });
  await screen.settled();
  expect(screen.calls.at(-1)).toEqual(["machine", "rm", "--ssh", "herd-setup-full"]);
  screen.herd.inviteSheet(herdTheme);
  let copied = "";
  screen.cx.write_to_clipboard = (value: string) => { copied = value; };
  screen.buttons.get("herd-copy")?.();
  expect(copied).toBe("hc join herdr-invite/2:full --name lab");
});

test("a limited invite replaces the old code and pauses polling while hidden", async () => {
  const screen = herdSetup(args => args[0] === "invite" && args.length === 1 ? {
    ...fullInvite, qr_svg: '<svg viewBox="0 0 48 48"><path fill="black" d="M4 5h1v1h-1z"/></svg>',
  } : args[1] === "--no-admin" ? { ...fullInvite, id: "limited", admin: false } : { invites: [] });
  await screen.settled();
  expect(screen.polygons).toEqual([[[16, 20], [20, 20], [20, 24], [16, 24]]]);
  screen.herd.scope.add("local-key");
  screen.herd.expiry = "2h";
  screen.herd.limited = true;
  // The replaced code must be cancelled before the next one is minted.
  screen.herd.invite(screen.cx, true);
  await screen.settled();
  expect(screen.calls.slice(-2)).toEqual([
    ["invite", "--cancel", "full"], ["invite", "--no-admin", "--outbound", "local-key", "--ttl", "2h"],
  ]);
  screen.setVisible(false);
  screen.tick();
  expect(screen.calls.at(-1)?.[1]).toBe("--no-admin");
  screen.setVisible(true);
  screen.tick();
  await screen.settled();
  expect(screen.calls.at(-1)).toEqual(["invite", "--list"]);
});

test("non-admin members dismiss discovery without starting the invite or reading the hostname", async () => {
  const screen = herdSetup(() => { throw new Error("unexpected command"); }, { joined: true, admin: false });
  await screen.settled();
  screen.herd.overview(herdTheme);
  expect(screen.buttons.has("herd-invite")).toBe(false);
  screen.herd.invite(screen.cx);
  expect(screen.calls).toEqual([["network", "status"]]);
  expect(screen.saved.get("herd.discoveryDismissed")).toBe(true);
});

test("failed login cancellation clears the pending approval and permits another login", async () => {
  const wait = Promise.withResolvers<unknown>();
  const waiting = Promise.withResolvers<void>();
  const screen = herdSetup(args => {
    if (args[2] === "start") return { url: "http://127.0.0.1/approve", user_code: "TEST" };
    if (args[2] === "wait") { waiting.resolve(); return wait.promise; }
    return { error: { message: "no pending login" } };
  }, { joined: false, admin: false });
  await screen.settled();
  expect(screen.herd.startName.value()).toBe("desktop");
  screen.herd.login(screen.cx);
  await waiting.promise;
  screen.herd.cancelApproval(screen.cx);
  wait.resolve({ error: { message: "cancelled" } });
  await screen.settled();
  expect(screen.herd.loginPending).toBe(false);
  expect(screen.herd.approval).toBeNull();
  expect(screen.herd.error).toBe("no pending login");
});

test("Escape from the Settings hand-off cancels the invite and returns to Your herd", async () => {
  const cancelled = Promise.withResolvers<{ cancelled: number }>();
  const started = Promise.withResolvers<void>();
  const screen = herdSetup(args => {
    if (args.length === 1) return fullInvite;
    started.resolve();
    return cancelled.promise;
  });
  screen.view.fromSettings = true;
  await screen.settled();
  screen.view.key({ key: "escape" }, screen.cx);
  await started.promise;
  expect(screen.calls.at(-1)).toEqual(["invite", "--cancel", "full"]);
  expect(screen.closed).toEqual([]);
  expect(screen.returned).toEqual([]);
  cancelled.resolve({ cancelled: 1 });
  await screen.settled();
  expect(screen.closed).toEqual(["add"]);
  expect(screen.returned).toEqual([["app.settings", { section: "machines" }]]);
});

test("the checks claim only what is known, and end at the one that failed", () => {
  const states = (result: unknown) => checks.checkRows(result).map((row: any) => `${row.label}: ${row.state}`);
  expect(states("adding")).toEqual(["Machine: checking"]);
  expect(states("ok")).toEqual(["Machine reached: ok", "Logged in: ok", "herdr-core found: ok"]);
  expect(states({ kind: "unreachable", message: "Host key verification failed." })).toEqual(["Machine reached: ok", "Login: refused"]);
  expect(states({ kind: "hc_missing", message: "hc is not installed on vps" })).toEqual(["Machine reached: ok", "Logged in: ok", "herdr-core: missing"]);
  expect(states({ kind: "incompatible" })).toEqual(["Machine reached: ok", "Logged in: ok", "herdr-core: old"]);
  expect(states({ kind: "usage", message: "a machine by that name is here" })).toEqual(["Machine: failed"]);
});

test("the way past is the exact command for the check that failed", () => {
  const way = (why: unknown, quoted = "vps") => checks.wayPast(why, "vps", quoted);
  expect(way({ kind: "unreachable", message: "timed out" })).toEqual({ command: "ssh vps" });
  expect(way({ kind: "hc_missing" }, "'a b'")).toEqual({ command: "hc machine add 'a b'" });
  expect(way({ kind: "usage", message: "a machine by that name is here\nmore" })).toEqual({ text: "A machine by that name is here." });
});

test("adding walks from the host to its checks to connected", async () => {
  const failed = setup({ code: 1, stdout: JSON.stringify({ error: { kind: "auth_failed", message: "denied" } }) });
  expect(failed.view.step).toBe("host");
  await failed.add();
  expect([failed.view.step, failed.view.target, failed.view.why["my-host"].kind]).toEqual(["checks", "my-host", "auth_failed"]);
  failed.machines.push({ target: "my-host", name: "remote" });
  await failed.poll();
  expect(failed.view.step).toBe("connected");

  const added = setup({ code: 0, stdout: "{}" });
  await added.add();
  expect(added.view.step).toBe("connected");
});

test("a connected machine counts what runs on it, agents first", () => {
  const term = (address: string, program: any) => ({ address, state: "live", program });
  const claude = { agent: true, key: "claude", name: "Claude Code", icon: "icons/claude.svg", tint: false };
  expect(checks.found([
    term("vps/t1", { agent: false, key: "shell" }), term("vps/t2", claude), term("vps/t3", claude), term("t4", claude),
  ], "vps").map((g: any) => [g.name, g.count])).toEqual([["Claude Code", 2], ["Terminals", 1]]);
});

test("the arrows walk the listed hosts from the field, each brought into view, and Enter adds the one they are on", async () => {
  const shown: number[] = [], handlers: Record<string, any> = {};
  const s = setup({ code: 0, stdout: "{}" }, { ...drawing, ScrollHandle: { new: () => ({ scroll_to_item: (i: number) => shown.push(i) }) },
    InputState: { new: () => ({ on: (name: string, then: any) => { handlers[name] = then; }, focus() {}, set_value() {}, value: () => "" }) } });
  await s.poll();
  s.view.hosts = Array.from({ length: 30 }, (_, i) => ({ alias: `host-${i}`, aliases: [] }));
  const cx = { notify() {}, stop_propagation() {}, spawn() {} };
  const press = (key: string) => s.view.key({ key }, cx);
  for (let i = 0; i < 31; i++) press("down");
  expect([s.view.at, shown.at(-1)]).toEqual(["host-29", 29]);
  // The one row with the ring is the one Enter adds.
  const ringed = all(s.view.render()).filter((n) => /^ma-row-/.test(idOf(n) ?? "") && n.kids.some((k: any) => k?.calls?.some(([c]: [string]) => c === "border_2")));
  expect(ringed.map(idOf)).toEqual(["ma-row-host-29"]);
  handlers.submit({}, cx);
  expect([s.view.target, s.view.state["host-29"]]).toEqual(["host-29", "adding"]);
  s.view.step = "host";
  press("down"); press("up");
  expect(s.view.at).toBeNull();
});

test("Escape after a refusal goes back to the host too, and only then out of the page", async () => {
  const s = slow();
  await s.settle();
  s.view.add("vps", s.cx);
  await s.settle();
  s.answers[0]({ code: 1, stderr: JSON.stringify({ error: { kind: "unreachable", message: "no route" } }) });
  await s.settle();
  expect([s.view.step, s.view.state.vps]).toEqual(["checks", "failed"]);
  s.view.key({ key: "escape" }, s.cx);
  expect([s.view.step, s.view.typed, s.closed]).toEqual(["host", "vps", []]);
  s.view.key({ key: "escape" }, s.cx);
  expect(s.closed).toHaveLength(1);
});
