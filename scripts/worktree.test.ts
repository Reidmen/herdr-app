import { test, expect } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { loadMod } from "./mods.ts";

const path = "defaults/mods/worktree/main.js";

// Execute conditional builders and retain text, without native GPUI layout.
function element() {
  const node = { id: "", children: [] as any[] };
  const el: any = new Proxy(node, { get: (_, method) => {
    if (method === "node") return node;
    return (...args: any[]) => {
      if (method === "id") node.id = args[0];
      if (method === "child") node.children.push(args[0]?.node ?? args[0]);
      if (method === "children") node.children.push(...args[0].map((child: any) => child?.node ?? child));
      if (method === "when" && args[0]) args[1](el);
      return el;
    };
  } });
  return el;
}
function textOf(node: any): string {
  return typeof node === "string" ? node : (node?.children ?? []).map(textOf).join(" ");
}
function rowsOf(node: any): any[] {
  return node?.id?.match(/^wt-\d+$/) ? [node] : (node?.children ?? []).flatMap(rowsOf);
}

function harness(focusedMachine: string | null = null, raw: string | null = null, overrides: Record<string, unknown> = {}) {
  let spaceList: any[] = [];
  let paneList: any[] = [];
  const reads = { spaces: 0, panes: 0 };
  const writes: unknown[] = [];
  const destinations: (string | null)[] = [];
  const executions: any[] = [];
  const globals = {
    View: class {}, div: element, svg: element, v_flex: element, h_flex: element, Button: { new: element }, ScrollHandle: { new: () => null },
    terminals: () => [], machines: () => [], shared: () => null, window: () => ({ visible: true }), notify: () => {},
    Input: { new: element }, Scrollbar: { vertical: element }, theme: () => ({ error: "#ff0000" }),
    appHome: () => "/app", readTextFile: async () => raw,
    spaces: () => { reads.spaces++; return structuredClone(spaceList); },
    panes: () => { reads.panes++; return structuredClone(paneList); },
    props: () => ({ overlay: "overlay" }), closeOverlay: () => {},
    run: (command: string, args: any) => {
      writes.push([command, args]);
      if (command === "space.new") destinations.push(args.machine === "" ? null : args.machine ?? focusedMachine);
    },
    exec: async (command: string, args: string[], options: any) => {
      executions.push({ command, args, ...options });
      return { code: 0, stdout: "", stderr: "" };
    },
    ...overrides,
  };
  const { Worktree, root } = loadMod(path, "{ Worktree, root }", globals);
  const worktree = new Worktree();
  Object.assign(worktree, { opening: true, text: "", at: 0, repo: { name: "repo" }, userHome: "/home/user", root: "/home/user/.herdr/worktrees" });
  return { worktree, root, reads, writes, destinations, executions, snapshot: (spaces: unknown[], panes: unknown[]) => { spaceList = spaces; paneList = panes; } };
}

test("open render reads spaces and panes once and refreshes both on the next render", () => {
  const { worktree, reads, snapshot } = harness();
  worktree.list = Array.from({ length: 80 }, (_, i) => ({ path: `/repo/wt-${i}`, branch: `branch-${i}`, at: 0 }));
  const spaces = worktree.list.map((c: any, i: number) => ({ id: `s${i}`, tabs: [{ id: `tab${i}` }] }));
  const panes = worktree.list.map((c: any, i: number) => ({ tab: `tab${i}`, cwd: `${c.path}/src` }));
  snapshot(spaces, panes);
  const first = rowsOf(worktree.render({}).node);
  expect(reads).toEqual({ spaces: 1, panes: 1 });
  expect(first).toHaveLength(80);
  for (let i = 0; i < first.length; i++) {
    expect(textOf(first[i])).toContain(`branch-${i}`);
    expect(textOf(first[i])).toContain(" open ");
  }
  snapshot(spaces.slice(0, -1), panes.map((p: any, i: number) => i === 0 ? { ...p, cwd: "/elsewhere" } : p));
  const second = rowsOf(worktree.render({}).node);
  expect(reads).toEqual({ spaces: 2, panes: 2 });
  expect(textOf(second[0])).not.toContain(" open ");
  expect(textOf(second[79])).not.toContain(" open ");
  expect(textOf(second[1])).toContain(" open ");
});

test("open clicks read fresh snapshots once and select an existing space or create one", () => {
  const { worktree, reads, writes, snapshot } = harness();
  const checkout = { path: "/repo/worktree", branch: "branch", at: 0 };
  worktree.list = [checkout];
  snapshot([], []);
  worktree.render({});
  snapshot([{ id: "existing", tabs: [{ id: "tab" }] }], [{ tab: "tab", cwd: checkout.path }]);
  worktree.open(checkout);
  expect(reads).toEqual({ spaces: 2, panes: 2 });
  expect(writes).toEqual([["space.select", { id: "existing" }]]);
  snapshot([], []);
  worktree.open(checkout);
  expect(reads).toEqual({ spaces: 3, panes: 3 });
  expect(writes[1]).toEqual(["space.new", { folder: checkout.path, machine: "" }]);
  worktree.open(undefined);
  expect(reads).toEqual({ spaces: 3, panes: 3 });
});

for (const on of [undefined, null, "server"]) {
  for (const focused of [null, "server"]) {
    test(`create and open stay on ${on ?? "local"} while ${focused ?? "local"} is focused`, async () => {
      const { worktree, destinations, executions } = harness(focused);
      Object.assign(worktree, {
        on, text: "feature", repo: { name: "repo", main: "/repo", top: "/repo" }, list: [],
      });
      expect(await worktree.create()).toBe("");
      expect(executions).toHaveLength(2);
      expect(executions.every(e => (e.on ?? null) === (on ?? null))).toBe(true);
      expect(executions[1].args).toEqual(["worktree", "add", "/home/user/.herdr/worktrees/repo/feature", "feature"]);
      worktree.open({ path: "/repo/existing" });
      expect(destinations).toEqual([on ?? null, on ?? null]);
    });
  }
}

for (const [branch, folder] of [
  ["음악수행", "음악수행"], ["쪼지학", "쪼지학"],
  ["हिन्दी", "हिन्दी"], ["हिंदी", "हिंदी"],
  ["का", "का"], ["कि", "कि"],
  ["বাংলা", "বাংলা"],
  ["feature/हिन्दी", "feature-हिन्दी"],
  ["feature/음악수행-１２٣", "feature-음악수행-１２٣"],
  ["음악수행".normalize("NFD"), "음악수행"],
  ["feature/ASCII_1.2--fix", "feature-ASCII_1.2--fix"],
]) {
  test(`branch ${branch} uses folder ${folder}`, async () => {
    const { worktree, executions, writes } = harness();
    Object.assign(worktree, { text: branch, repo: { name: "repo", main: "/repo", top: "/repo" } });
    expect(await worktree.create()).toBe("");
    const path = `/home/user/.herdr/worktrees/repo/${folder}`;
    expect(executions[1].args).toEqual(["worktree", "add", path, branch]);
    expect(writes[0][1].folder).toBe(path);
  });
}

test("symbol-only branches get stable distinct non-empty folders", async () => {
  const folders: string[] = [];
  for (const branch of ["🎵", "🎶", "🎵"]) {
    const { worktree, executions } = harness();
    Object.assign(worktree, { text: branch, repo: { name: "repo", main: "/repo", top: "/repo" } });
    expect(await worktree.create()).toBe("");
    const path = executions[1].args[2];
    expect(path).toMatch(/\/repo\/branch-[0-9a-f]{8}$/);
    folders.push(path);
  }
  expect(folders[0]).toBe(folders[2]);
  expect(folders[0]).not.toBe(folders[1]);
});

test("space matching keeps deepest checkout, machine, live-folder and fallback rules", () => {
  const { worktree, reads, writes, snapshot } = harness();
  const paths = ["C:/repo", "C:/repo/nested", "C:/repo/fallback", "C:/repo-other"];
  worktree.list = paths.map(path => ({ path }));
  snapshot([
    { id: "remote", machine: "server", folder: paths[0] },
    { id: "nested", folder: paths[0], tabs: [{ id: "tab" }] },
    { id: "fallback", folder: paths[2] },
    { id: "other", folder: paths[3] },
  ], [
    { tab: "tab" },
    { tab: "tab", cwd: "C:\\repo\\nested\\src" },
    { tab: "tab", cwd: paths[0] },
  ]);
  for (const checkout of worktree.list) worktree.open(checkout);
  expect(writes).toEqual([
    ["space.new", { folder: paths[0], machine: "" }],
    ["space.select", { id: "nested" }],
    ["space.select", { id: "fallback" }],
    ["space.select", { id: "other" }],
  ]);
  worktree.on = "server";
  worktree.open(worktree.list[0]);
  expect(writes[4]).toEqual(["space.select", { id: "remote" }]);
  expect(reads).toEqual({ spaces: 5, panes: 5 });
});

test("a bare repo hidden beside its worktrees is named after its project", async () => {
  const replies: Record<string, string> = {
    "--show-toplevel": "/home/user/project/topic",
    "--git-common-dir": "/home/user/project/.bare",
  };
  const exec = async (_command: string, args: string[]) => ({ code: 0, stdout: replies[args.at(-1)!] + "\n", stderr: "" });
  const globals = { View: class {}, div: element, v_flex: element, h_flex: element, Input: { new: element }, Scrollbar: { vertical: element }, theme: () => ({}), exec };
  const repoOf = loadMod(path, "repoOf", globals);
  expect(await repoOf("/home/user/project/topic", null)).toEqual({
    top: "/home/user/project/topic", main: "/home/user/project/.bare", name: "project", linked: true,
  });
});

test("configured roots drive both the checkout and its space, expanding the target home", async () => {
  for (const [directory, userHome, on, expected] of [
    [undefined, "/home/user", null, "/home/user/.herdr/worktrees"],
    ["~/Developer/worktrees", "/home/remote", "server", "/home/remote/Developer/worktrees"],
    ["/srv/worktrees/", "/home/remote", "server", "/srv/worktrees"],
    ["C:\\Developer\\Work Trees\\", "C:\\Users\\user", null, "C:/Developer/Work Trees"],
    ["~\\Developer\\worktrees", "C:\\Users\\user", "server", "C:/Users/user/Developer/worktrees"],
    ["~", "/home/user", null, "/home/user"],
    ["/", "/home/user", null, ""],
  ] as const) {
    const { worktree, root, executions, writes } = harness(null, JSON.stringify({ worktrees: { directory } }));
    Object.assign(worktree, { opening: false, on, userHome, text: "feature/new", repo: { name: "repo", main: "/repo", top: "/repo" }, root: await root(userHome) });
    const folder = `${expected}/repo/feature-new`;
    expect(await worktree.create()).toBe("");
    expect(executions[1].args).toEqual(["worktree", "add", folder, "feature/new"]);
    expect(executions[1].on).toBe(on);
    expect(writes).toEqual([["space.new", { folder, machine: on ?? "", tab: undefined, argv: undefined }]]);
    expect(textOf(worktree.render({}).node)).toContain(`${expected.replace(userHome.replace(/\\/g, "/"), "~")}/repo/`);
  }
});

test("missing settings keep the old location, while invalid directories cannot create elsewhere", async () => {
  expect(await harness().root("/home/user")).toBe("/home/user/.herdr/worktrees");
  for (const directory of ["", "   ", 42, {}, "relative/worktrees", "C:relative"]) {
    const { root } = harness(null, JSON.stringify({ worktrees: { directory } }));
    await expect(root("/home/user")).rejects.toThrow("worktrees.directory");
  }
  await expect(harness(null, "{").root("/home/user")).rejects.toThrow();
});

function execute(command: string, args: string[], { cwd }: { cwd: string }) {
  const result = Bun.spawnSync([command, ...args], { cwd, stdout: "pipe", stderr: "pipe" });
  return { code: result.exitCode, stdout: result.stdout.toString(), stderr: result.stderr.toString() };
}

function fixtureGit(cwd: string, ...args: string[]) {
  const result = execute("git", args, { cwd });
  if (result.code !== 0) throw new Error(result.stderr);
  return result.stdout.trim();
}

async function withLinkedCheckout(runTest: (main: string, linked: string) => Promise<void>) {
  const folder = await mkdtemp(join(process.platform === "linux" ? "/var/tmp" : tmpdir(), "herdr-worktree-"));
  try {
    const root = await realpath(folder);
    const main = join(root, "main"), linked = join(root, "linked with spaces");
    fixtureGit(root, "init", "--initial-branch=main", main);
    fixtureGit(main, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "--no-gpg-sign", "--allow-empty", "-m", "fixture");
    fixtureGit(main, "worktree", "add", "-b", "linked", linked);
    await runTest(main, linked);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

type End = { terminal: string; name: string; state: string | null; helper: boolean; runs: boolean; job?: boolean; unread?: boolean; process: string; command?: string; held?: boolean };
function removeDialog(folder: string, { branch, exec = execute, terminals = () => [], ends = () => null, sleep = async () => {} }: {
  branch?: string; ends?: () => End[] | null; exec?: typeof execute; terminals?: () => { address: string; state: string; [more: string]: unknown }[]; sleep?: () => Promise<void>;
} = {}) {
  const closedSpaces: { id: string; checkoutPresent: boolean }[] = [], confirmed: unknown[] = [];
  const closedOverlays: string[] = [];
  const { worktree, snapshot } = harness(null, null, {
    home: () => folder,
    props: () => ({ space: "target", action: "remove", overlay: "dialog", branch }),
    InputState: { new: () => ({ on() {}, focus() {} }) },
    // What Herdr's close question would list.
    wouldEnd: async (target: unknown) => { expect(target).toEqual({ space: "target" }); return ends(); },
    run: (command: string, args: { id: string; confirmed: unknown }) => {
      if (command === "space.close") confirmed.push(args.confirmed);
      if (command === "space.close") closedSpaces.push({ id: args.id, checkoutPresent: existsSync(folder) });
      if (command === "space.close") snapshot([], []);
    },
    closeOverlay: (id: string) => closedOverlays.push(id),
    terminals,
    exec,
  });
  snapshot([{ id: "target", name: "Worktree", folder, tabs: [{ id: "tab" }] }], [{ tab: "tab", terminal: "t1", cwd: folder }]);
  let pending = Promise.resolve();
  const cx = {
    notify() {},
    sleep,
    focus_handle: () => ({ focus() {} }),
    spawn: (task: (context: { notify(): void }) => Promise<void>) => { pending = task(cx); },
  };
  worktree.init({}, cx);
  return {
    worktree, closedSpaces, confirmed, closedOverlays, ready: pending,
    // Remove, reached from Cancel, where the keyboard starts.
    enter: async () => { worktree.pick = "go"; worktree.key({ key: "enter" }, cx); await pending; },
    press: (key: string) => worktree.key({ key }, { ...cx, stop_propagation() {} }),
  };
}

test("remove leaves the main checkout and its space alone on Enter and with a branch prop", async () => {
  await withLinkedCheckout(async (main) => {
    for (const branch of [undefined, "main"]) {
      const dialog = removeDialog(main, { branch });
      await dialog.ready;
      if (!branch) await dialog.enter();
      expect(dialog.closedSpaces).toEqual([]);
      expect(dialog.closedOverlays).toEqual([]);
      expect(textOf(dialog.worktree.render({}).node)).toContain("This is the repository's main checkout");
      expect(dialog.worktree.error).toBe("");
      expect(existsSync(main)).toBe(true);
    }
  });
});

test("remove shows a locked checkout's reason and keeps the space open", async () => {
  await withLinkedCheckout(async (main, linked) => {
    fixtureGit(main, "worktree", "lock", "--reason", "Réservé for another machine\nLeave this checkout in place", linked);
    const dialog = removeDialog(linked);
    await dialog.ready;
    await dialog.enter();
    const message = textOf(dialog.worktree.render({}).node);
    expect(message).toContain("This worktree is locked:");
    expect(message).toContain("Réservé for another machine");
    expect(message).toContain("Leave this checkout in place");
    expect(dialog.closedSpaces).toEqual([]);
    expect(dialog.closedOverlays).toEqual([]);
    expect(existsSync(linked)).toBe(true);
  });
});

test("remove lets Git resolve the checkout when its listed path is spelled differently", async () => {
  await withLinkedCheckout(async (_main, linked) => {
    const top = fixtureGit(linked, "rev-parse", "--show-toplevel");
    const record = `worktree ${top}`;
    const differentlySpelled = record.replace(/linked with spaces$/, "LINKED WITH SPACES");
    expect(differentlySpelled).not.toBe(record);
    const dialog = removeDialog(linked, {
      exec: async (command, args, options) => {
        const result = await execute(command, args, options);
        if (args.includes("worktree") && args.includes("list") && args.includes("--porcelain")) {
          const records = result.stdout.split(/\r?\n/);
          expect(records).toContain(record);
          result.stdout = records.map(line => line === record ? differentlySpelled : line).join("\n");
        }
        return result;
      },
    });
    await dialog.ready;
    await dialog.enter();
    expect(dialog.worktree.error).toBe("");
    expect(dialog.closedSpaces).toEqual([{ id: "target", checkoutPresent: true }]);
    expect(existsSync(linked)).toBe(false);
  });
});

test("remove reports a late Git refusal after closing the space", async () => {
  await withLinkedCheckout(async (main, linked) => {
    const dialog = removeDialog(linked, {
      exec: (command, args, options) => {
        if (args[0] === "worktree" && args[1] === "remove") {
          fixtureGit(main, "worktree", "lock", "--reason", "locked just before removal", linked);
        }
        return execute(command, args, options);
      },
    });
    await dialog.ready;
    await dialog.enter();
    expect(dialog.worktree.error).toContain("locked just before removal");
    expect(dialog.closedSpaces).toEqual([{ id: "target", checkoutPresent: true }]);
    expect(dialog.closedOverlays).toEqual([]);
    expect(existsSync(linked)).toBe(true);
  });
});

test("remove names every program it ends, and asks again about one it did not name", async () => {
  await withLinkedCheckout(async (_main, linked) => {
    let live = "live";
    const ends: End[] = [
      { terminal: "t1", name: "Codex (Add retry jitter)", process: "1 Codex", state: "working", helper: false, runs: true },
      { terminal: "t2", name: "Claude Code (review)", process: "2 Claude", state: null, helper: true, runs: true },
      { terminal: "t3", name: "python3 -m http.server", process: "3 python3", state: null, helper: false, runs: true },
      { terminal: "t3", name: "sleep 1000", process: "4 sleep", state: null, helper: false, runs: true, job: true },
      { terminal: "t4", name: "zsh", process: "5 zsh", state: null, helper: false, runs: false },
    ];
    const dialog = removeDialog(linked, {
      ends: () => ends.map((end) => ({ ...end })),
      terminals: () => [{ address: "t1", state: live }],
      sleep: async () => { live = "finished"; },
      exec: (command, args, options) => {
        // Git was asked about the checkout; meanwhile the helper starts to ask, and a job starts.
        if (args.includes("list") && args.includes("worktree") && ends.length === 5) {
          ends[1].state = "question";
          ends.push({ terminal: "t4", name: "make", process: "6 make", state: null, helper: false, runs: true, job: true });
        }
        return execute(command, args, options);
      },
    });
    await dialog.ready;
    const shown = () => textOf(dialog.worktree.render({}).node);
    for (const said of ["Codex (Add retry jitter) is still working: it ends.", "Claude Code (review), a helper, is still open: it ends.", "python3 -m http.server is still open: it ends.", "sleep 1000 is still open: it ends."])
      expect(shown()).toContain(said);
    // A shell at its prompt loses nothing.
    expect(shown()).not.toContain("zsh");
    await dialog.enter();
    expect(dialog.closedSpaces).toEqual([]);
    expect(existsSync(linked)).toBe(true);
    expect(dialog.worktree.error).toBe("Claude Code (review) waits for your answer. make is still open. Remove again ends them and removes the worktree.");
    expect(shown()).toContain("make is still open: it ends.");
    await dialog.enter();
    // Herdr hears what was named, never a bare yes: this time (again: each of these
    // terminals was named before too), and the first.
    const first = [
      { terminal: "t1", process: "1 Codex", state: "working", runs: true }, { terminal: "t2", process: "2 Claude", state: null, runs: true },
      { terminal: "t3", process: "3 python3", state: null, runs: true }, { terminal: "t3", process: "4 sleep", state: null, runs: true },
      { terminal: "t4", process: "5 zsh", state: null, runs: false },
    ];
    expect(dialog.confirmed).toEqual([[
      ...first.map((end) => ({ ...end, state: end.terminal === "t2" ? "question" : end.state, again: true })),
      { terminal: "t4", process: "6 make", state: null, runs: true, again: true }, ...first,
    ]]);
    expect(existsSync(linked)).toBe(false);
  });
});

// What a real shell runs right now, as Herdr lists it.
function loop(line: string) {
  const shell = Bun.spawn(["bash", "-c", line], { stdout: "ignore", stderr: "ignore" });
  const front = () => {
    const listed = Bun.spawnSync(["ps", "-A", "-o", "pid=,ppid=,args="]).stdout.toString().split("\n").map((row) => row.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/));
    const [, pid, , command] = listed.find((row) => row && Number(row[2]) === shell.pid) ?? [];
    return pid ? { pid, command } : null;
  };
  const ends = (): End[] => {
    for (;;) {
      const now = front();
      if (now) return [{ terminal: "t1", name: now.command, process: `${now.pid} ${now.command.split(" ")[0]}`, command: now.command, state: null, helper: false, runs: true, ...(now.command.startsWith("vi") ? { held: true } : {}) }];
    }
  };
  const until = async (test: (command: string, pid: string) => boolean) => { for (;;) { const now = front(); if (now && test(now.command, now.pid)) return now; await Bun.sleep(5); } };
  // What it runs ends, and the shell goes on: a round later, whenever that is.
  const next = async (command: string) => { const before = front()!.pid; process.kill(Number(before)); await until((now, pid) => pid !== before && now === command); };
  return { ends, until, next, stop: () => { const now = front(); shell.kill(9); if (now) try { process.kill(Number(now.pid)); } catch {} } };
}

test.skipIf(process.platform === "win32")("a worktree whose shell runs a loop is removed in one answer, or two where the commands differ, and an editor is always named", async () => {
  for (const [line, answers] of [["while :; do sleep 107; done", ["sleep 107", "sleep 107"]], ["while :; do sleep 121; sleep 122; sleep 123; done", ["sleep 121", "sleep 122", "sleep 123"]]] as const) {
    await withLinkedCheckout(async (_main, linked) => {
      const shell = loop(line);
      try {
        await shell.until((command) => command === answers[0]);
        const dialog = removeDialog(linked, { ends: shell.ends });
        await dialog.ready;
        for (const now of answers.slice(1)) {
          expect(existsSync(linked), `${line}: ${now}`).toBe(true);
          // Another round, and in the second loop another command.
          await shell.next(now);
          await dialog.enter();
        }
        expect([dialog.worktree.error, existsSync(linked)], line).toEqual(["", false]);
      } finally { shell.stop(); }
    });
  }
  await withLinkedCheckout(async (_main, linked) => {
    const shell = loop("sleep 101; sleep 102; (exec -a vi perl -e 'sleep 103'); true");
    try {
      await shell.until((command) => command === "sleep 101");
      const dialog = removeDialog(linked, { ends: shell.ends });
      await dialog.ready;
      for (const next of ["sleep 102", "vi -e sleep 103"]) {
        await shell.next(next);
        await dialog.enter();
        expect([dialog.closedSpaces, existsSync(linked)], next).toEqual([[], true]);
        expect(dialog.worktree.error).toContain("is still open. Remove again ends it");
      }
      await dialog.enter();
      expect(existsSync(linked)).toBe(false);
    } finally { shell.stop(); }
  });
});

test("an editor that opened in a program already named is named, by what its screen tells where nothing else does", async () => {
  for (const far of [false, true]) await withLinkedCheckout(async (_main, linked) => {
    const commit: End = { terminal: "t1", name: "git commit -a", process: "9 git", command: "c1", state: null, helper: false, runs: true };
    let ends: End[] = [commit];
    const dialog = removeDialog(linked, { ends: () => ends });
    await dialog.ready;
    ends = far ? [{ ...commit, held: true, unread: true }] : [commit, { ...commit, name: "vi COMMIT_EDITMSG", process: "10 vi", command: "c2", job: true, held: true }];
    await dialog.enter();
    expect([dialog.closedSpaces, existsSync(linked)]).toEqual([[], true]);
    expect(dialog.worktree.error).toStartWith(far ? "git commit -a may have an editor or a pager open. Remove again" : "vi COMMIT_EDITMSG is still open. Remove again");
    await dialog.enter();
    expect([dialog.worktree.error, existsSync(linked)]).toEqual(["", false]);
    expect((dialog.confirmed[0] as End[]).filter((end) => end.held).length).toBe(1);
  });
});

test("the title keeps the worktree's name while it is removed, though its space is closed first", async () => {
  await withLinkedCheckout(async (_main, linked) => {
    const titles: string[] = [];
    const dialog = removeDialog(linked, { exec: async (...args: Parameters<typeof execute>) => {
      if (args[1].includes("remove")) titles.push(textOf(dialog.worktree.render({}).node));
      return execute(...args);
    } });
    await dialog.ready;
    dialog.worktree.render({});
    await dialog.enter();
    expect(dialog.closedSpaces.length).toBe(1);
    expect(titles).toEqual([expect.stringContaining("Remove worktree Worktree?")]);
  });
});

test("remove warns about new changes and waits for the space's terminal before running Git", async () => {
  await withLinkedCheckout(async (main, linked) => {
    let state = "live";
    const dialog = removeDialog(linked, {
      terminals: () => [{ address: "t1", state }, { address: "t2", state: "live" }],
      sleep: async () => {
        expect(dialog.closedSpaces).toEqual([{ id: "target", checkoutPresent: true }]);
        expect(existsSync(linked)).toBe(true);
        state = "finished";
      },
      exec: (command, args, options) => {
        if (args[0] === "worktree" && args[1] === "remove") expect(state).toBe("finished");
        return execute(command, args, options);
      },
    });
    await dialog.ready;
    await writeFile(join(linked, "untracked.txt"), "uncommitted");
    await dialog.enter();
    expect(textOf(dialog.worktree.render({}).node)).toContain("It has uncommitted changes");
    expect(dialog.closedSpaces).toEqual([]);
    expect(existsSync(join(linked, "untracked.txt"))).toBe(true);

    await dialog.enter();
    expect(dialog.closedSpaces).toEqual([{ id: "target", checkoutPresent: true }]);
    expect(dialog.closedOverlays).toEqual(["dialog"]);
    expect(existsSync(linked)).toBe(false);
    expect(fixtureGit(main, "branch", "--list", "linked")).toBe("linked");
  });
});

test("Enter on the question a worktree's removal opens with destroys nothing", async () => {
  await withLinkedCheckout(async (_main, linked) => {
    const dialog = removeDialog(linked);
    await dialog.ready;
    dialog.press("enter");
    expect([existsSync(linked), dialog.closedSpaces, dialog.closedOverlays]).toEqual([true, [], ["dialog"]]);
  });
});

// A dialog on a repo another machine has, with git answering when the test says so.
function remote(action = "new") {
  const world = { layout: "ready" }, notices: any[] = [], answers: ((r: unknown) => void)[] = [], timers: ((cx: any) => void)[] = [], tasks: Promise<unknown>[] = [], closed: unknown[] = [];
  const { worktree, snapshot, writes } = harness("laptop", null, {
    home: () => "/home/user", props: () => ({ space: "s", action, overlay: "dialog" }), closeOverlay: (id: string) => closed.push(id), notify: (n: unknown) => notices.push(n),
    machines: () => [{ name: "laptop", layout: world.layout }], shared: () => null,
    InputState: { new: () => ({ on() {}, focus() {}, value: () => "", set_value() {} }) },
    exec: async (command: string, args: string[]) => {
      if (world.layout !== "ready") throw Error("cannot reach /x/via-laptop: the connection closed");
      if (command === "sh") return { code: 0, stdout: "/home/me" };
      if (args.includes("--show-toplevel")) return { code: 0, stdout: "/w/api" };
      if (args.includes("--git-common-dir")) return { code: 0, stdout: "/w/api/.git" };
      if (args[1] === "add") return new Promise((done) => answers.push(done));
      return { code: 1, stdout: "" };
    },
  });
  snapshot([{ id: "s", name: "api", machine: "laptop", folder: "/w/api", tabs: [] }], []);
  const cx: any = { notify() {}, stop_propagation() {}, focus_handle: () => ({ focus() {} }), spawn: (fn: any) => { tasks.push(fn(cx)); }, timer: { after() {}, every: (_ms: number, fn: any) => timers.push(fn) } };
  return { worktree, world, notices, answers, closed, writes, cx, start: () => { worktree.opening = false; worktree.init({}, cx); }, settle: async () => { while (tasks.length) await Promise.all(tasks.splice(0)); },
    tick: () => timers.forEach((fn) => fn(cx)), said: () => textOf(worktree.render({}).node) };
}

test("a worktree that takes long says for how long, and leaving says what git still does", async () => {
  const h = remote();
  h.start();
  await h.settle();
  h.worktree.text = "feat-x";
  h.worktree.go(h.cx);
  await new Promise((r) => setTimeout(r));
  expect(h.said()).toContain("Creating");
  expect(h.said()).not.toContain("0:00");
  h.worktree.busy -= 65_000;
  expect(h.said()).toContain("Creating 1:05");
  h.worktree.key({ key: "escape" }, h.cx);
  expect(h.closed).toEqual(["dialog"]);
  expect(h.notices).toEqual([{ title: "Not waiting for feat-x", body: "Git goes on. Once it is made, it is in Open worktree.", level: "warning" }]);
});

test("a repo on a machine that is away says so and starts nothing, then is read when it is back", async () => {
  const h = remote();
  h.world.layout = "unavailable";
  h.start();
  await h.settle();
  h.tick();
  expect(h.said()).toContain("laptop is offline. This can go on once it is back.");
  expect(h.said()).not.toMatch(/via-laptop|not in a git repository/);
  h.worktree.text = "feat-x";
  h.worktree.go(h.cx);
  expect(h.answers).toHaveLength(0);
  h.world.layout = "ready";
  h.tick();
  await h.settle();
  expect(h.said()).toContain("New worktree of api");
  expect(h.said()).not.toContain("offline");
});

test("no worktree matches: it says so, with the way back to all", () => {
  const { worktree } = harness();
  worktree.list = [{ path: "/repo/a", branch: "main", main: true }];
  worktree.text = "zzz";
  worktree.input = { set_value() {}, focus() {} };
  expect(textOf(worktree.render({}).node).replace(/ +/g, " ")).toContain('No results Nothing matches "zzz". Clear search');
});
