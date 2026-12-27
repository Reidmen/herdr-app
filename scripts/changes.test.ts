import { test, expect } from "bun:test";
import { readFile } from "node:fs/promises";
import { loadMod } from "./mods.ts";

const source = await readFile(new URL("../defaults/mods/changes/main.js", import.meta.url), "utf8");
const rowsSource = source.slice(source.indexOf("const untab ="), source.indexOf("\nexport default class"));
const diffRows = new Function(`${rowsSource}; return diffRows;`)();

test("Changes keeps tab indentation, to the next 4-column stop", () => {
  const rows = diffRows(["@@ -1,2 +1,2 @@", "-\tif x {", "+\t\tif x {", " a\tb", "+    spaces"]);
  expect(rows.map((r: { text: string }) => r.text)).toEqual(["@@ -1,2 +1,2 @@", "    if x {", "        if x {", "a   b", "    spaces"]);
});

// A timer turn runs every promise continuation that is ready.
const settled = () => new Promise(resolve => setTimeout(resolve));
const held = () => { let release!: () => void; const wait = new Promise<void>(resolve => { release = resolve; }); return { wait, release }; };
const never = new Promise<void>(() => {});
type Answer<T> = T & { wait?: Promise<void>; fail?: boolean };

// The panel on a machine with git repos /repo-a and /repo-b; any other folder is not a repo.
// Each git status in a repo, and each read of a file, takes the next answer queued for it, after its
// wait; without one, a repo has one untracked file (a.txt, b.txt) and a file reads "text".
async function panel(statuses: Record<string, Answer<{ files: string[] }>[]> = {}, reads: Record<string, Answer<{ text: string }>[]> = {}, both = false, startDelay = 50, given: Record<string, unknown> = {}, wrap = (_exec: unknown) => {}) {
  const at = { cwd: "/repo-a", active: true };
  const directoryEntries = new Set(["a.txt"]);
  const asked: string[] = [], vm = {};
  let now = 1;
  const sleepers: { at: number, wake: () => void }[] = [];
  const watches = new Set<(paths: string[]) => void>();
  const git = async (command: string, args: string[], { cwd }: { cwd: string }) => {
    if (command === "sh") return { code: 0, stdout: [...directoryEntries].map(entry => `f\0${entry}\0`).join(""), stderr: "" };
    const repo = /^\/repo-[ab]/.exec(cwd)?.[0];
    if (!repo) return { code: 128, stdout: "", stderr: "not a git repository" };
    if (args.includes("--show-toplevel")) return { code: 0, stdout: `${repo}\n`, stderr: "" };
    if (args.includes("status")) {
      asked.push(repo);
      const answer = statuses[repo]?.shift() ?? { files: [`${repo.slice(-1)}.txt`] };
      await answer.wait;
      if (answer.fail) return { code: 128, stdout: "", stderr: "fatal: bad object HEAD" };
      return { code: 0, stdout: answer.files.map(f => `?? ${f}\0`).join(""), stderr: "" };
    }
    if (args.includes("HEAD")) return { code: 128, stdout: "", stderr: "no HEAD" };
    return { code: 0, stdout: "", stderr: "" };
  };
  const app: Record<string, unknown> = {
    View: class {},
    InputState: { new: () => ({ on() {}, value: () => "", set_value() {} }) },
    spaces: () => [{ active: true, folder: at.cwd, machine: null }],
    panes: () => [],
    focused: () => null,
    machines: () => [],
    shared: () => null,
    exec: git,
    readTextFile: async (path: string) => {
      const answer = reads[path]?.shift() ?? { text: "text\n" };
      await answer.wait;
      return answer.text;
    },
    watchFolder: () => {
      let deliver!: (paths: string[]) => void;
      const promise = new Promise<string[]>(resolve => { deliver = resolve; watches.add(resolve); });
      return Object.assign(promise, { cancel() { watches.delete(deliver); deliver([]); } });
    },
    window: () => ({ active: at.active }),
    globalThis: vm,
    Date: { now: () => now }, localStorage: { getItem: () => null, setItem() {} },
    VirtualListScrollHandle: { new: () => ({ scroll_to_item() {} }) }, EditorState: {}, ...given,
  };
  wrap(git);
  const define = (mod: string, name: string) => loadMod(`defaults/mods/${mod}/main.js`, name, app);
  const Changes = define("changes", "Changes"), view = new Changes();
  const ticks: ((cx: unknown) => void)[] = [];
  const cx = {
    focus_handle: () => ({ focus() {}, is_focused: () => true }),
    timer: { every(_interval: number, tick: (cx: unknown) => void) { ticks.push(tick); }, after(_ms: number, _then: unknown) {} } as any,
    sleep(ms: number) { return new Promise<void>(wake => sleepers.push({ at: now + ms, wake })); },
    notify() {},
    spawn(task: (cx: unknown) => Promise<unknown>) {
      let done = false;
      task(cx).finally(() => { done = true; });
      return { is_done: () => done };
    },
  };
  const wait = async (ms: number) => {
    const until = now + ms;
    for (;;) {
      sleepers.sort((a, b) => a.at - b.at);
      const next = sleepers[0];
      if (!next || next.at > until) break;
      now = next.at;
      sleepers.shift()?.wake();
      await settled();
    }
    now = until;
    await settled();
  };
  view.init({}, cx);
  const files = both ? new (define("files", "Files"))() : null;
  files?.init({}, cx);
  await settled();
  await wait(startDelay);
  const show = async (cwd: string) => { at.cwd = cwd; view.refresh(cx); await settled(); await wait(50); };
  const edit = async (name = "a.txt") => {
    now++;
    directoryEntries.add(name);
    const listeners = [...watches];
    watches.clear();
    for (const deliver of listeners) deliver([`${at.cwd}/${name}`]);
    await settled();
  };
  return {
    view, files, cx, show, asked, edit, at,
    wait,
    poll: async () => { for (const tick of ticks) tick(cx); await settled(); await wait(50); },
    paths: () => view.files.map((f: { path: string }) => f.path),
    preview: () => view.rows.filter((r: { kind: string }) => r.kind !== "file").map((r: { text: string }) => r.text),
  };
}

test.each([
  ["Bengali spacing marks", "বাংলা ".repeat(8) + "END", 51],
  ["tab-indented CJK glyphs", "\t" + "界".repeat(20) + "END", 47],
])("Changes leaves horizontal room for %s", async (_name, text, columns) => {
  const h = await panel({}, { "/repo-a/a.txt": [{ text }] });
  expect(h.view.longest).toBeGreaterThanOrEqual(columns);
});

test("Changes follows a space switch while the last repo's preview never finishes", async () => {
  const h = await panel({}, { "/repo-a/a.txt": [{ text: "", wait: never }] });
  expect(h.paths()).toEqual(["a.txt"]);
  await h.show("/repo-b");
  expect(h.paths()).toEqual(["b.txt"]);
  await h.show("/plain");
  expect(h.paths()).toEqual([]);
  expect(h.view.error).toBe("Not a git repository");
});

test("Changes runs one load at a time in a repo, even when the one it left finishes late", async () => {
  const preview = held(), status = held();
  const h = await panel({ "/repo-b": [{ files: ["b.txt"], wait: status.wait }] }, { "/repo-a/a.txt": [{ text: "text\n", wait: preview.wait }] });
  await h.show("/repo-b");
  preview.release();
  await settled();
  h.view.refresh(h.cx);
  await settled();
  expect(h.asked).toEqual(["/repo-a", "/repo-b"]);
  status.release();
  await settled();
  await h.wait(50);
  expect(h.paths()).toEqual(["b.txt"]);
  expect(h.view.loading).toBe(false);
});

test("Changes keeps the newer list when a load from an earlier visit to the repo finishes last", async () => {
  const first = held();
  const h = await panel({ "/repo-a": [{ files: ["old.txt"], wait: first.wait }, { files: ["new.txt"] }] });
  await h.show("/repo-b");
  await h.show("/repo-a");
  expect(h.paths()).toEqual(["new.txt"]);
  first.release();
  await settled();
  await h.wait(50);
  expect(h.paths()).toEqual(["new.txt"]);
  expect(h.view.loading).toBe(false);
});

test("Changes keeps the newer preview when one from an earlier visit to the repo finishes last", async () => {
  const first = held();
  const h = await panel({}, { "/repo-a/a.txt": [{ text: "old\n", wait: first.wait }, { text: "new\n" }] });
  await h.show("/repo-b");
  await h.show("/repo-a");
  expect(h.preview()).toEqual(["@@ -0,0 +1,1 @@", "new"]);
  first.release();
  await settled();
  expect(h.preview()).toEqual(["@@ -0,0 +1,1 @@", "new"]);
});

test("Files and Changes use one status and both catch edits during it", async () => {
  const first = held();
  const h = await panel({ "/repo-a": [{ files: [], wait: first.wait }, { files: ["a.txt"] }] }, {}, true);
  expect(h.asked).toEqual(["/repo-a"]);
  await h.edit();
  await h.edit();
  expect(h.asked).toEqual(["/repo-a"]);
  first.release();
  await settled();
  await h.wait(50);
  await h.poll();
  expect(h.asked).toEqual(["/repo-a", "/repo-a"]);
  expect(h.paths()).toEqual(["a.txt"]);
  expect(h.files.marks).toEqual({ "/repo-a/a.txt": "A" });
});

test("Files lists a file created between its directory listing and the Git scan", async () => {
  const h = await panel({ "/repo-a": [{ files: ["created.txt"] }] }, {}, true, 0);
  await h.edit("created.txt");
  await h.wait(50);
  await h.poll();
  expect(h.files.entries.get("").map((entry: { name: string }) => entry.name)).toContain("created.txt");
  expect(h.files.marks).toEqual({ "/repo-a/created.txt": "A" });
  expect(h.asked).toEqual(["/repo-a"]);
});

test("Changes backs off a slow poll until five scan lengths after it finished", async () => {
  const first = held();
  const h = await panel({ "/repo-a": [{ files: [], wait: first.wait }] });
  await h.wait(5000);
  first.release();
  await settled();
  await h.wait(24900);
  await h.poll();
  expect(h.asked).toEqual(["/repo-a"]);
  await h.wait(200);
  await h.poll();
  expect(h.asked).toEqual(["/repo-a", "/repo-a"]);
});

test("Changes doesn't rescan in a loop when git status keeps failing after an edit", async () => {
  const failing = Array.from({ length: 50 }, () => ({ files: [], fail: true }));
  const h = await panel({ "/repo-a": failing });
  expect(h.view.error).toContain("bad object HEAD");
  const before = h.asked.length;
  await h.edit();
  for (let frame = 0; frame < 60; frame++) {
    h.view.refreshIfDue(h.cx);
    await h.wait(16);
  }
  expect(h.asked.length - before).toBeLessThanOrEqual(1);
});

test("Files and Changes space out watch scans, pause while unfocused and catch up once", async () => {
  const first = held();
  const h = await panel({ "/repo-a": [{ files: [], wait: first.wait }] }, {}, true);
  await h.wait(5000);
  first.release();
  await h.wait(50);
  await h.edit();
  await h.edit();
  await h.wait(5000);
  await h.poll();
  expect(h.asked).toEqual(["/repo-a"]);

  h.at.active = false;
  await h.edit();
  await h.wait(30000);
  await h.poll();
  expect(h.asked).toEqual(["/repo-a"]);

  h.at.active = true;
  await h.poll();
  expect(h.asked).toEqual(["/repo-a", "/repo-a"]);
  expect(h.paths()).toEqual(["a.txt"]);
  expect(h.files.marks).toEqual({ "/repo-a/a.txt": "A" });
  await h.poll();
  expect(h.asked).toEqual(["/repo-a", "/repo-a"]);
});

// ---- what it draws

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
const said = (n: any, name: string) => n.calls.findLast(([k]: [string]) => k === name)?.[1];
const drawing = {
  div: () => el("div"), h_flex: () => el("h_flex"), v_flex: () => el("v_flex"), svg: (p: string) => el("svg", p), Input: { new: () => el("input") },
  Button: { new: (id: string) => el("button").id(id) }, Scrollbar: { vertical: () => el("scrollbar") }, settings: () => ({ font_size: 14 }), props: () => ({ bare: true }),
  theme: () => ({ done: "green", error: "red", added: "green-ground", removed: "red-ground", dim: "dim", foreground: "ink", control: "neutral", ring: "ring" }),
  shared: () => ["changes"], layoutOptions: () => ({}), setShared() {}, run() {},
  v_virtual_list: (_id: string, count: number, sizes: number[], _key: unknown, draw: any) => el("list", sizes).children(draw({ start: 0, end: count })),
};
const LINE = 20;

test("Changes shows each file as a block of its own, its lines under its head, and folds one", async () => {
  const h = await panel({ "/repo-a": [{ files: ["a.txt", "b.txt"] }] }, { "/repo-a/a.txt": [{ text: "one\ntwo\n" }], "/repo-a/b.txt": [{ text: "three\n" }] }, false, 50, drawing);
  const list = () => all(h.view.render(h.cx)).find((n) => n.tag === "list");
  // Heads of 44 and lines of 20, all open.
  expect(list().args[0]).toEqual([44, LINE, LINE, LINE, 44, LINE, LINE]);
  expect(list().kids.map(words)).toEqual(["a.txt+2", "@@ -0,0 +1,2 @@", "1+one", "2+two", "b.txt+1", "@@ -0,0 +1,1 @@", "1+three"]);
  // An added line: its ground, a bar of 3 in its color, its sign.
  const added = list().kids[2];
  expect(said(added, "bg")).toEqual(["green-ground"]);
  expect([said(added.kids[0], "w"), said(added.kids[0], "bg")]).toEqual([[3], ["green"]]);
  said(list(), "on_item_click")[0]("file:a.txt", h.cx);
  expect(list().kids.map(words)).toEqual(["a.txt+2", "b.txt+1", "@@ -0,0 +1,1 @@", "1+three"]);
  // By keyboard: down to the next file, Enter folds it. The message box keeps its own keys.
  const press = (key: string) => said(h.view.render(h.cx), "on_key_down")[0]({ key }, { ...h.cx, stop_propagation() {} });
  press("down");
  press("enter");
  expect(list().kids.map(words)).toEqual(["a.txt+2", "b.txt+1"]);
  h.view.typing = true;
  press("enter");
  expect(list().kids.map(words)).toEqual(["a.txt+2", "b.txt+1"]);
});

test("Changes never says +0 or -0, and is headed Changes, working tree", async () => {
  const h = await panel({ "/repo-a": [{ files: ["a.txt"] }] }, { "/repo-a/a.txt": [{ text: "" }] }, false, 50, drawing);
  const tree = h.view.render(h.cx);
  expect(words(all(tree).find((n) => n.tag === "list").kids[0])).toBe("a.txt");
  expect(words(tree)).toStartWith("Changesworking tree");
});

test("Commit is a neutral pill over the whole row, and asks for its message first", async () => {
  const h = await panel({}, {}, false, 50, drawing);
  let focused = 0;
  h.view.input.focus = () => { focused++; };
  const pill = all(h.view.render(h.cx)).find((n) => said(n, "id")?.[0] === "commit");
  expect([words(pill), said(pill, "bg"), said(pill, "w_full")]).toEqual(["Commit", ["neutral"], []]);
  said(pill, "on_click")[0]({}, h.cx);
  expect([focused, Boolean(h.view.busySince())]).toEqual([1, false]);
});

test("the panel says how tall its foot is, so notices stay off Commit, and that it is gone", async () => {
  const store: Record<string, any> = { "notices.clear": { mine: 5 } };
  const h = await panel({}, {}, false, 50, { ...drawing, settings: () => ({ zoom: 2, font_size: 13 }), shared: (k: string) => store[k], setShared: (k: string, v: unknown) => (store[k] = v) });
  const foot = () => all(h.view.render(h.cx)).find((n) => said(n, "id")?.[0] === "changes-foot");
  expect(all(foot()).some((n) => said(n, "id")?.[0] === "commit")).toBe(true);
  said(foot(), "on_size_change")[0]({ width: 700, height: 220 }, h.cx);
  expect(store["notices.clear"]).toEqual({ mine: 5, changes: 110 });
  // Nothing left to commit: the foot is there, empty, and says so.
  h.view.files = [];
  expect(words(foot())).toBe("");
  said(foot(), "on_size_change")[0]({ width: 700, height: 0 }, h.cx);
  expect(store["notices.clear"]).toEqual({ mine: 5, changes: 0 });
});

// A machine that goes while the panel shows its folder, and what a commit does while the person moves on.
const REMOTE = { spaces: () => [{ active: true, folder: "/repo-a", machine: "laptop" }] };
const node = (h: any, id: string) => all(h.view.render(h.cx)).find((n) => said(n, "id")?.[0] === id);

test("out of reach, the last list stays and says so, nothing is committed, and it is read again when the machine is back", async () => {
  let layout = "ready";
  const h = await panel({}, {}, false, 50, { ...drawing, ...REMOTE, machines: () => [{ name: "laptop", layout }] });
  h.view.message = "fix";
  expect(node(h, "changes-kept")).toBeUndefined();
  layout = "unavailable";
  const before = h.asked.length;
  await h.poll();
  expect(h.paths()).toEqual(["a.txt"]);
  expect(words(node(h, "changes-kept"))).toBe("Offlinelast list kept");
  expect(said(node(h, "commit"), "on_click")).toBeUndefined();
  h.view.commit(h.cx);
  expect(h.view.commits.size).toBe(0);
  await h.wait(60_000);
  await h.poll();
  expect(h.asked.length).toBe(before);
  layout = "ready";
  await h.poll();
  expect(h.asked.length).toBe(before + 1);
  expect(node(h, "changes-kept")).toBeUndefined();
});

test("Files keeps its last list while the machine is away, and says so where it has none", async () => {
  let layout = "ready", failing = false;
  let plain: any;
  const h = await panel({}, {}, true, 50, { ...drawing, ...REMOTE, machines: () => [{ name: "laptop", layout }],
    exec: (...args: unknown[]) => (failing ? Promise.reject(Error("cannot reach /x/via-laptop: the connection closed")) : plain(...args)) }, (exec: unknown) => { plain = exec; });
  const tree = () => words(all(h.files.render(h.cx)).find((n) => said(n, "id")?.[0] === "files-tree"));
  expect(tree()).toContain("a.txt");
  layout = "unavailable";
  failing = true;
  h.files.error = "cannot reach /x/via-laptop";
  expect(tree()).toContain("a.txt");
  expect(tree()).not.toContain("via-laptop");
  h.files.entries = new Map();
  expect(tree()).toBe("laptop is offlineIts files show once it is back.");
});

test("a folder on a machine that is away says that, not that git keeps no folder there", async () => {
  const h = await panel({}, {}, false, 50, { ...drawing, ...REMOTE, machines: () => [{ name: "laptop", layout: "unavailable" }], exec: async () => { throw Error("cannot reach /x/via-laptop: the connection closed"); } });
  expect(words(node(h, "changes-none"))).toBe("laptop is offlineChanges show once it is back.");
});

test("a commit says how long it takes, holds up no other folder, keeps what was written meanwhile and tells there when it fails", async () => {
  const answers: ((r: unknown) => void)[] = [], notices: any[] = [], limits: unknown[] = [];
  let plain: any;
  const h = await panel({}, {}, false, 50, { ...drawing, notify: (n: unknown) => notices.push(n),
    exec: (command: string, args: string[], options: any) => {
      if (args[0] !== "commit" && args[0] !== "add") return plain(command, args, options);
      limits.push(options.timeout);
      return args[0] === "add" ? Promise.resolve({ code: 0, stdout: "", stderr: "" }) : new Promise((done) => answers.push(done));
    } }, (exec: unknown) => { plain = exec; });
  const commit = async (message: string) => { h.view.message = message; h.view.commit(h.cx); await settled(); };
  await commit("one");
  expect(words(node(h, "commit"))).toBe("Committing");
  await h.wait(72_000);
  expect(words(node(h, "commit"))).toBe("Committing 1:12");
  // A hook may take minutes: the app's usual 30 s would end it.
  expect(limits).toEqual([600_000, 600_000]);
  h.view.message = "two, written meanwhile";
  answers[0]({ code: 0, stdout: "", stderr: "" });
  await settled();
  await h.wait(50);
  expect([h.view.message, words(node(h, "commit"))]).toEqual(["two, written meanwhile", "Commit"]);
  // The person goes to another folder: it is read at once, and the failure is told where they are.
  await commit("two");
  await h.show("/repo-b");
  expect([h.paths(), words(node(h, "commit"))]).toEqual([["b.txt"], "Commit"]);
  // Back there the commit still runs, and is not started twice.
  await h.show("/repo-a");
  await commit("two");
  expect([answers.length, words(node(h, "commit"))]).toEqual([2, "Committing"]);
  await h.show("/repo-b");
  answers[1]({ code: 1, stdout: "", stderr: "lint failed\n3 problems" });
  await settled();
  expect(notices).toEqual([{ title: "Commit failed in repo-a", body: "lint failed", level: "error" }]);
  expect(node(h, "changes-note")).toBeUndefined();
  // Back there: what was written, and why it did not go through.
  await h.show("/repo-a");
  expect(words(node(h, "changes-note"))).toBe("Commit failed: lint failed\n3 problems");
});

test("only the first files open by themselves, the rest when asked", async () => {
  const files = Array.from({ length: 25 }, (_, i) => `f${String(i).padStart(2, "0")}.txt`);
  const h = await panel({ "/repo-a": [{ files }] });
  expect(files.filter((f) => h.view.isOpen(f))).toHaveLength(20);
  expect(h.view.diffs.size).toBe(20);
  h.view.fold(files[24], h.cx);
  await settled();
  expect(h.view.diffs.has(files[24])).toBe(true);
});

test("a theme without the diff's grounds shows what came in green and what went in red, whatever its done color", async () => {
  const h = await panel({}, { "/repo-a/a.txt": [{ text: "one\n" }] }, false, 50, { ...drawing, theme: () => ({ done: "#0000ff", ansi2: "#00aa00", ansi1: "#aa0000" }) });
  const added = all(h.view.render(h.cx)).find((n) => n.tag === "list").kids[2];
  expect([said(added, "bg"), said(added.kids[0], "bg")]).toEqual([["#00aa0029"], ["#00aa00"]]);
});

// The message box of a panel whose typing is told, as the app's is, and what the mod keeps.
function writing(kept: Record<string, string> = {}) {
  const box = { text: "", change: (_e: unknown, _cx: unknown) => {} };
  return { box, given: { ...drawing, notify() {},
    localStorage: { getItem: (k: string) => kept[k] ?? null, setItem: (k: string, v: string) => { kept[k] = v; } },
    InputState: { new: () => ({ on(name: string, then: any) { if (name === "change") box.change = then; }, value: () => box.text, set_value(v: string) { box.text = v; } }) } },
    type(h: any, text: string) { box.text = text; box.change(null, h.cx); } };
}

test("a message that is not committed waits in its repository: past another folder, a closed panel and a commit that failed", async () => {
  const kept = {}, w = writing(kept);
  let code = 1, plain: any;
  const exec = (command: string, args: string[], options: any) => (["add", "commit"].includes(args[0]) ? Promise.resolve({ code: args[0] === "add" ? 0 : code, stdout: "", stderr: "lint failed" }) : plain(command, args, options));
  const h = await panel({}, {}, false, 50, { ...w.given, exec }, (e: unknown) => { plain = e; });
  w.type(h, "fix the retry");
  await h.show("/repo-b");
  expect([w.box.text, h.view.message]).toEqual(["", ""]);
  w.type(h, "other work");
  await h.show("/plain");
  await h.show("/repo-a/src");
  expect([w.box.text, h.view.message]).toEqual(["fix the retry", "fix the retry"]);
  h.view.commit(h.cx);
  await settled();
  await h.show("/repo-b");
  expect(w.box.text).toBe("other work");
  // The panel closed and opened again, or Herdr itself.
  const later = writing(kept);
  const again = await panel({}, {}, false, 50, { ...later.given, exec }, (e: unknown) => { plain = e; });
  expect(later.box.text).toBe("fix the retry");
  code = 0;
  again.view.commit(again.cx);
  await settled();
  expect([later.box.text, JSON.parse((kept as any).drafts)]).toEqual(["", { '[null,"/repo-b"]': "other work" }]);
});

test("a commit says that it is made for a moment, and where the person went meanwhile", async () => {
  const w = writing(), notices: unknown[] = [], after: [number, (cx: unknown) => void][] = [], answers: ((r: unknown) => void)[] = [];
  let plain: any;
  const h = await panel({ "/repo-a": [{ files: ["a.txt"] }, { files: [] }, { files: ["a.txt"] }] }, {}, false, 50, { ...w.given, notify: (n: unknown) => notices.push(n),
    exec: (command: string, args: string[], options: any) => (args[0] === "add" ? Promise.resolve({ code: 0, stdout: "", stderr: "" }) : args[0] === "commit" ? new Promise((done) => answers.push(done)) : plain(command, args, options)) }, (e: unknown) => { plain = e; });
  h.cx.timer.after = (ms: number, then: any) => { after.push([ms, then]); };
  const commit = async (text: string) => { w.type(h, text); h.view.commit(h.cx); await settled(); };
  await commit("Fix the retry\n\nIt slept.");
  answers[0]({ code: 0, stdout: "", stderr: "" });
  await settled();
  await h.wait(50);
  expect(words(node(h, "changes-none"))).toBe("CommittedFix the retry");
  expect(all(node(h, "changes-none")).find((n) => n.tag === "svg").args[0]).toBe("mods/workspace-chrome/circle-check-filled.svg");
  expect(after[0][0]).toBe(4000);
  after[0][1](h.cx);
  expect(words(node(h, "changes-none"))).toStartWith("No changes");
  // Something is left to commit: said over the message box.
  await h.wait(60_000);
  await h.poll();
  expect(h.paths()).toEqual(["a.txt"]);
  await commit("two");
  answers[1]({ code: 0, stdout: "", stderr: "" });
  await settled();
  await h.wait(50);
  expect(words(node(h, "changes-committed"))).toBe("Committed");
  await commit("three");
  await h.show("/repo-b");
  answers[2]({ code: 0, stdout: "", stderr: "" });
  await settled();
  expect(notices).toEqual([{ title: "Committed in repo-a", body: "three", level: "success" }]);
});

test("why a commit failed is part of the foot that notices keep off", async () => {
  const h = await panel({}, {}, false, 50, drawing);
  h.view.failed.set(h.view.repo, "Commit failed: lint");
  expect(words(node(h, "changes-foot"))).toStartWith("Commit failed: lint");
});

test("a click in Changes leaves the keyboard with the terminal, and Esc there gives it back, also from the message", async () => {
  const ran: unknown[][] = [];
  let focused = 0;
  const h = await panel({}, {}, false, 50, { ...drawing, run: (...a: unknown[]) => ran.push(a) });
  h.view.handle = { focus: () => focused++, is_focused: () => false };
  const root = h.view.render(h.cx), said = (name: string) => root.calls.filter(([k]: [string]) => k === name).map(([, a]: any) => a);
  // The panel tracks a handle, which a press takes unless it stops at the panel.
  let stopped = 0;
  for (const [, press] of said("on_mouse_down")) press({}, { stop_propagation: () => stopped++ });
  expect([said("track_focus").length, said("on_mouse_down").map(([button]: any) => button), stopped]).toEqual([1, ["left", "right"], 2]);
  all(root).find((n) => n.tag === "list").calls.find(([k]: [string]) => k === "on_item_click")[1][0]("file:a.txt", h.cx);
  expect([h.view.isOpen("a.txt"), focused]).toEqual([false, 0]);
  for (const typing of [false, true]) {
    h.view.typing = typing;
    said("on_key_down")[0][0]({ key: "escape" }, { ...h.cx, stop_propagation() {} });
  }
  expect(ran).toEqual([["pane.focus", {}], ["pane.focus", {}]]);
});

test("closed, or behind the other panel, Changes and Files leave git alone, and read at once when they open", async () => {
  const at: any = { hidden: true, active: "changes" };
  const layout = () => ({ type: "row", children: [{ id: "panel", type: "column", hidden: at.hidden, children: [{ id: "panel-body", type: "stack", active: at.active,
    children: ["files", "changes"].map((mod) => ({ id: mod, type: "block", content: { mod } })) }] }] });
  const h = await panel({}, {}, true, 50, { ...drawing, layout });
  const later = async () => { await h.wait(60_000); await h.poll(); };
  // Loaded, they look once; from then on not until somebody can see them.
  const loaded = h.asked.length;
  expect(loaded).toBe(1);
  await later();
  await later();
  expect(h.asked.length).toBe(loaded);
  at.hidden = false;
  h.view.render(h.cx);
  await settled();
  await h.wait(50);
  expect([h.asked.length, h.paths()]).toEqual([loaded + 1, ["a.txt"]]);
  at.hidden = true;
  await later();
  await later();
  expect(h.asked.length).toBe(loaded + 1);
  // An edit meanwhile is not looked at before somebody can see it, and then without waiting for its turn.
  at.hidden = false;
  h.view.render(h.cx);
  await settled();
  await h.wait(50);
  expect(h.asked.length).toBe(loaded + 2);
  // Files in its place: Changes rests.
  at.active = "files";
  h.files.render(h.cx);
  await settled();
  await h.wait(50);
  const before = h.asked.length;
  h.files.refreshIfDue = () => {};
  await later();
  expect(h.asked.length).toBe(before);
});

test("a commit that ends behind a closed panel is told in a notice", async () => {
  const at = { hidden: false }, notices: any[] = [];
  let plain: any, end!: (r: unknown) => void;
  const h = await panel({}, {}, false, 50, { ...drawing, notify: (n: any) => notices.push(n.title), layout: () => ({ hidden: at.hidden, content: { mod: "changes" } }),
    exec: (command: string, args: string[], options: any) => (args[0] === "add" ? Promise.resolve({ code: 0 }) : args[0] === "commit" ? new Promise((done) => { end = done; }) : plain(command, args, options)) }, (e: unknown) => { plain = e; });
  for (const [code, title] of [[1, "Commit failed in repo-a"], [0, "Committed in repo-a"]] as const) {
    at.hidden = false;
    h.view.message = "one";
    h.view.commit(h.cx);
    await settled();
    at.hidden = true;
    end({ code, stdout: "", stderr: "lint" });
    await settled();
    await h.wait(50);
    expect(notices.splice(0)).toEqual([title]);
  }
});
