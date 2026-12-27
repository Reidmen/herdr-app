// The pages and dialogs held to the design guide, by name: what each part
// measures and which theme color it takes, then how it behaves. The guide's
// numbers are its computed styles (`.dk-seg`, `.q-find`, `.dk-in`, `.q-list .mi`,
// `.keys2`, `.ask2`, `.q-ban`, `.q-note`, `.q-panel`), at the desktop's scale of 1.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { loadMod } from "./mods.ts";

type Node = { tag: string; args: any[]; calls: [string, any[]][]; kids: any[] };
function el(tag: string, ...args: any[]): any {
  const node: Node = { tag, args, calls: [], kids: [] };
  const proxy: any = new Proxy(node, {
    get(target, key: string) {
      if (key in target) return (target as any)[key];
      return (...a: any[]) => {
        if (key === "when") { if (a[0]) a[1](proxy); }
        else if (key === "child") target.kids.push(a[0]);
        else if (key === "children") target.kids.push(...a[0].filter(Boolean));
        else target.calls.push([key, a]);
        return proxy;
      };
    },
  });
  return proxy;
}
const all = (n: any): any[] => (n?.kids ? [n, ...n.kids.flatMap(all)] : []);
const words = (n: any): string => (typeof n === "string" ? n : (n?.kids ?? []).map(words).filter(Boolean).join("|"));
const has = (n: any, name: string) => n.calls.some(([k]: [string]) => k === name);
const last = (n: any, name: string) => n.calls.findLast(([k]: [string]) => k === name)?.[1][0];
const byId = (n: any, id: string) => all(n).find((x) => last(x, "id") === id);
const press = (n: any, cx: any = { notify() {}, stop_propagation() {} }) => last(n, "on_click")(null, cx);
// The element a word is written in, and its icon.
const text = (n: any, word: string) => all(n).findLast((x) => x.kids.includes(word));
const icon = (n: any) => all(n).find((x) => x.tag === "svg");
const weight = (n: any) => n.calls.find(([k]: [string]) => /^font_(medium|semibold|bold)$/.test(k))?.[0].slice(5) ?? "regular";

// Every theme color under its own name.
const onyx = JSON.parse(readFileSync(join(import.meta.dir, "../defaults/themes/onyx.json"), "utf8"));
const names = ["background", ...Object.keys(onyx.colors)];
const t: Record<string, string> = Object.fromEntries(names.map((name) => [name, name]));
const gpui = {
  div: () => el("div"), h_flex: () => el("h_flex"), v_flex: () => el("v_flex"), svg: (p: string) => el("svg", p), image: (p: string) => el("image", p),
  View: class {}, Input: { new: () => el("input") }, InputState: { new: () => ({ on() {}, focus() {}, set_value() {}, set_selected_range() {}, value: () => "" }) },
  Button: { new: (id: string) => el("button").id(id) }, Scrollbar: { vertical: () => el("scrollbar") }, ScrollHandle: { new: () => ({ release() {} }) }, Popup: { new: () => el("popup") },
};
const claude = { agent: true, key: "claude", name: "Claude Code", icon: "icons/claude.svg", tint: true };
const app = {
  theme: () => t, settings: () => ({ zoom: 1, font_family: "Mono" }), window: () => ({ platform: "linux" }), keys: () => [], layout: () => null, layoutOptions: () => ({}),
  shared: (key: string) => ({ "machine.here": "studio" }[key] ?? null), setShared() {}, props: () => ({}), run() {}, closeOverlay() {}, openOverlay() {}, notify() {},
  agents: () => [], terminals: () => [] as any[], spaces: () => [], panes: () => [], machines: () => [], updates: () => ({ app: {}, core: {} }), checking: () => false,
  hc: async () => ({ code: 0, stdout: "{}" }), exec: async () => ({ code: 0, stdout: "" }), home: () => "", appHome: () => "", layouts: () => ["main"], themes: () => [], fonts: () => [], unavailableLayoutOptions: () => ({}), telemetry: () => null, playSound() {}, readTextFile: async () => null, writeTextFile: async () => null,
};
const load = (path: string, result: string, given: Record<string, unknown> = {}) => loadMod(`defaults/${path}`, result, { ...gpui, ...app, surfaces: () => ({}), ...given });
const cx = { focus_handle: () => ({ focus() {}, is_focused: () => false }), timer: { after() {}, every() {} }, spawn() {}, notify() {}, bind_keys() {}, stop_propagation() {} };
const made = (Class: any) => { const view = new Class(); view.init?.({}, cx); return view; };

const C = load("mods/picker/controls.js", "{ segmented, toggle, finder, field, nothing }");
const Settings = load("frame/settings/main.js", "Settings");
const settings = Object.assign(new Settings(), { person: {} });

// ---- values: component, what it draws, what the guide has

const seg = () => C.segmented(t, "s", [["a", "Changes", "mods/changes/changes.svg"], ["b", "Files", "folder"]], "a", () => {});
const row = (about?: string) => settings.line(t, "r", { icon: "x.svg", title: "vps", about, value: "now", onClick() {} });
const toast = (request?: string) => made(load("mods/toast/main.js", "Toast", { props: () => ({ state: "permission", name: "Flaky test", program: claude, request, place: "lumen-api / agents" }) })).render();
const question = () => made(load("mods/confirm/main.js", "Confirm", {
  terminals: () => [{ address: "t1", state: "live", program: { ...claude, name: "Codex" }, report: { state: "working" }, labels: {} }],
  props: () => ({ title: "Close this pane?", command: { name: "pane.close" }, ends: [{ terminal: "t1", name: "Codex (Add retry jitter)", state: "working" }] }),
})).render();
const notice = (state: string) => new (load("mods/machine-notice/main.js", "MachineNotice"))().card.call({ retrying: {}, tried: {}, hidden: {}, action: load("mods/machine-notice/main.js", "MachineNotice").prototype.action }, t, { names: ["laptop"], state, since: "09:12" });
const connect = () => made(load("mods/machine-add/main.js", "MachineAdd"));

const TABLE: [string, () => unknown, unknown][] = [
  ["segmented control", () => { const s = seg(); return [last(s, "h"), last(s, "p"), last(s, "gap"), last(s, "rounded"), last(s, "bg"), last(s, "border_color")]; }, [32, 3, 2, 16, "popover", "border"]],
  ["its chosen segment", () => { const [on] = seg().kids; return [last(on, "h"), last(on, "gap"), last(on, "rounded"), last(on, "bg"), last(on, "text_color"), last(on, "text_size"), weight(on), last(icon(on), "size")]; }, [24, 6, 12, "control", "foreground", 13, "medium", 16]],
  ["another segment", () => { const off = seg().kids[1]; return [last(off, "bg"), last(off, "text_color")]; }, ["#00000000", "muted"]],
  ["switch, on", () => { const s = C.toggle(t, "s", "Sounds", true, () => {}); return [last(s, "w"), last(s, "h"), last(s, "p"), last(s, "bg"), last(s.kids[0], "size"), last(s.kids[0], "bg"), has(s, "justify_end")]; }, [48, 28, 3, "solid", 22, "#ffffff", true]],
  ["switch, off", () => { const s = C.toggle(t, "s", "Sounds", false, () => {}); return [last(s, "bg"), has(s, "justify_end"), has(s, "justify_start")]; }, ["float_border", false, true]],
  ["find field", () => { const f = C.finder(t, {}); return [last(f, "h"), last(f, "px"), last(f, "gap"), last(f, "bg"), last(f, "border_color"), last(f.kids[1], "text_size")]; }, [38, 18, 10, "float", "float_border", 14]],
  ["field to write in", () => { const f = C.field(t, {}); return [last(f, "h"), last(f, "rounded"), last(f, "bg"), last(f, "text_size")]; }, [44, 9, "raised", 15]],
  ["empty place", () => { const n = C.nothing(t, "n", { icon: "server", title: "No machines yet", text: "Connect one." }); return [last(icon(n), "size"), last(text(n, "No machines yet"), "text_size"), weight(text(n, "No machines yet")), last(text(n, "Connect one."), "max_w")]; }, [32, 18, "bold", 240]],
  ["settings row", () => { const r = row(); return [last(r, "h"), last(r, "px"), last(r, "gap"), last(text(r, "vps"), "text_size"), weight(text(r, "vps")), last(text(r, "now"), "text_size"), last(icon(r), "size")]; }, [32, 20, 10, 13.5, "regular", 12.5, 16]],
  ["settings row with a second line", () => { const r = row("SSH, 3 agents"); return [last(r, "h"), last(text(r, "SSH, 3 agents"), "text_size"), last(text(r, "SSH, 3 agents"), "text_color")]; }, [41, 12.5, "dim"]],
  ["settings' list of pages", () => { const n = settings.navigation(t, false), r = byId(n, "st-s-look"); return [last(n, "w"), last(byId(n, "st-nav-line"), "bg"), last(r, "h"), last(r, "rounded"), last(r, "pl"), last(text(r, "Look"), "text_size")]; }, [290, "hairline", 34, 10, 13, 13.5]],
  ["a key's row and its cap", () => { const p = Object.assign(new (load("frame/settings/main.js", "Settings", { keys: () => [{ section: "global", keys: "f2", action: "tab.rename" }] }))(), { person: {} }).input(t); const r = byId(p, "st-key-tab.rename"), cap = text(r, "F2"); return [last(r, "h"), last(text(r, "Rename tab"), "text_size"), last(cap, "h"), last(cap, "text_size"), last(cap, "rounded"), last(cap, "bg"), last(text(p, "Panes"), "text_size")]; }, [34, 13.5, 19, 11, 5, "popover", 14]],
  ["breadcrumb of a page", () => { const c = load("mods/help/page.js", "crumbs")(t, [{ icon: "settings", label: "Settings" }, { label: "Machines" }]); return [last(c, "h"), last(c, "pl"), last(c, "gap"), last(c, "text_size"), last(c, "text_color"), weight(byId(c, "page-step-1")), last(byId(c, "page-step-1"), "text_color")]; }, [46, 18, 9, 14, "dim", "medium", "foreground"]],
  ["close question", () => { const q = question(), title = text(q, "Close this pane?"); return [last(q, "p"), last(title, "text_size"), weight(title), last(icon(q), "size"), last(byId(q, "body"), "text_size")]; }, [22, 18, "bold", 24, 14]],
  ["its two pills", () => { const q = question(), pills = ["keep", "end"].map((id) => byId(q, id)); return [last(all(q).find((n) => n.kids[0] === pills[0]), "gap"), ...pills.map((p) => [last(p, "h"), has(p, "flex_1"), last(p, "bg")])]; }, [6, [32, true, "control"], [32, true, "error_surface"]]],
  ["alert", () => { const a = toast(), name = text(a, "Flaky test"), word = text(a, "Permission"); return [last(a, "pl"), last(a, "pr"), last(a.kids[0], "gap"), last(name, "text_size"), weight(name), last(word, "text_size") ?? 14, last(byId(a, "toast-review"), "h"), last(byId(a, "toast-review"), "bg")]; }, [18, 10, 12, 16, "medium", 14, 32, "solid"]],
  ["machine notice", () => { const n = notice("offline"); return [last(n, "pl"), last(n, "pr"), last(n, "gap"), last(byId(n, "mn-title-laptop"), "text_size"), weight(byId(n, "mn-title-laptop")), last(text(n, "Since 09:12"), "text_size"), last(icon(n), "size")]; }, [18, 12, 12, 15, "semibold", 14, 24]],
  ["connect: the steps", () => { const s = connect().stepper(t), host = byId(s, "ma-step-host"); return [last(host, "w"), last(host, "gap"), last(host.kids[0], "size"), last(host.kids[0], "bg"), last(icon(host), "size"), last(text(host, "Host"), "text_size"), weight(text(host, "Host"))]; }, [76, 7, 44, "solid", 20, 13, "semibold"]],
  ["connect: a check that failed", () => { const view = connect(); Object.assign(view, { step: "checks", target: "vps", why: { vps: "Permission denied" }, state: { vps: "failed" } }); const node = byId(view.stepper(t), "ma-step-checks").kids[0]; return [last(node, "bg"), last(icon(node), "text_color")]; }, ["error", "background"]],
  ["connect: a step behind", () => { const view = connect(); view.step = "checks"; const host = byId(view.stepper(t), "ma-step-host"); return last(host.kids[0], "bg"); }, "raised"],
];

test.each(TABLE)("%s is drawn as the guide has it", (_name, draw, guide) => {
  expect(draw()).toEqual(guide);
});

test("picking a view with the mouse leaves the keyboard where it was", () => {
  // Over a terminal the press went on to what lies under it, which took the keyboard.
  for (const segment of all(seg()).filter((n) => n.tag === "button")) {
    let stopped = 0;
    segment.calls.find(([k]: [string]) => k === "on_mouse_down")?.[1][1]({}, { stop_propagation: () => stopped++ });
    expect(stopped).toBe(1);
  }
});

test("the pages and the close question open at the guide's places", () => {
  const meta = (mod: string) => JSON.parse(readFileSync(join(import.meta.dir, `../defaults/mods/${mod}/mod.json`), "utf8")).overlay;
  expect(meta("machine-add")).toEqual({ kind: "page", over: "work" });
  expect(meta("help")).toEqual({ kind: "page", over: "work" });
  expect(meta("picker")).toMatchObject({ at: "top", offset: 52, width: 540, radius: 24, dim: true });
  const layout = JSON.parse(readFileSync(join(import.meta.dir, "../defaults/layouts/main.json"), "utf8"));
  const panel = (n: any): any => (n.id === "panel" ? n : (n.children ?? []).map(panel).find(Boolean));
  expect(panel(layout).size).toEqual({ px: 306 });
  // What a page takes the place of is there in the shipped layout.
  const ids = (n: any): string[] => [n.id, ...(n.children ?? []).flatMap(ids)];
  expect(ids(layout)).toContain("work");
});

// ---- behaviour

test("the close question says who works on what, in one sentence for each state", () => {
  const { question } = load("mods/confirm/question.js", "{ question }");
  const end = { name: "Codex (Add retry jitter)" };
  expect(question(end, "working")).toBe('Codex is working on "Add retry jitter".\nClosing ends it.');
  expect(question({ name: "Claude Code (Flaky test)" }, "permission")).toBe('Claude Code is asking for permission in "Flaky test".\nClosing ends it.');
  expect(question({ name: "Codex" }, "question")).toBe("Codex has a question.\nClosing ends it.");
  expect(question({ name: "zsh" }, null)).toBe("zsh is running.\nClosing ends it.");
  expect(question({ ...end, helper: true }, "working")).toStartWith("Codex, a helper, is working");
  // Said once: the glyph leads the sentence, no state word and no Esc beside it.
  const said = words(question_());
  expect(said).not.toMatch(/Working|Esc/);
  function question_() {
    return made(load("mods/confirm/main.js", "Confirm", {
      terminals: () => [{ address: "t1", state: "live", program: claude, report: { state: "working" }, labels: {} }],
      props: () => ({ title: "Close this pane?", command: { name: "pane.close" }, ends: [{ terminal: "t1", ...end, state: "working" }] }),
    })).render();
  }
});

// The question stays open while its answer changes.
test("a close question follows what became of its programs: ended ones say so, and out of reach nothing can be ended", () => {
  const live = (address: string, state: string | null) => ({ address, state: "live", program: claude, report: state ? { state } : null, labels: {} });
  const world = { terminals: [live("vps/t1", "working"), live("vps/t2", "blocked"), live("vps/t3", null)], layout: "ready", ran: [] as unknown[] };
  const ends = [{ terminal: "vps/t1", name: "Codex (Add retry jitter)", state: "working" }, { terminal: "vps/t2", name: "Claude Code", state: "blocked" }, { terminal: "vps/t3", name: "zsh", state: null }];
  const ask = (ends: unknown[]) => {
    const view = made(load("mods/confirm/main.js", "Confirm", {
      terminals: () => world.terminals, machines: () => [{ name: "vps", layout: world.layout }], run: (...a: unknown[]) => world.ran.push(a),
      props: () => ({ title: "Close this tab?", command: { name: "tab.close" }, ends }),
    }));
    return { view, said: () => words(byId(view.render(), "body")), end: () => byId(view.render(), "end") };
  };
  const one = ask(ends.slice(0, 1)), three = ask(ends);
  expect(three.said()).toBe("Closing ends all of these.|Codex (Add retry jitter)|Working|Claude Code|Needs you|zsh");
  const eight = Array.from({ length: 8 }, (_, i) => ({ terminal: `vps/t${i}`, name: "Codex", state: "working" }));
  expect(ask(eight).said()).toStartWith("Closing ends all 8 of these.|");
  // Codex finished and left its shell; Claude Code's terminal is gone.
  world.terminals = [live("vps/t1", null), live("vps/t3", null)];
  expect(three.said()).toBe("Closing ends all of these.|Codex (Add retry jitter)|Ended|Claude Code|Ended|zsh");
  // Its mark stays the agent's, not that of the shell it left.
  world.terminals[0].program = { ...claude, icon: "icons/bash.svg" };
  expect(all(byId(three.view.render(), "end-vps/t1")).find((n) => n.tag === "svg").args[0]).toBe("icons/claude.svg");
  expect(one.said()).toContain("Codex has ended.\nClosing ends nothing more.");
  // The machine goes, and lists nothing: that is no end, and no promise to end it.
  Object.assign(world, { terminals: [], layout: "unavailable" });
  expect(one.said()).toContain("vps is offline.\nCodex can't be ended until it is back.");
  expect(three.said()).toStartWith("vps is offline.\nWhat runs there can't be ended until it is back.|Codex (Add retry jitter)|Offline");
  expect(has(three.end(), "on_click")).toBe(false);
  three.view.at = "end";
  three.view.key({ key: "enter" }, cx);
  expect(world.ran).toEqual([]);
  // Back, it can be answered again.
  Object.assign(world, { terminals: [live("vps/t1", "working")], layout: "ready" });
  three.view.key({ key: "enter" }, cx);
  expect(world.ran).toHaveLength(1);
});

test("Copied goes back to Copy", () => {
  const timers: [number, (cx: any) => void][] = [];
  const { Copied, COPIED_MS } = load("frame/settings/copied.js", "{ Copied, COPIED_MS }");
  const copied = new Copied({ after: (ms: number, then: any) => { timers.push([ms, then]); return { cancel() {} }; } });
  const label = () => words(copied.pill(t, "c", "hc machine login vps", "Copy command"));
  expect(label()).toBe("Copy command");
  const wrote: string[] = [];
  press(copied.pill(t, "c", "hc machine login vps"), { write_to_clipboard: (s: string) => wrote.push(s), notify() {}, stop_propagation() {} });
  expect(wrote).toEqual(["hc machine login vps"]);
  expect(label()).toBe("Copied");
  expect(timers[0][0]).toBe(COPIED_MS);
  timers[0][1]({ notify() {} });
  expect(label()).toBe("Copy command");
});

test("Retry is off while the machine is being dialled", () => {
  const retry = (state: string) => byId(notice(state), "mn-retry-laptop");
  expect(has(retry("offline"), "on_click")).toBe(true);
  expect(has(retry("reconnecting"), "on_click")).toBe(false);
  expect(words(retry("reconnecting"))).toBe("Retry");
});

test("what an agent asks has the card's width under its name, and wraps instead of ending after a few words", () => {
  const long = "Run rm -rf build/ dist/ .pytest_cache && uv run pytest -q tests/test_retry.py --maxfail=1 && git push origin main";
  const card = toast(long), asked = byId(card, "toast-request");
  expect(words(asked)).toBe(long);
  // Not in the row that Review stands in, and never cut to a line.
  expect(all(card.kids[0])).not.toContain(asked);
  expect(["truncate", "text_ellipsis", "whitespace_nowrap", "h", "max_h"].filter((name) => has(asked, name))).toEqual([]);
  expect(last(asked, "pl")).toBe(20 + 12);
  // One that never ends says that it goes on.
  expect(words(byId(toast("x".repeat(400)), "toast-request"))).toBe("x".repeat(149) + "\u2026");
});

test("the alert says what is asked only when the row does", () => {
  expect(words(toast("Edit tests/test_retry.py"))).toContain("Edit tests/test_retry.py");
  expect(words(toast())).toBe("Flaky test|Permission|Review");
});

// A notice as notify() posts it, and what its buttons did.
function notified(props: Record<string, unknown>) {
  const did: unknown[] = [];
  const drawn = made(load("mods/toast/main.js", "Toast", { props: () => ({ overlay: "n1", fitHeight: true, ...props }), run: (...a: unknown[]) => did.push(a), closeOverlay: (id: string) => did.push(id) })).render();
  return { drawn, did };
}

test("an error notice leads with the error glyph and can be put away, others by their level", () => {
  const { drawn, did } = notified({ level: "error", title: "Commit failed", body: "lint" });
  expect([icon(drawn).args[0], last(icon(drawn), "text_color")]).toEqual(["mods/workspace-chrome/alert-circle-filled.svg", "error"]);
  expect(words(drawn)).toBe("Commit failed|lint");
  const hide = byId(drawn, "toast-hide");
  // A real button: Tab stops there and shows its ring.
  expect([hide.tag, has(hide, "focus_ring"), last(hide, "accessibility_label")]).toEqual(["button", true, "Hide this notice"]);
  press(hide);
  expect(did).toEqual(["n1"]);
  const made_ = notified({ level: "success", title: "Committed in repo-a" }).drawn;
  // What only tells something keeps its dot, and leaves by itself.
  expect([icon(made_), byId(made_, "toast-hide")]).toEqual([undefined, undefined]);
});

test("a command a machine refused says what it did not do, why in the row's words, and offers Log in", () => {
  const login = [["space.new", { machine: "", name: "Log in to laptop", argv: ["hc", "machine", "login", "laptop"] }], "n1"];
  for (const props of [{ body: "laptop refused the key.", login: "laptop" }, { body: "laptop needs login; run hc machine login laptop" }]) {
    const { drawn, did } = notified({ level: "error", title: "Could not close the pane", ...props });
    expect(words(drawn)).toBe("Could not close the pane|laptop refused the key.|Log in");
    expect([byId(drawn, "toast-login").tag, has(byId(drawn, "toast-login"), "focus_ring")]).toEqual(["button", true]);
    press(byId(drawn, "toast-login"));
    expect(did).toEqual(login);
  }
});

test("the line beside the list of pages goes on past a page that ends above an alert, and takes its px as a border would", () => {
  for (const narrow of [false, true]) {
    const nav = settings.navigation(t, narrow), line = byId(nav, "st-nav-line");
    expect(["absolute", "relative"].map((name, i) => has([line, nav][i], name))).toEqual([true, true]);
    expect([last(line, "top"), last(line, "right"), last(line, "w")]).toEqual([0, 0, 1]);
    // Further than any stack of alerts is high; the page cuts it at the window's edge.
    expect(last(line, "bottom")).toBeLessThanOrEqual(-1000);
    expect([has(nav, "border_r"), last(nav, "pr")]).toEqual([false, narrow ? 9 : 10]);
  }
});

test("Review is a button Tab stops at", () => {
  const review = byId(toast(), "toast-review");
  expect([review.tag, has(review, "focus_ring")]).toEqual(["button", true]);
});

test("no key is listed by its command's id, and one action has one row with all its keys", () => {
  const { listed } = load("mods/help/main.js", "{ listed }");
  const shipped = JSON.parse(readFileSync(join(import.meta.dir, "../defaults/keys.json"), "utf8"));
  const bound = Object.entries(shipped).flatMap(([section, keys]) => Object.entries(keys as object).map(([k, action]) => ({ section, keys: k, action })));
  const rows = listed(bound, false).flatMap(([, rows]: any) => rows);
  const titles = rows.map((r: any) => r.title);
  for (const title of titles) expect(title).not.toMatch(/[_:]|^\w+ (select|go|new|next|prev|close|split|rename)\b/);
  expect(titles).toEqual(expect.arrayContaining(["Split right", "Space 1", "Tab 9", "All commands", "Show or hide sidebar", "Focus pane left"]));
  expect(new Set(rows.map((r: any) => r.id)).size).toBe(rows.length);
  expect(rows.find((r: any) => r.title === "Focus pane left").caps).toEqual(["Alt H", "Alt Left"]);
  for (const r of rows) expect(r.icon).toEndWith(".svg");
  expect(listed(bound, false, "alt h").flatMap(([, rows]: any) => rows).map((r: any) => r.title)).toEqual(["Focus pane left"]);
});

test("Keys stands alone beside the sidebar, and leads to Settings and to all keys", () => {
  const ran: unknown[][] = [];
  const Page = load("frame/settings/main.js", "Settings", { props: () => ({ section: "keyboard", alone: true, overlay: "help" }), run: (...a: unknown[]) => ran.push(a), nextCommand: () => new Promise(() => {}) });
  globalThis.window = { viewport_size: () => ({ width: 1100, height: 660 }) } as any;
  const view = made(Page);
  const tree = view.render(cx);
  expect(byId(tree, "st-nav")).toBeUndefined();
  expect(words(byId(tree, "page-crumbs"))).toBe("Settings|/|Keys");
  press(byId(tree, "page-step-0"));
  press(byId(tree, "st-all-keys"));
  expect(ran).toEqual([["app.settings"], ["mod.open", { name: "help" }]]);
});

test("Settings lists its pages, walks them with the arrows, and Esc or its head leaves", () => {
  const closed: string[] = [];
  const Page = load("frame/settings/main.js", "Settings", { props: () => ({ overlay: "settings" }), closeOverlay: (id: string) => closed.push(id), nextCommand: () => new Promise(() => {}) });
  globalThis.window = { viewport_size: () => ({ width: 800, height: 660 }) } as any;
  const view = made(Page);
  view.handle = { focus() {}, is_focused: () => true };
  view.enterHerd = () => {};
  const key = (key: string) => last(view.render(cx), "on_key_down")({ key }, cx);
  key("down");
  expect(view.section).toBe("look");
  key("up");
  key("up");
  expect(view.section).toBe("privacy");
  view.section = "machines";
  key("escape");
  press(byId(view.render(cx), "st-leave"));
  expect(closed).toEqual(["settings", "settings"]);
});

test("every page of Settings starts at one place on the left, called what its list calls it, and so does one alone", () => {
  globalThis.window = { viewport_size: () => ({ width: 1280, height: 800 }) } as any;
  const page = (props: Record<string, unknown>) => {
    const view = made(load("frame/settings/main.js", "Settings", { props: () => ({ overlay: "s", ...props }), nextCommand: () => new Promise(() => {}) }));
    view.enterHerd = () => {};
    return view;
  };
  const column = (tree: any) => { const c = byId(tree, "st-body").kids[0]; return [last(c, "max_w"), last(c, "px"), last(c, "pt"), has(c, "mx_auto")]; };
  const view = page({});
  for (const section of ["machines", "look", "keyboard", "alerts", "updates", "privacy"]) {
    view.selectSection(section, cx);
    const tree = view.render(cx);
    expect(column(tree), section).toEqual([720, 8, 20, false]);
    expect(words(byId(tree, "page-crumbs")), section).toBe(`Settings|/|${words(byId(tree, `st-s-${section}`))}`);
  }
  expect(column(page({ section: "keyboard", alone: true }).render(cx))).toEqual([720, 8, 20, false]);
  // Beside its list in a small window the groups stand under each other, so that no name is cut.
  const keysOf = (width: number) => { Object.assign(view, { width }); return view.input(t).kids.length; };
  expect([keysOf(1280), keysOf(640)]).toEqual([3, 5]);
  // A tab's keys are with the tabs.
  const { KEY_GROUPS } = load("frame/settings/keys.js", "{ KEY_GROUPS }");
  for (const [group, rows] of KEY_GROUPS) for (const [, action] of rows) {
    const kind = action.split(".")[0];
    if (["pane", "tab", "agent"].includes(kind)) expect(group, action).toBe({ pane: "Panes", tab: "Tabs", agent: "Agents" }[kind as "pane"]);
  }
});

// ---- the windows over the app speak as its dialogs do

const windows = {
  welcome: (given = {}) => made(load("frame/welcome/main.js", "Welcome", { props: () => ({ overlay: "w" }), focus: true, ...given })),
  whatsnew: (given = {}) => made(load("frame/whatsnew/main.js", "WhatsNew", { presentUpdateNotes() {}, updates: () => ({}), props: () => ({ overlay: "w", notes: [
    { version: "1.2.0", date: "2026-12-08", items: [{ headline: "Tabs", detail: "They fold.", fixed: false, media: [{ path: "a.png", width: 4, height: 2 }] }, { headline: "", detail: "Scrolling", fixed: true, media: [] }] }] }), ...given })),
  feedback: (given = {}) => made(load("frame/feedback/main.js", "Feedback", { props: () => ({ overlay: "w" }), feedbackClearImages() {}, feedbackPreview: () => ({ available: true, body: {} }),
    TextareaState: { new: () => ({ on() {}, focus() {}, value: () => "" }) }, InputState: { new: () => ({ on() {}, focus() {}, value: () => "" }) }, Textarea: { new: () => el("textarea") }, ...given })),
};

test.each(Object.entries(windows))("%s has a dialog's title, a round way out and pills, and nothing with a look of its own", (_name, open) => {
  const closed: string[] = [];
  const pages = _name === "welcome" ? [1, 2, 3, 4] : [1];
  for (const page of pages) {
    const view = open({ closeOverlay: (id: string) => closed.push(id) });
    view.page = page;
    const tree = view.render(cx), bar = tree.kids[0];
    const title = all(bar).find((n) => last(n, "text_size") === 18);
    expect([weight(title), last(bar, "h"), has(bar, "cursor_grab")]).toEqual(["bold", 60, true]);
    // The hand on it says that it moves; no words do.
    expect(words(tree)).not.toMatch(/drag to move/i);
    expect(all(tree).filter((n) => has(n, "cursor_grab"))).toEqual([bar]);
    const out = all(bar).find((n) => n.tag === "button");
    expect([last(out, "size"), last(out, "rounded"), has(out, "focus_ring")]).toEqual([32, 16, true]);
    press(out);
    // Whatever is pressed is a button with the app's round ends, and no box is drawn round a text.
    const pressed = all(tree).filter((n) => has(n, "on_click"));
    expect(pressed.filter((n) => n.tag !== "button" || last(n, "rounded") < 12).map((n) => last(n, "id"))).toEqual([]);
    const boxed = all(tree).filter((n) => has(n, "border_1") && n.tag !== "button" && last(n, "h") !== 32 && last(n, "h") !== 19);
    expect(boxed.map(words)).toEqual([]);
  }
  expect(closed).toEqual(pages.map(() => "w"));
});

test("on a control of the welcome a key is that control's; on the window it turns the page", () => {
  const view = windows.welcome();
  let here = false;
  view.handle = { focus() {}, is_focused: () => here };
  const key = (key: string) => last(view.render(cx), "on_key_down")({ key, modifiers: {} }, cx);
  key("enter");
  expect(view.page).toBe(1);
  here = true;
  key("enter");
  expect(view.page).toBe(2);
  key("left");
  expect(view.page).toBe(1);
});

test("the welcome says how a machine stands in the words of the Machines page", () => {
  const view = windows.welcome();
  Object.assign(view, { page: 2, machines: [{ name: "vps", state: "connected" }, { name: "box", state: "needs_login" }, { name: "lab", state: "unreachable" }] });
  expect(words(view.render(cx))).toContain("studio|This computer|Connected|vps|Connected|box|Key refused|hc machine login box|Copy|lab|Offline");
});

test("everything a Settings page can be clicked on is reached with Tab, and shows its ring there", () => {
  // The ring is what brings it into view in a page longer than the window (herdr-shell, reveal.rs).
  globalThis.window = { viewport_size: () => ({ width: 800, height: 660 }) } as any;
  const option = { kind: "choice", label: "Style", default: "a", choices: [{ value: "a", label: "A" }, { value: "b", label: "B" }] };
  const Page = load("frame/settings/main.js", "Settings", {
    props: () => ({ overlay: "settings" }), nextCommand: () => new Promise(() => {}), layouts: () => ["main", "terminals"], fonts: () => ["Geist"],
    layout: () => ({ title: "Herdr", options: { style: option } }), themes: () => [{ name: "onyx", light: false, colors: t }], settings: () => ({ zoom: 1, dark: true }),
  });
  const view = made(Page);
  view.machineList = [{ name: "vps", state: "connected", target: "vps" }];
  view.enterHerd = () => {};
  for (const section of ["machines", "look", "keyboard", "alerts", "updates", "privacy"]) {
    view.selectSection(section, cx);
    const tree = view.render(cx);
    const clicked = all(tree).filter((n) => has(n, "on_click") && !last(n, "disabled"));
    expect(clicked.length, section).toBeGreaterThan(8);
    const missed = clicked.filter((n) => !has(n, "focus_ring") || !(n.tag === "button" || has(n, "tab_index")));
    expect(missed.map((n) => last(n, "id")), section).toEqual([]);
  }
});

test("the close question names jobs behind a prompt, never cuts what a helper is, and End Task's says what it does", () => {
  const terminals = [{ address: "t1", state: "live", program: { name: "zsh", shell: true }, labels: {} }, { address: "t2", state: "live", program: claude, report: { state: "working" }, labels: {} }];
  const job = (name: string) => ({ terminal: "t1", name, state: null, helper: false, runs: true, job: true });
  const ask = (command: string, ends: unknown[]) => made(load("mods/confirm/main.js", "Confirm", {
    terminals: () => terminals, props: () => ({ title: "Close?", detail: "lumen-api \u2014 1 tab, 3 programs", command: { name: command }, ends }),
  }));
  // Two jobs of one shell are two rows, each of its own, and neither has ended.
  const both = ask("tab.close", [job("sleep 1000"), job("vi notes.md")]);
  const rows = ["end-t1-0", "end-t1-1"].map((id) => byId(both.render(), id));
  expect(rows.map((row) => words(row))).toEqual(["sleep 1000", "vi notes.md"]);
  expect(words(byId(ask("pane.close", [job("sleep 1000")]).render(), "body"))).toContain("sleep 1000 is running.\nClosing ends it.");
  const helper = { terminal: "t2", name: "Claude Code (a very long name of what it is on)", state: "working", helper: true, runs: true };
  const row = byId(ask("space.close", [helper, job("make")]).render(), "end-t2");
  const [name, what] = [text(row, helper.name), text(row, ", a helper")];
  expect([has(name, "truncate"), has(what, "truncate"), has(what, "flex_none")]).toEqual([true, false, true]);
  // A shell of another machine: nobody can say that nothing is behind it.
  expect(words(byId(ask("pane.close", [{ ...job("zsh"), job: undefined, unread: true }]).render(), "body"))).toContain("zsh may still run something behind its prompt.");
  // One there that asked its screen for what an editor does.
  const far = { ...job("git commit -a"), job: undefined, unread: true, held: true };
  expect(words(byId(ask("pane.close", [far]).render(), "body"))).toContain("git commit -a may have an editor or a pager open.\nClosing ends it.");
  expect(words(byId(ask("tab.close", [far, job("make")]).render(), "end-t1"))).toBe("git commit -a|Maybe an editor or pager");
  // A job that its shell doesn't end is not said to end.
  const stays = { ...job("sleep 900"), stays: true };
  expect(words(byId(ask("tab.close", [stays]).render(), "body"))).toContain("sleep 900 is running.\nClosing may not end it.");
  const list = ask("tab.close", [stays, job("make")]).render();
  expect([words(byId(list, "end-t1-0")), words(byId(list, "end-t1-1"))]).toEqual(["sleep 900|May go on", "make"]);
  expect(words(byId(list, "body"))).toContain("Closing ends these, but for what may go on.");
  const end = ask("terminal.kill", [helper]);
  expect([words(byId(end.render(), "end")), words(byId(end.render(), "body"))]).toEqual(["End it", expect.stringContaining("This ends it.")]);
  expect(end.at).toBe("keep");
});
