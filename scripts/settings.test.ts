import { test, expect, mock } from "bun:test";
import { loadMod } from "./mods.ts";
import ts from "typescript";

// What a click in the Settings window writes to settings.json, without a window or a core.
// settings.json as the mod sees it through readTextFile / writeTextFile.
const disk: {
  raw: string | null;
  writes: number;
  fail?: string;
  readFail?: string;
  race?: string;
  beforeWrite?: () => Promise<void>;
  toasts: any[];
} = { raw: null, writes: 0, toasts: [] };

function resetDisk(raw: string | null, { fail, readFail, race }: Pick<typeof disk, "fail" | "readFail" | "race"> = {}) {
  Object.assign(disk, { raw, writes: 0, fail, readFail, race, beforeWrite: undefined, toasts: [] });
  shown.name = "example";
}

function delayNextWrite() {
  let signalStarted!: () => void;
  let release!: () => void;
  const started = new Promise<void>((resolve) => { signalStarted = resolve; });
  const released = new Promise<void>((resolve) => { release = resolve; });
  disk.beforeWrite = () => {
    disk.beforeWrite = undefined;
    signalStarted();
    return released;
  };
  return { started, release };
}
const shown = {
  name: "example",
  options: {
    zebra: { kind: "switch", label: "Zebra", default: false },
    apple: { kind: "switch", label: "Apple", default: true },
    mode: { kind: "choice", label: "Sidebar button", default: "rail", choices: [
      { value: "rail", label: "Rail" }, { value: "hide", label: "Hide" },
    ] },
  },
};
const element: any = new Proxy({}, {
  get: () => () => element,
});
type Rendered = {
  items: (Rendered | string)[];
  id?: string;
  click?: (event: unknown, cx: unknown) => void;
};

function recordElement() {
  const node: Rendered = { items: [] };
  const proxy: any = new Proxy(node, {
    get(target, method) {
      if (method in target || method === "id" || method === "click") {
        if (method === "id" && !target.id) return (id: string) => { target.id = id; return proxy; };
        return Reflect.get(target, method);
      }
      if (method === "child") return (item: Rendered | string) => { node.items.push(item); return proxy; };
      if (method === "children") return (items: Rendered[]) => { node.items.push(...items); return proxy; };
      if (method === "when") return (yes: boolean, build: (el: Rendered) => void) => { if (yes) build(proxy); return proxy; };
      if (method === "on_click") return (action: Rendered["click"]) => { node.click = action; return proxy; };
      return () => proxy;
    },
  });
  return proxy;
}

function* renderedItems(node: Rendered | string): Iterable<Rendered | string> {
  yield node;
  if (typeof node !== "string") for (const child of node.items) yield* renderedItems(child);
}

function control(tree: Rendered | string, id: string) {
  return Array.from(renderedItems(tree)).find((item): item is Rendered => typeof item !== "string" && item.id === id);
}

function activeLayout(tree: Rendered, name: string) {
  const tile = `st-l-${name}`;
  const section = tree.items.find((item) => control(item, tile));
  expect(section).toBeDefined();
  return section!;
}

let record = false;
let platform = "linux";
let herdEnabled = true;
let listedAgents: { address: string }[] = [];
let boundKeys: { section: string; keys: string; action: string }[] = [];
const overlayChanges: unknown[][] = [];
let wslList: { code: number; stdout: string; stderr: string } | Error;
const commands: string[] = [];
let otherLayouts: Record<string, { title?: string }> = {};
const makeElement = () => record ? recordElement() : element;
let unavailable: Record<string, unknown> = {};
let herdHc: ((args: string[]) => Promise<{ code: number; stdout: string; stderr: string }>) | undefined;
mock.module("gpui-kit", () => ({ View: class {}, div: makeElement, svg: makeElement, image: makeElement, PathBuilder: {} }));
mock.module("gpui-base", () => ({
  h_flex: makeElement, v_flex: makeElement, TextView: {}, Popup: { new: makeElement },
  Button: { new: (id: string) => makeElement().id(id) },
  Scrollbar: { new: makeElement, vertical: makeElement },
  ScrollHandle: { new: () => ({ release() {} }) }, InputState: { new: makeElement }, Input: { new: makeElement },
}));
mock.module("herdr", () => ({
  agents: () => listedAgents, keys: () => boundKeys, spaces: () => [], terminals: () => [], panes: () => [],
  theme: () => ({ background: "#17191d", foreground: "#eeeeef", border: "#ffffff18", blocked: "#f0705f" }), themes: () => [], fonts: () => [], settings: () => ({ zoom: 1 }),
  telemetry: () => ({}), playSound: () => {}, props: () => ({ overlay: "settings" }),
  closeOverlay: (id: string) => overlayChanges.push(["close", id]),
  openOverlay: (spec: unknown) => overlayChanges.push(["open", spec]),
  nextCommand: () => new Promise(() => {}),
  window: () => ({ platform }),
  updates: () => ({ app: {}, core: { version: "0.1.22" } }),
  hc: async (args: string[]) => herdHc ? herdHc(args) : ({ code: 0, stdout: '{"machines":[]}', stderr: "" }),
  exec: async () => {
    if (wslList instanceof Error) throw wslList;
    return wslList;
  },
  layout: () => otherLayouts[shown.name] ?? shown,
  layouts: () => ["example", ...Object.keys(otherLayouts)],
  run: (cmd: string, args: { name: string }) => {
    commands.push(cmd);
    if (cmd === "layout.switch") shown.name = args.name;
  },
  layoutOptions: () => ({}),
  unavailableLayoutOptions: () => unavailable,
  shared: (key: string) => key === "herd.enabled" ? herdEnabled : shown.name,
  home: () => "/home", appHome: () => "/home", setShared: () => {},
  notify: (n: any) => { disk.toasts.push(n); },
  readTextFile: async () => {
    if (disk.readFail) throw new Error(disk.readFail);
    return disk.raw;
  },
  writeTextFile: async (_path: string, text: string, expected: string | null) => {
    disk.writes++;
    if (disk.beforeWrite) await disk.beforeWrite();
    if (disk.fail) throw new Error(disk.fail);
    if (disk.race !== undefined) {
      disk.raw = disk.race;
      disk.race = undefined;
    }
    if (expected !== disk.raw) throw new Error("changed since read");
    disk.raw = text;
  },
}));
const { default: Settings } = await import("../defaults/frame/settings/main.js");
const { surfaces } = await import("../defaults/frame/settings/surface.js");
const { Copied } = await import("../defaults/frame/settings/copied.js");

function contrastRatio(a: string, b: string) {
  const luminance = (hex: string) => [0.2126, 0.7152, 0.0722].reduce((sum, weight, i) => {
    const offset = 1 + i * 2;
    const channel = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return sum + weight * (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  }, 0);
  const [dark, light] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (light + 0.05) / (dark + 0.05);
}

const win98 = (await Bun.file(new URL("../defaults/themes/win98.json", import.meta.url)).json()).colors;
test.each([
  ["Graphite", { background: "#17191d", popover: "#25272b", foreground: "#eeeeef", muted: "#98999b", border: "#ffffff18", blocked: "#f0705f" }],
  ["Paper", { background: "#ffffff", popover: "#ffffff", foreground: "#1b1b1e", muted: "#69696b", border: "#00000017", blocked: "#c93c2c" }],
  ["Win98", win98],
])("%s keeps the pages readable", (name, theme) => {
  const colors = surfaces(theme);
  for (const ground of [colors.background, colors.popover, colors.raised]) {
    for (const text of [colors.foreground, colors.muted, colors.dim, colors.danger]) {
      expect(contrastRatio(text, ground)).toBeGreaterThanOrEqual(4.5);
    }
  }
  // Its background is a terminal's, which can't carry the words: the panels' ground does.
  if (name === "Win98") expect(colors.background).toBe(theme.popover);
});

test.each(["onyx", "chalk"])("%s draws the pages in its own colors, danger in its error red", async (name) => {
  const file = await Bun.file(new URL(`../defaults/themes/${name}.json`, import.meta.url)).json();
  const theme = { background: file.background, ...file.colors };
  const colors = surfaces(theme);
  for (const part of ["background", "popover", "raised", "foreground", "muted", "dim", "border", "hairline", "control", "control_hover", "float_border"]) {
    expect(colors[part], part).toBe(theme[part]);
  }
  expect(colors.danger).toBe(theme.error);
});

function settled(invoke: (cx: unknown) => void) {
  return new Promise<void>((done) => {
    invoke({ spawn: (task: (cx: unknown) => Promise<void>) => task({ notify: done }) });
  });
}

async function change(raw: string | null, edit: (q: Record<string, any>) => void, fail?: string, readFail?: string) {
  resetDisk(raw, { fail, readFail });
  const view = new Settings();
  await settled((cx) => view.change(edit, cx));
  return { view, toasts: disk.toasts };
}

test("unavailable positions keep their row, explain why, and cannot be clicked", () => {
  record = true;
  unavailable = {
    zebra: { blocked: { off: ["usage"] }, active: "on" },
    mode: { blocked: { hide: ["panel"] }, active: "rail" },
  };
  try {
    const view = new Settings();
    const tree = view.layoutOptionRows({});
    const strings = [...renderedItems(tree)].filter((item) => typeof item === "string");
    expect(strings).toContain("Zebra");
    expect(strings).toContain("Requires mod: usage.");
    expect(strings).toContain("Requires mod: panel.");
    expect(control(tree, "st-opt-zebra-0")).toBeDefined();
    expect(control(tree, "st-opt-zebra-0")?.click).toBeUndefined();
    expect(control(tree, "st-opt-zebra-1")?.click).toBeFunction();
    expect(control(tree, "st-opt-mode-0")?.click).toBeFunction();
    expect(control(tree, "st-opt-mode-1")?.click).toBeUndefined();
  } finally {
    record = false;
    unavailable = {};
  }
});

test("a change writes settings.json, keeping what else it holds", async () => {
  const { view, toasts } = await change('{"font_size": 15}', (q) => { q.wsl = "Ubuntu"; });
  expect(JSON.parse(disk.raw!)).toEqual({ font_size: 15, wsl: "Ubuntu" });
  expect(view.person).toEqual({ font_size: 15, wsl: "Ubuntu" });
  expect(toasts).toEqual([]);
});

type Choice = (value: string, cx: unknown) => void;

function captureChoice(view: InstanceType<typeof Settings>, render: () => void) {
  let choose!: Choice;
  view.layoutOptionPicker = (_t: unknown, _id: string, _options: unknown, _selected: unknown, action: Choice) => {
    choose = action;
    return element;
  };
  render();
  return (value: string) => settled((cx) => choose(value, cx));
}

async function clickFirstOption(raw: string, race?: string, clicks = 1) {
  resetDisk(raw, { race });
  const view = new Settings();
  const labels: string[] = [];
  const actions: ((event: unknown, cx: unknown) => void)[] = [];
  view.row = (_t: unknown, label: string) => { labels.push(label); return element; };
  view.toggle = (_t: unknown, _id: string, _on: boolean, action: (event: unknown, cx: unknown) => void) => {
    actions.push(action);
    return element;
  };
  captureChoice(view, () => view.layoutOptionRows({}));
  expect(labels).toEqual(["Zebra", "Apple", "Sidebar button"]);
  await Promise.all(Array.from({ length: clicks }, () => settled((cx) => actions[0](null, cx))));
  return view;
}

function layoutChoice(view: InstanceType<typeof Settings>) {
  view.row = () => element;
  view.toggle = () => element;
  return captureChoice(view, () => view.layoutOptionRows({}));
}

test("the Layout card follows a pick and brings its options with it", () => {
  resetDisk(null);
  otherLayouts = Object.fromEntries(Array.from({ length: 11 }, (_, i) => [
    `other-${i}`, { title: `Other ${i}` },
  ]));
  record = true;
  try {
    const view = new Settings();
    view.previews = {};
    view.layoutTitles = Object.fromEntries(Object.entries(otherLayouts).map(([name, { title }]) => [name, title]));
    const cx = { spawn() {}, notify() {} };
    const first = view.layoutPicker({}, cx);
    const firstActive = activeLayout(first, "example");
    expect(Array.from(renderedItems(firstActive))).toContain("Zebra");
    expect(control(firstActive, "st-opt-zebra")).toBeDefined();
    expect(control(firstActive, "st-l-other-0")).toBeUndefined();
    expect(Array.from(renderedItems(first))).toContain("11");
    const next = control(first, "st-l-other-0");
    expect(next).toBeDefined();
    next!.click!(null, cx);

    const second = view.layoutPicker({}, cx);
    const active = activeLayout(second, "other-0");
    expect(Array.from(renderedItems(active))).toContain("Other 0");
    expect(Array.from(renderedItems(active))).toContain("This layout has no options.");
    expect(control(second, "st-opt-zebra")).toBeUndefined();
    expect(control(active, "st-l-example")).toBeUndefined();
    expect(Array.from(renderedItems(second))).toContain("11");

    otherLayouts = { "other-0": otherLayouts["other-0"], "other-1": otherLayouts["other-1"] };
    const third = Array.from(renderedItems(view.layoutPicker({}, cx)));
    expect(third).toContain("2");
  } finally {
    record = false;
    otherLayouts = {};
  }
});

test("an option click can save when settings.json is empty", async () => {
  resetDisk("");
  await layoutChoice(new Settings())("hide");
  expect(JSON.parse(disk.raw!)).toEqual({ layouts: { example: { mode: "hide" } } });
  expect(disk.toasts).toEqual([]);
});

test("overlapping clicks keep the layout each control was rendered for", async () => {
  resetDisk('{"layouts":{"example":{"mode":"rail"},"other":{"mode":"hide"}},"keep":1}');
  const view = new Settings();
  const example = layoutChoice(view);
  const write = delayNextWrite();
  const pending = example("hide");
  await write.started;
  shown.name = "other";
  const other = layoutChoice(view);
  const second = other("rail");
  write.release();
  await Promise.all([pending, second]);
  expect(JSON.parse(disk.raw!)).toEqual({ layouts: { example: { mode: "hide" }, other: { mode: "rail" } }, keep: 1 });
  expect(disk.toasts).toEqual([]);
});

test("an option click retries a conflict and preserves unrelated choices", async () => {
  const raw = '{"layouts":{"example":{"retired":"keep"},"other":{"mode":"full"}},"outside":1}';
  const raced = '{"layouts":{"example":{"retired":"keep"},"other":{"mode":"full"}},"outside":2}';
  await clickFirstOption(raw, raced);
  expect(disk.writes).toBe(2);
  expect(JSON.parse(disk.raw!)).toEqual({
    layouts: { example: { retired: "keep", zebra: true }, other: { mode: "full" } },
    outside: 2,
  });
  expect(disk.toasts).toEqual([]);
});

test("two switch clicks before reload flip the latest saved value twice", async () => {
  await clickFirstOption('{"layouts":{"example":{"zebra":"retired","keep":1}}}', undefined, 2);
  expect(JSON.parse(disk.raw!)).toEqual({ layouts: { example: { zebra: false, keep: 1 } } });
  expect(disk.writes).toBeGreaterThanOrEqual(2);
  expect(disk.toasts).toEqual([]);
});

test("an option click leaves malformed settings maps alone", async () => {
  for (const raw of ['{"layouts":[]}', '{"layouts":{"example":[]}}']) {
    const view = await clickFirstOption(raw);
    expect(disk.raw).toBe(raw);
    expect(disk.writes).toBe(0);
    expect(view.settingsErrors["layout:example:zebra"]).toContain("must be an object");
  }
});

test("a broken settings.json is never written over, and says so", async () => {
  for (const raw of ['{"font_size": 15, "theme": "x",}', "null", "[]", "42", "{broken"]) {
    const { toasts } = await change(raw, (q) => { q.wsl = "Ubuntu"; });
    expect(disk.writes).toBe(0);
    expect(toasts).toEqual([{ title: "settings.json has errors: fix it first", level: "error" }]);
  }
});

test("a write that keeps failing is reported, not dropped", async () => {
  const { view, toasts } = await change("{}", (q) => { q.wsl = "Ubuntu"; }, "disk full");
  expect(disk.writes).toBe(3);
  expect(toasts).toEqual([{ title: "Not saved to settings.json", body: "disk full", level: "error" }]);
  expect(view.person?.wsl).toBeUndefined();
});

test("a settings.json that can't be read, or an edit that throws, says why", async () => {
  const unread = await change("{}", (q) => { q.wsl = "Ubuntu"; }, undefined, "permission denied");
  expect(disk.writes).toBe(0);
  expect(unread.toasts).toEqual([{ title: "Cannot read settings.json", body: "permission denied", level: "error" }]);

  const thrown = await change("{}", () => { throw new Error("no such section"); });
  expect(disk.writes).toBe(0);
  expect(thrown.toasts).toEqual([{ title: "Cannot read settings.json", body: "no such section", level: "error" }]);
});

test("Settings surfaces distro list failures and recovers without losing the selected distro", async () => {
  const view = new Settings();
  view.person = { wsl: "Ubuntu" };
  view.wslDistros = [];
  platform = "windows";
  try {
    wslList = new Error("wsl.exe unavailable");
    await view.loadWsl();
    expect(view.wslListError).toContain("Couldn't list WSL distros: Error: wsl.exe unavailable");
    expect(view.person.wsl).toBe("Ubuntu");
    wslList = { code: 1, stdout: "", stderr: "WSL is starting" };
    await view.loadWsl();
    expect(view.wslListError).toContain("WSL is starting");
    wslList = { code: 0, stdout: "Ubuntu\r\n日本語\r\nubuntu\r\ndocker-desktop\r\n", stderr: "" };
    await view.loadWsl();
    expect(view.wslListError).toBeNull();
    expect(view.wslDistros).toEqual(["Ubuntu", "日本語"]);
  } finally {
    platform = "linux";
  }
});

test("Settings WSL Restart runs app.restart without requesting an update", () => {
  const view = new Settings();
  view.person = { wsl: "Ubuntu" };
  view.wslDistros = ["Ubuntu"];
  view.machineList = [];
  commands.length = 0;
  record = true;
  platform = "windows";
  try {
    const restart = control(view.machines({}), "st-wsl-restart");
    expect(restart?.click).toBeFunction();
    restart!.click!(null, {});
    expect(commands).toEqual(["app.restart"]);
  } finally {
    record = false;
    platform = "linux";
  }
});

test("Settings saves the chosen distro at once and keeps what else settings.json holds", async () => {
  resetDisk('{"font":"Geist","core":"/home/Name With Space/hc"}');
  const view = new Settings();
  view.handle = { focus() {} };
  await view.load();
  await settled((cx) => view.selectWsl("Ubuntu", cx));
  const expected = { font: "Geist", core: "/home/Name With Space/hc", wsl: "Ubuntu" };
  expect(view.person).toEqual(expected);
  expect(JSON.parse(disk.raw!)).toEqual(expected);
});

test("Settings saves Windows as no distro", async () => {
  resetDisk('{"font":"Geist","wsl":"Ubuntu"}');
  const view = new Settings();
  view.handle = { focus() {} };
  await view.load();
  await settled((cx) => view.selectWsl(null, cx));
  expect(view.person).toEqual({ font: "Geist" });
  expect(JSON.parse(disk.raw!)).toEqual({ font: "Geist" });
});

test("Your herd keeps the paused cloud link and gates setup and invites by core state", () => {
  const view = new Settings();
  const t = { dim: "#aaa", working: "#aa0", border: "#333", background: "#111", blocked: "#f00" };
  record = true;
  try {
    view.herd = { joined: true, admin: true, relay_state: "cut", sync_state: "connected" };
    let tree = view.herdStatus(t);
    expect(Array.from(renderedItems(tree))).toContain("Relay access paused");
    expect(control(tree, "st-herd-cloud")?.click).toBeDefined();
    expect(control(view.machineHeaderAction(t), "st-herd-invite")?.click).toBeDefined();

    view.herd = { joined: true, admin: false, mode: "hosted", sync_state: "connected" };
    tree = view.herdStatus(t);
    expect(control(view.machineHeaderAction(t), "st-herd-invite")?.click).toBeDefined();
    expect(Array.from(renderedItems(tree))).toContain("Limited access · only herd admins can invite devices and manage access.");

    view.herd.admin = true;
    expect(control(view.machineHeaderAction(t), "st-herd-invite")?.click).toBeDefined();
    view.herd = { joined: false };
    expect(control(view.machineHeaderAction(t), "st-herd-setup")?.click).toBeDefined();
  } finally { record = false; }
});

test("limited and last-admin devices cannot change the admin toggle", () => {
  const view = new Settings();
  view.copied = new Copied();
  const desktop = { key: "desktop", name: "Desktop", inbound: "everyone", outbound: "everyone", admin: true };
  const phone = { key: "phone", name: "Phone", inbound: "nobody", outbound: "desktop", expires_at: 4_000_000_000, admin: false };
  const t = { muted: "#ccc", blocked: "#f00", border: "#333", background: "#111" };
  view.herd = { admin: true, members: [desktop, phone] };
  record = true;
  try {
    const limited = view.deviceDetail(t, phone);
    expect(control(limited, "st-device-admin")?.click).toBeUndefined();
    expect(control(limited, "st-device-scope-desktop")?.click).toBeDefined();
    expect(control(limited, "st-device-extend")?.click).toBeDefined();
    expect(control(view.deviceDetail(t, desktop), "st-device-admin")?.click).toBeUndefined();

    phone.outbound = "everyone";
    phone.expires_at = 0;
    const calls: string[][] = [];
    view.herdAction = (args: string[]) => calls.push(args);
    control(view.deviceDetail(t, phone), "st-device-admin")?.click?.(null, null);
    expect(calls).toEqual([["machine", "access", "phone", "--admin", "on"]]);

    view.herd.admin = false;
    const readOnly = view.deviceDetail(t, phone);
    expect(control(readOnly, "st-device-admin")?.click).toBeUndefined();
    expect(control(readOnly, "st-herd-danger")).toBeUndefined();
  } finally { record = false; }
});

test("Your herd keeps SSH add available when it cannot offer setup or invites", () => {
  const view = new Settings();
  view.person = {};
  view.machineList = [];
  const tabs: string[] = [];
  view.openMachineAdd = (tab: string) => tabs.push(tab);
  const t = { working: "#aa0", border: "#333", background: "#111", blocked: "#f00" };
  record = true;
  try {
    for (const status of [
      undefined,
      { error: { kind: "usage" } },
      { joined: true, admin: false, sync_state: "connected" },
      { joined: true, admin: true, sync_state: "offline" },
      { joined: true, admin: true, sync_state: "connected", relay_state: "cut" },
      { joined: true, admin: true, sync_state: "removed" },
      { joined: true, admin: true, sync_state: "connected", equivocated: true },
    ]) {
      view.herd = status;
      const tree = view.machines(t);
      expect(control(tree, "st-herd-setup")).toBeUndefined();
      expect(control(tree, "st-m-add-ssh")).toBeUndefined();
      const headerBtn = view.machineHeaderAction(t);
      expect(headerBtn).toBeDefined();
      headerBtn!.click!(null, {});
    }
    expect(tabs).toEqual(Array(7).fill("ssh"));

    for (const status of [{ joined: false }, { joined: true, admin: true, sync_state: "connected" }]) {
      view.herd = status;
      expect(control(view.machines(t), "st-m-add-ssh")).toBeUndefined();
    }
  } finally { record = false; }
});

test("legacy SSH remove stays compatible and switching requires a confirmed herd member", async () => {
  const view = new Settings();
  const t = { muted: "#ccc", accent: "#abc", border: "#333", background: "#111" };
  const machine = { name: "lab", target: "user@lab", state: "connected", shadows_network: "lab-peer" };
  const member = { name: "lab-peer", key: "peer" };
  view.machineBusy = {};
  view.machineResults = {};
  view.handle = { focus() {} };
  view.loadMachines = async () => {};
  let task: Promise<void> | undefined;
  const cx = { notify() {}, spawn(run: (cx: any) => Promise<void>) { task = run(cx); } };
  const calls: string[][] = [];
  herdHc = async (args) => { calls.push(args); return { code: 0, stdout: "{}", stderr: "" }; };
  record = true;
  try {
    view.herd = { joined: false };
    expect(control(view.machineRow(t, machine), "st-switch-lab")).toBeUndefined();
    view.machineAction("lab", "rm", cx);
    await task;
    expect(calls).toEqual([["machine", "rm", "lab"]]);

    view.herd = { admin: true, joined: true, members: [member] };
    const shadowed = view.machineRow(t, machine);
    expect(control(shadowed, "st-m-rm-lab")).toBeUndefined();
    control(shadowed, "st-switch-lab")?.click?.(null, cx);
    await task;
    expect(calls.at(-1)).toEqual(["--json", "machine", "rm", "--ssh", "lab"]);
  } finally { record = false; herdHc = undefined; }
});

test("Escape dismisses the picker, confirm strip, and device page before closing Settings", () => {
  const view = new Settings();
  const cx = { notify() {} };
  view.handle = { focus() {} };
  view.stack = [{ key: "desktop", name: "Desktop" }];
  view.picking = "wsl";
  view.herdConfirm = "danger:machine:rm:desktop";
  overlayChanges.length = 0;

  view.dismiss(cx);
  expect(view.picking).toBeNull();
  expect(view.herdConfirm).toBeTruthy();
  expect(view.stack).toHaveLength(1);
  view.dismiss(cx);
  expect(view.herdConfirm).toBeNull();
  expect(view.stack).toHaveLength(1);
  view.dismiss(cx);
  expect(view.stack).toHaveLength(0);
  expect(overlayChanges).toEqual([]);
  view.dismiss(cx);
  expect(overlayChanges).toEqual([["close", "settings"]]);
});

test("leaving the herd requires a separate confirmation control", () => {
  const view = new Settings();
  const cx = { notify() {} };
  const actions: string[][] = [];
  const args = ["network", "leave"];
  view.herdAction = (args: string[]) => actions.push(args);
  const render = () => view.herdDanger({ blocked: "#f00" }, "Leave this herd", "Requires a new invite.", args);
  record = true;
  try {
    const first = render();
    expect(control(first, "st-herd-confirm-confirm")).toBeUndefined();
    const trigger = control(first, "st-herd-danger")!.click!;
    trigger(null, cx);
    trigger(null, cx);
    const armed = render();
    expect(control(armed, "st-herd-danger")).toBeUndefined();
    expect(actions).toEqual([]);
    const confirm = control(armed, "st-herd-confirm-confirm")!.click!;
    control(armed, "st-herd-confirm-cancel")!.click!(null, cx);
    confirm(null, cx);
    expect(actions).toEqual([]);
    trigger(null, cx);
    control(render(), "st-herd-confirm-confirm")!.click!(null, cx);
    expect(actions).toEqual([args]);
  } finally { record = false; }
});

test("broken settings.json shows a warning with the current section", async () => {
  const view = new Settings();
  const previous = globalThis.window;
  Object.assign(globalThis, { window: { viewport_size: () => ({ width: 1280, height: 820 }) } });
  view.stack = [];
  view.section = "alerts";
  view.handle = { focus() {} };
  const cx = { notify() {} };
  record = true;
  try {
    resetDisk("{broken");
    await view.load();
    expect([...renderedItems(view.render(cx))]).toContain("settings.json has errors. Check settings.error before making changes.");
    resetDisk('{"sounds":{"enabled":false}}');
    await view.load();
    expect([...renderedItems(view.render(cx))]).not.toContain("settings.json has errors. Check settings.error before making changes.");
  } finally {
    record = false;
    Object.assign(globalThis, { window: previous });
  }
});

test("Connect a machine opens as a page beside the sidebar, and knows the way back to Settings", () => {
  const view = new Settings();
  const previous = globalThis.window;
  Object.assign(globalThis, { window: { viewport_size: () => ({ width: 1280, height: 820 }) } });
  overlayChanges.length = 0;
  try {
    view.openMachineAdd("invite", { name: "lab" });
    expect(overlayChanges).toEqual([
      ["open", { mod: "machine-add", kind: "page", over: "work", props: { from: "settings", tab: "invite", herdSsh: { name: "lab" } } }],
    ]);
  } finally { Object.assign(globalThis, { window: previous }); }
});

const { bindingOf, KEY_GROUPS } = await import("../defaults/frame/settings/keys.js");
const words = (tree: Rendered) => Array.from(renderedItems(tree)).filter((x): x is string => typeof x === "string");
const stateColours = { muted: "#ccc", dim: "#aaa", blocked: "#f00", ask: "#a3b", idle: "#888", working: "#0af", border: "#333", background: "#111" };

test("Settings opens on Machines, listed first", () => {
  const view = new Settings();
  view.handle = { focus() {} };
  view.stack = [];
  view.cancelHerdEdit = () => false;
  view.enterHerd = () => {};
  view.reload = () => {};
  view.selectSection("nonsense", { notify() {} });
  expect(view.section).toBe("machines");
});

test("a machine's health is a glyph and the shared state word, never a colour alone", () => {
  const view = new Settings();
  const health = (state: string) => {
    const h = view.machineHealth(stateColours, state);
    return [h.word, h.icon.split("/").pop()];
  };
  expect(health("connected")).toEqual(["Connected", "plug.svg"]);
  expect(health("needs_login")).toEqual(["Key refused", "key-filled.svg"]);
  expect(health("connecting")).toEqual(["Reconnecting", "refresh-cw.svg"]);
  expect(health("unreachable")).toEqual(["Offline", "wifi-off.svg"]);
});

test("the frame carries the same reason.js and button.js as the mods", async () => {
  const read = (path: string) => Bun.file(new URL("../defaults/" + path, import.meta.url)).text();
  expect(await read("frame/settings/reason.js")).toBe(await read("mods/sheet-side/reason.js"));
  expect(await read("frame/settings/button.js")).toBe(await read("mods/machine-add/button.js"));
});

test("a machine row says who it is and what it runs, and opens its own page", () => {
  const view = new Settings();
  view.machineBusy = {};
  view.machineResults = {};
  view.stack = [];
  view.handle = { focus() {} };
  view.cancelHerdEdit = () => false;
  listedAgents = [{ address: "vps/t1" }, { address: "vps/t2" }, { address: "t3" }];
  record = true;
  try {
    const row = view.machineRow(stateColours, { name: "vps", target: "deploy@vps", state: "needs_login" });
    expect(words(row)).toContain("SSH, 2 agents");
    expect(words(row)).toContain("Key refused");
    control(row, "st-machine-vps")!.click!(null, { notify() {} });
    expect(view.stack).toEqual([{ machine: "vps", name: "vps" }]);
  } finally { record = false; listedAgents = []; }
});

test("removing a machine says that its programs can end, where they end with the last login", () => {
  const view = new Settings();
  Object.assign(view, { machineBusy: {}, machineResults: {}, stack: [{ machine: "vps", name: "vps" }], machineEdit: { machine: "vps", action: "rm" }, copied: new Copied() });
  const asked: unknown[] = [];
  view.confirmStrip = (_t: unknown, _id: string, message: string) => { asked.push(message); return view.notice(stateColours, message); };
  for (const keeps_running_after_logout of [undefined, true, false]) {
    view.machineList = [{ name: "vps", target: "deploy@vps", state: "connected", version: "0.1.22", keeps_running_after_logout }];
    view.machineDetail(stateColours, "vps", "0.1.22");
  }
  const stays = "Remove vps? Its terminals keep running there.";
  expect(asked).toEqual([stays, stays, "Remove vps? That server ends your programs when your last login closes, so what runs there can end."]);
});

test("a machine's page offers the fix for a refused key, and remove only where it is safe", () => {
  const view = new Settings();
  view.machineBusy = {};
  view.machineResults = {};
  view.stack = [{ machine: "vps", name: "vps" }];
  view.machineList = [{ name: "vps", target: "deploy@vps", state: "needs_login", version: "0.1.22" }];
  const copied: string[] = [];
  view.copied = new Copied();
  view.closeWindow = () => {};
  commands.length = 0;
  record = true;
  try {
    const page = view.machineDetail(stateColours, "vps", "0.1.22");
    control(page, "st-m-login-copy-vps")!.click!(null, { write_to_clipboard: (text: string) => copied.push(text), notify() {} });
    expect(copied).toEqual(["hc machine login vps"]);
    control(page, "st-m-login-vps")!.click!(null, {});
    // Not in the space on screen: that one may be on the machine that refuses.
    expect(commands).toEqual(["space.new"]);
    expect(control(page, "st-m-rm-vps")?.click).toBeDefined();
    expect(control(page, "st-m-update-vps")).toBeUndefined();

    view.herd = { joined: true, admin: true, members: [{ name: "vps-peer", key: "k" }] };
    view.machineList = [{ name: "vps", state: "connected", shadows_network: "vps-peer" }];
    const shadowed = view.machineDetail(stateColours, "vps", "0.1.22");
    expect(control(shadowed, "st-m-rm-vps")).toBeUndefined();
    expect(control(shadowed, "st-switch-vps")).toBeDefined();
  } finally { record = false; }
});

test("a machine that is away says when it was last seen", () => {
  const view = new Settings();
  const noon = new Date(2026, 0, 5, 9, 12).getTime();
  expect(view.seenAt({ since_ms: noon }, true, noon)).toBe("seen now");
  expect(view.seenAt({ since_ms: noon }, false, noon + 3600000)).toBe("seen 09:12");
  expect(view.seenAt({ since_ms: noon }, false, noon + 86400000)).toBe("seen 5.1. 09:12");
  expect(view.seenAt({}, false, noon)).toBeNull();
});

test("keys are listed by name, with the key that is bound", () => {
  const bound = [
    { section: "terminal", keys: "ctrl-x", action: "tab.next" },
    { section: "global", keys: "ctrl-pagedown", action: "tab.next" },
    { section: "global", keys: "ctrl-tab", action: "tab.next" },
  ];
  expect(bindingOf(bound, "tab.next", "ctrl-tab")).toBe("ctrl-tab");
  expect(bindingOf(bound, "tab.next")).toBe("ctrl-pagedown");
  expect(bindingOf(bound, "pane.zoom")).toBeNull();
  // Every row is bound by default, and none is named by its command id.
  const defaults = require("../defaults/keys.json").global;
  for (const [, rows] of KEY_GROUPS as [string, [string, string][]][]) {
    for (const [name, action] of rows) {
      expect(Object.values(defaults), action).toContain(action);
      expect(name).not.toMatch(/[.:_]/);
    }
  }
  const view = new Settings();
  view.person = {};
  boundKeys = [{ section: "global", keys: "ctrl-shift-o", action: "pane.split:right" }];
  record = true;
  try {
    const page = view.input(stateColours);
    expect(words(control(page, "st-key-pane.split:right")!)).toEqual(["Split right", "Ctrl ⇧ O"]);
    expect(words(control(page, "st-key-pane.zoom")!)).toEqual(["Zoom", "Not set"]);
  } finally { record = false; boundKeys = []; }
});

test("every Settings action is the one pill, with a drawing that exists", async () => {
  const root = new URL("../defaults/", import.meta.url);
  let actions = 0;
  for (const file of ["ui.js", "pages/alerts.js", "pages/herd.js", "pages/input.js", "pages/look.js", "pages/privacy.js", "pages/updates.js"]) {
    const source = await Bun.file(new URL("frame/settings/" + file, root)).text();
    const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
    const visit = (n: ts.Node) => {
      if (ts.isCallExpression(n) && /^this\.(button|primaryButton)$/.test(n.expression.getText()) && !n.arguments[2].getText().startsWith("label")) {
        const icon = n.arguments[n.expression.getText() === "this.button" ? 5 : 4];
        // ui.js hands a caller's icon through; every other call names its own.
        if (file !== "ui.js") {
          expect(icon, `${file}: ${n.getText().slice(0, 80)}`).toBeDefined();
          actions++;
        }
      }
      n.forEachChild(visit);
    };
    visit(tree);
  }
  expect(actions).toBeGreaterThan(15);
});

test("Welcome, Feedback and What's new draw their actions with the same pill", async () => {
  for (const screen of ["welcome", "feedback", "whatsnew"]) {
    const source = await Bun.file(new URL(`../defaults/frame/${screen}/main.js`, import.meta.url)).text();
    expect(source, screen).toMatch(/^import \{ (alpha, )?pill \} from "\.\/button\.js";$/m);
    // No look of its own: a filled box with its own corner radius.
    expect(source, screen).not.toMatch(/bg\(t\.solid\)\.text_color\(t\.solid_foreground\)/);
  }
});

test("an update of a machine has the minutes it may need, and its row says how long it has run", async () => {
  let done!: (r: unknown) => void;
  const asked: unknown[][] = [], stopped: string[] = [];
  const { herdPage } = loadMod("defaults/frame/settings/pages/herd.js", "{ herdPage }", {
    exec: (...args: unknown[]) => { asked.push(args); return new Promise((r) => { done = r; }); },
    hc: async () => ({ code: 0, stdout: "{}", stderr: "" }), shared: () => null,
  });
  const view = Object.assign({}, herdPage, { machineBusy: {}, machineResults: {}, handle: { focus() {} }, refreshMachines: async () => {} }) as any;
  let task: Promise<void> | undefined;
  view.machineAction("vps", "update", { notify() {}, spawn(run: any) { task = run({ notify() {} }); }, timer: { every: () => ({ cancel: () => stopped.push("clock") }) } });
  // The app's usual 30 s would stop a copy on a slow line half way.
  expect(asked).toEqual([["hc", ["machine", "update", "vps"], { timeout: 600000 }]]);
  expect(view.busyWord("vps")).toBe("Updating…");
  view.machineSince.vps -= 72_000;
  expect(view.busyWord("vps")).toBe("Updating 1:12");
  done({ code: 0, stdout: "{}", stderr: "" });
  await task;
  expect([view.machineBusy, stopped]).toEqual([{}, ["clock"]]);
});
