// Worktree dialog: { space, action: "new" | "open" | "remove" } or
// { folder, machine } for a repo without a space; optional { branch, tab, argv }.

import { View, div } from "gpui-kit";
import { v_flex, h_flex, InputState, Scrollbar, ScrollHandle } from "gpui-base";
import { run, props, closeOverlay, theme, spaces, panes, terminals, exec, home, appHome, readTextFile, machines, shared, notify, window, wouldEnd } from "herdr";
import { pill } from "./button.js";
import { field, finder, nothing } from "./controls.js";
import { elapsed, linkOf } from "./reason.js";

// Work that is quick says no time.
const QUICK = 2000;

// Where a space is now: its first terminal's live folder, else where it was made.
function place(s, all = panes()) {
  if (!s) return null;
  const tabs = new Set((s.tabs ?? []).map((c) => c.id));
  return all.find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s.folder || null;
}

// What a program that ends is doing, for one that would be cut off by it.
const doing = (end) => end.unread && end.held ? "may have an editor or a pager open" : end.unread ? "may still run something behind its prompt" : end.state === "working" ? "is still working"
  : end.state === "error" ? "stopped on an error" : end.state ? "waits for your answer" : "is still open";
// What the close question would name: only what runs.
const running = (ends) => (ends ?? []).filter((end) => end.runs);
// Whether `then`, which the person agreed to end, covers `end`, by Herdr's own rule: the
// same process or the same command in that terminal, unless it opened an editor since. Named
// there a second time, whatever it runs, but for an agent, an editor or a pager.
const covers = (then, end) => then.terminal === end.terminal && (
  (then.process === end.process || (Boolean(end.command) && then.command === end.command)) && then.runs && (Boolean(then.state) || !end.state) && (Boolean(then.held) || !end.held)
  || Boolean(then.again) && !end.held);
// What is agreed to by pressing Remove under these, after what was agreed to `before`.
// As Herdr takes them: what else started since is asked about, not ended.
const named = (ends, before = []) => [...(ends ?? []).map(({ terminal, process, command, state, runs, held }) => ({ terminal, process, state, runs,
  ...(command ? { command } : {}), ...(held ? { held } : {}), ...(before.some((then) => then.terminal === terminal) ? { again: true } : {}) })), ...before];

// The mod owns this preference; paths belong to the space's machine, not the app.
async function root(userHome) {
  const raw = await readTextFile(`${appHome()}/settings.json`);
  const directory = (raw === null ? {} : JSON.parse(raw))?.worktrees?.directory ?? "~/.herdr/worktrees";
  if (typeof directory !== "string" || !directory.trim()) throw new Error("worktrees.directory must be a non-empty path.");
  let path = directory.replace(/\\/g, "/");
  if (path === "~" || path.startsWith("~/")) path = userHome.replace(/\\/g, "/").replace(/\/$/, "") + path.slice(1);
  if (!path.startsWith("/") && !/^[A-Za-z]:\//.test(path)) throw new Error("worktrees.directory must be an absolute path or start with ~/.");
  return path.replace(/\/+$/, "");
}
// Home as ~ (git says C:/Users/x where Windows says C:\Users\x).
const tilde = (path, userHome) => {
  const [p, h] = [path, userHome].map((s) => s.replace(/\\/g, "/"));
  return p.startsWith(h) ? `~${p.slice(h.length)}` : path;
};
const said = (error) => String(error?.message ?? error).trim();
const slug = (branch) => {
  const normalized = branch.normalize("NFC");
  const name = normalized.replace(/[^\p{L}\p{M}\p{N}._-]+/gu, "-").replace(/^-+|-+$/g, "");
  if (name) return name;
  // Hash the original name so symbol-only branches do not share a folder.
  let hash = 2166136261;
  for (const char of normalized) hash = Math.imul(hash ^ char.codePointAt(0), 16777619);
  return `branch-${(hash >>> 0).toString(16).padStart(8, "0")}`;
};
const ago = (s) => {
  const d = Date.now() / 1000 - s;
  return d < 3600 ? `${Math.max(1, Math.round(d / 60))}m` : d < 86400 ? `${Math.round(d / 3600)}h` : d < 86400 * 60 ? `${Math.round(d / 86400)}d` : `${Math.round(d / 86400 / 30)}mo`;
};

// Every checkout of a repo (`git worktree list`), the main one first, then
// the most recently committed: { path, branch, main, at }.
async function checkouts(repo, on) {
  const [list, refs] = await Promise.all([
    git(repo.main, ["worktree", "list", "--porcelain"], on),
    git(repo.main, ["for-each-ref", "--format=%(refname:short)%09%(committerdate:unix)", "refs/heads"], on),
  ]);
  if (!list.ok) throw new Error(list.err || "git worktree list failed.");
  const when = new Map(refs.out.split("\n").map((l) => l.split("\t")).map(([b, at]) => [b, Number(at) || 0]));
  const out = [];
  for (const block of list.out.split(/\n\n+/)) {
    const lines = block.split("\n");
    const path = lines.find((l) => l.startsWith("worktree "))?.slice(9);
    if (!path || lines.some((l) => l === "bare" || l.startsWith("prunable"))) continue;
    const branch = lines.find((l) => l.startsWith("branch "))?.slice(7).replace(/^refs\/heads\//, "") ?? null;
    out.push({ path, branch, main: out.length === 0, at: branch ? (when.get(branch) ?? 0) : 0 });
  }
  return out.sort((a, b) => b.main - a.main || b.at - a.at);
}

// The space showing a checkout: its first terminal is in it (the deepest checkout wins).
function spaceOf(path, all, on, spaceList, paneList) {
  const inside = (p, dir) => p === dir || p.startsWith(dir + "/");
  return spaceList.find((s) => (s.machine ?? null) === (on ?? null) && (() => {
    const at = place(s, paneList)?.replace(/\\/g, "/");
    if (!at || !inside(at, path)) return false;
    return !all.some((c) => c.path !== path && c.path.length > path.length && inside(at, c.path));
  })());
}

async function git(cwd, args, on, timeout) {
  const r = await exec("git", args, { cwd, on, ...(timeout === undefined ? {} : { timeout }) });
  return { ok: r.code === 0, out: (r.stdout ?? "").trim(), err: (r.stderr ?? r.stdout ?? "").trim() };
}

// The submodule repos git keeps for a checkout (nested ones too, checked out
// or not): { name, dir, pinned }. `config` is the args that read its
// .gitmodules; `pinned` is the commit its parent records ("" if none).
async function modules(gitDir, config, on, out = [], parent = "") {
  const keys = await git(gitDir, ["--git-dir", gitDir, "config", ...config, "-z", "--get-regexp", "^submodule\\..*\\.path$"], on);
  if (!keys.ok) return out; // no .gitmodules, or no submodules in it
  // -z: "key\nvalue" records ended by NUL, so names and paths may hold spaces.
  for (const record of keys.out.split("\0").filter(Boolean)) {
    const at = record.indexOf("\n");
    const name = record.slice("submodule.".length, at - ".path".length);
    const dir = `${gitDir}/modules/${name}`;
    if (!(await git(gitDir, ["--git-dir", dir, "rev-parse", "--git-dir"], on)).ok) continue; // never checked out
    const pinned = await git(gitDir, ["--git-dir", gitDir, "rev-parse", `HEAD:${record.slice(at + 1)}`], on);
    // Names are only unique within their parent: nested ones carry its name.
    out.push({ name: parent + name, dir, pinned: pinned.ok ? pinned.out : "" });
    if ((await git(gitDir, ["--git-dir", dir, "cat-file", "-e", "HEAD:.gitmodules"], on)).ok) await modules(dir, ["--blob", "HEAD:.gitmodules"], on, out, `${parent + name}/`);
  }
  return out;
}

// The worktree's submodules, and the names of those with commits that exist
// nowhere else: not on a remote, and not the commit the parent pins (git
// fetches that by hash, so it is often on no remote branch here).
async function submodules(top, on) {
  const gitDir = await git(top, ["rev-parse", "--absolute-git-dir"], on);
  if (!gitDir.ok) throw new Error(gitDir.err || "git rev-parse failed.");
  const mods = await modules(gitDir.out, ["--file", `${top}/.gitmodules`], on);
  const unpushed = [];
  for (const m of mods) {
    const local = await git(gitDir.out, ["--git-dir", m.dir, "rev-list", "-n1", "--all", "--not", "--remotes", ...(m.pinned ? [m.pinned] : [])], on);
    if (!local.ok) throw new Error(local.err || `Couldn't check submodule ${m.name}.`);
    if (local.out) unpushed.push(m.name);
  }
  return { mods, unpushed };
}

// The repo a folder belongs to: its main checkout and name, and whether
// the folder is itself a linked worktree. null outside git.
async function repoOf(folder, on) {
  const [top, common] = await Promise.all([
    git(folder, ["rev-parse", "--show-toplevel"], on),
    git(folder, ["rev-parse", "--path-format=absolute", "--git-common-dir"], on),
  ]);
  if (!top.ok) {
    if (/^fatal: not a git repository\b/i.test(top.err)) return null;
    throw new Error(top.err || "git rev-parse --show-toplevel failed.");
  }
  if (!common.ok) throw new Error(common.err || "git rev-parse --git-common-dir failed.");
  const main = common.out.endsWith("/.git") ? common.out.slice(0, -5) : common.out;
  // A bare repo hidden beside its worktrees (<project>/.bare) is named after its project.
  const parts = main.split("/"), name = parts.at(-1) === ".bare" ? parts.at(-2) : parts.at(-1);
  return { top: top.out, main, name, linked: main !== top.out };
}

export default class Worktree extends View {
  init(_props, cx) {
    this.on = this.space()?.machine;
    this.called = ""; // its space's name
    this.userHome = this.on ? null : home();
    this.opening = props()?.action === "open";
    this.text = props()?.branch ?? "";
    this.list = undefined; // open: the checkouts, once read
    this.at = 0;
    this.input = InputState.new({ value: this.text, placeholder: this.opening ? "Filter worktrees" : "Branch name" });
    this.input.on("change", (_e, cx) => { this.text = this.input.value(); this.error = ""; this.at = 0; cx.notify(); });
    this.input.on("submit", (_e, cx) => this.go(cx));
    this.handle = cx.focus_handle();
    this.handle.focus(); // the root is mounted from the first frame: keep the keyboard here while loading
    if (props()?.action !== "remove") this.input.focus();
    this.scroll = ScrollHandle?.new?.();
    // Removing starts on Cancel, so Enter never destroys.
    this.pick = props()?.action === "remove" ? "cancel" : "go";
    cx.bind_keys?.(["tab", "shift-tab"].map((keystroke) => ({ keystroke, action: "worktree-other", context: "HerdrWorktree" })));
    this.busy = false;
    this.error = "";
    this.repo = undefined; // undefined: looking, null: not in git
    this.dirty = false;
    this.unpushed = [];
    this.ends = null; // remove: what its space ends, as Herdr's close question lists it
    this.read(cx);
    cx.timer?.every?.(1000, (cx) => {
      if (window()?.visible === false) return;
      if (this.busy) cx.notify();
      else if (props()?.action === "remove") cx.spawn(async (cx) => { await this.look(); cx.notify(); });
      const away = Boolean(this.away());
      // What couldn't be read is read once its machine is back.
      if (this.wasAway && !away && !this.repo && !this.busy) { this.repo = undefined; this.error = ""; this.read(cx); }
      if (this.wasAway !== away) { this.wasAway = away; cx.notify(); }
    });
  }

  // Why the machine this is about can't be reached, or null.
  away() {
    return linkOf(this.on, machines(), shared("machines.link"));
  }

  // Reads what closing the space ends. Not while it is being removed: what was
  // named when that was pressed counts.
  async look() {
    const { id } = this.space() ?? {};
    const ends = id ? await wouldEnd({ space: id }).catch(() => null) : null;
    if (!this.busy) this.ends = ends;
    return ends;
  }

  read(cx) {
    cx.spawn(async (cx) => {
      try {
        if (this.on) {
          let result;
          try { result = await exec("sh", ["-c", 'printf %s "$HOME"'], { on: this.on }); } catch {}
          if (!result || result.code !== 0 || !result.stdout.trim()) result = await exec("powershell.exe", ["-NoProfile", "-Command", "[Console]::Write($HOME)"], { on: this.on });
          if (result.code !== 0 || !result.stdout.trim()) throw new Error("Could not find the remote home folder.");
          this.userHome = result.stdout.trim().replace(/\\/g, "/");
        }
        if (!this.opening && props()?.action !== "remove") this.root = await root(this.userHome);
        this.folder = props()?.folder || place(this.space()) || this.userHome;
        // The repo is set last: Enter does nothing until the warnings it consents to are known.
        const repo = await repoOf(this.folder, this.on);
        if (repo && props().action === "remove") {
          await this.look();
          this.dirty = (await git(repo.top, ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain"], this.on)).out !== "";
          this.unpushed = (await submodules(repo.top, this.on)).unpushed;
        }
        if (repo && this.opening) this.list = await checkouts(repo, this.on);
        this.repo = repo;
        cx.notify();
        // The list (and with it the filter input) only mounts once loading is
        // done, so the keyboard must move there now — a focus call made while
        // loading lands on nothing and the dialog stays keyboard-dead.
        this.handle.focus();
        if (props().action !== "remove") cx.timer.after(100, () => this.input.focus());
        if (props().branch) await this.work(cx);
      } catch (error) { this.repo = null; this.error = said(error); cx.notify(); }
    });
  }

  space() {
    const p = props() ?? {};
    return spaces().find((s) => s.id === p.space) ?? (p.folder ? { folder: p.folder, machine: p.machine ?? null, name: "" } : undefined);
  }

  close() {
    closeOverlay(props().overlay);
  }

  // Leaving while git is at work: it can't be stopped, so what it leaves is said.
  leave() {
    if (this.busy) {
      const remove = props()?.action === "remove", name = remove ? this.called || "the worktree" : this.text.trim();
      notify({ title: `Not waiting for ${name}`, body: remove ? "Open worktree shows whether it is still there." : "Git goes on. Once it is made, it is in Open worktree.", level: "warning" });
    }
    this.close();
  }

  go(cx) {
    if (this.opening || this.busy || !this.repo || this.away()) return;
    cx.spawn(async (cx) => this.work(cx));
  }

  async work(cx) {
    const remove = props()?.action === "remove";
    if (this.busy || !this.repo || (remove && !this.repo.linked)) return;
    this.busy = Date.now();
    this.error = "";
    cx.notify();
    try { this.error = remove ? await this.remove(cx) : await this.create(); }
    catch (error) { this.error = said(error); }
    this.busy = false;
    if (!this.error) this.close();
    cx.notify();
  }

  async create() {
    const branch = this.text.trim();
    if (!branch) return "Type a branch name.";
    const path = `${this.root}/${this.repo.name}/${slug(branch)}`;
    const exists = (await git(this.repo.main, ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`], this.on)).ok;
    const add = exists ? ["worktree", "add", path, branch] : ["worktree", "add", "-b", branch, path, "HEAD"];
    const r = await git(this.repo.top, add, this.on, 600_000);
    if (!r.ok) return r.err || "git worktree add failed.";
    const p = props();
    // Leave spaces unnamed so they follow the checkout folder and nest under the repo.
    run("space.new", { folder: path, machine: this.on ?? "", tab: p.tab, argv: p.argv });
    return "";
  }

  shown() {
    const f = this.text.trim().toLowerCase();
    return (this.list ?? []).filter((c) => !f || `${c.branch ?? ""} ${c.path}`.toLowerCase().includes(f));
  }

  open(c) {
    if (!c) return;
    this.close();
    const s = spaceOf(c.path, this.list, this.on, spaces(), panes());
    if (s) run("space.select", { id: s.id });
    else run("space.new", { folder: c.path, machine: this.on ?? "" });
  }

  async remove(cx) {
    const s = this.space();
    // What the dialog named when it was confirmed, now and before.
    const known = named(this.ends, this.agreed);
    const status = await git(this.repo.top, ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain"], this.on);
    if (!status.ok) return status.err || "git status failed.";
    // git refuses a worktree with submodules unless forced, because their
    // history goes with it. The popup already showed what's at risk; only
    // risk that appeared since it opened gets one more warning.
    const { mods, unpushed } = await submodules(this.repo.top, this.on);
    const changed = (status.out && !this.dirty) || unpushed.some((name) => !this.unpushed.includes(name));
    this.dirty ||= status.out !== "";
    this.unpushed = [...new Set([...this.unpushed, ...unpushed])];
    if (changed) return "It changed since this opened. Remove again to do it anyway.";
    const list = await git(this.repo.main, ["-c", "core.quotePath=false", "worktree", "list", "--porcelain"], this.on);
    if (!list.ok) return list.err || "git worktree list failed.";
    const checkout = list.out.split(/\n\n+/).map((record) => record.split("\n"))
      .find(([path]) => path === `worktree ${this.repo.top}`);
    const lock = checkout?.find((field) => field === "locked" || field.startsWith("locked "));
    if (lock) return lock === "locked" ? "This worktree is locked." : `This worktree is locked: ${lock.slice(7)}`;

    const now = s?.id ? await wouldEnd({ space: s.id }) : null;
    const others = running(now).filter((end) => !known.some((then) => covers(then, end)));
    if (others.length) {
      this.ends = now;
      this.agreed = known;
      return `${others.map((end) => `${end.name} ${doing(end)}`).join(". ")}. Remove again ends ${others.length > 1 ? "them" : "it"} and removes the worktree.`;
    }
    if (s?.id) {
      const tabs = new Set(s.tabs.map((tab) => tab.id));
      this.closingTerminals = new Set(panes().filter((p) => p.terminal && tabs.has(p.tab)).map((p) => p.terminal));
      run("space.close", { id: s.id, confirmed: known });
    }
    // Closing the space queues the kills. Wait for its programs to stop writing.
    const deadline = Date.now() + 10_000;
    while (this.closingTerminals?.size && terminals().some((t) => t.state === "live" && this.closingTerminals.has(t.address))) {
      if (Date.now() >= deadline) return "The space's terminals haven't stopped yet. Remove again to check.";
      await cx.sleep(50);
    }
    const force = this.dirty || mods.length > 0;
    const r = await git(this.repo.main, ["worktree", "remove", ...(force ? ["--force"] : []), this.repo.top], this.on, 600_000);
    if (!r.ok) return r.err || "git worktree remove failed.";
    return "";
  }

  other(cx) {
    this.pick = this.pick === "go" ? "cancel" : "go";
    cx.notify();
  }

  key(e, cx) {
    if (e.key === "escape") { this.leave(); cx.stop_propagation?.(); return; }
    if (this.opening) {
      const n = this.shown().length;
      if (e.key === "enter") this.open(this.shown()[this.at]);
      else if ((e.key === "down" || e.key === "up") && n) {
        this.at = (this.at + (e.key === "down" ? 1 : n - 1)) % n;
        this.scroll?.scroll_to_item?.(this.at);
      } else return;
      cx.stop_propagation();
      return cx.notify();
    }
    if (props()?.action !== "remove") return;
    if (e.key === "enter" || e.key === "space") return this.pick === "go" ? this.go(cx) : this.leave();
    if (e.key === "left" || e.key === "right") { this.pick = e.key === "left" ? "cancel" : "go"; cx.notify(); }
  }

  // The dialog of a name to give (prompt) and of a question (confirm), as every other one here.
  frame(t, title, note = null) {
    return v_flex().id("worktree").track_focus(this.handle).on_key_down((e, cx) => this.key(e, cx))
      .w_full().min_h(0).p(22).bg(t.popover).text_size(14).line_height("20.3px").text_color(t.muted)
      .child(h_flex().flex_none().gap(10).items_center()
        .child(div().flex_1().min_w(0).truncate().text_size(18).line_height("24.3px").font_bold().text_color(t.foreground).child(title))
        .when(Boolean(note), (el) => el.child(div().flex_none().text_size(13).text_color(t.dim).child(note))));
  }

  // What went wrong, or what can't be reached; git can say a lot.
  wrong(t) {
    const words = this.away() ? `${this.on} is offline. This can go on once it is back.` : this.error;
    return words ? [div().id("wt-error").flex_none().mt(10).max_h(120).overflow_y_scroll().text_size(13).text_color(this.away() ? t.muted : t.error ?? t.blocked).child(words)] : [];
  }

  // Of a removal's two pills the dialog holds the keyboard itself, as the close
  // question does; in the list Enter and Escape are the two.
  held(pick) {
    const remove = props()?.action === "remove" && !this.opening;
    return { passive: remove || this.opening, focused: remove && this.pick === pick };
  }

  // The two answers, half the row each. go: the pill that does it, null when only leaving is left.
  answers(t, go) {
    const half = (el) => el.flex_1().min_w(0);
    return h_flex().flex_none().pt(18).gap(6)
      .child(half(pill(t, "wt-cancel", "x", go ? "Cancel" : "Close", () => this.leave(), this.held("cancel"))))
      .when(Boolean(go), (el) => el.child(half(go)));
  }

  renderOpen(t) {
    const r = this.repo;
    const rows = this.shown();
    const all = this.list ?? [];
    const spaceList = spaces();
    const paneList = panes();
    const row = (c, i) => {
      const on = i === this.at;
      const there = spaceOf(c.path, all, this.on, spaceList, paneList);
      const end = (words, ink = t.dim) => div().flex_none().text_size(12.5).text_color(ink).child(words);
      return v_flex().id(`wt-${i}`).flex_none().h(45).px(12).justify_center().rounded(10).cursor_pointer()
        .when(on, (el) => el.bg(t.raised)).when(!on, (el) => el.hover((s) => s.bg(t.hover)))
        .tooltip(c.path).on_click(() => this.open(c))
        .child(h_flex().gap(8).items_center()
          .child(div().flex_1().min_w(0).truncate().text_size(13.5).line_height("18.2px").text_color(t.foreground).child(c.branch ?? "detached"))
          .when(c.main, (el) => el.child(end("main checkout")))
          .when(Boolean(there), (el) => el.child(end("open", t.accent)))
          .when(!there && c.at > 0, (el) => el.child(end(ago(c.at)))))
        .child(div().truncate().text_size(12.5).line_height("16.9px").text_color(t.dim).child(tilde(c.path, this.userHome ?? "")));
    };
    const count = rows.length === all.length ? `${all.length} ${all.length === 1 ? "checkout" : "checkouts"}` : `${rows.length} of ${all.length}`;
    const ready = Boolean(r && this.list);
    return this.frame(t, `Open worktree${r ? ` of ${r.name}` : ""}`, ready ? count : null).h_full()
      .when(r === undefined || (r && this.list === undefined), (el) => el.child(div().flex_none().pt(8).child("Reading worktrees…")))
      .when(r === null && !this.error, (el) => el.child(div().flex_none().pt(8).child(`${this.folder ? tilde(this.folder, this.userHome ?? "") : "This folder"} is not in a git repository.`)))
      .children(this.wrong(t))
      .when(ready, (el) => el
        .child(div().flex_none().pt(10).pb(6).child(finder(t, this.input)))
        .child(div().relative().flex_1().min_h(0)
          .child(v_flex().id("wt-list").size_full().overflow_y_scroll().when(Boolean(this.scroll), (list) => list.track_scroll(this.scroll))
            .children(rows.map(row))
            .when(rows.length === 0, (list) => list.child(nothing(t, "wt-none", { icon: "search", title: "No results", text: `Nothing matches "${this.text.trim()}".`,
              action: pill(t, "wt-clear", "x", "Clear search", (_e, cx) => { this.text = ""; this.at = 0; this.input.set_value(""); this.input.focus(); cx.notify(); }) }))))
          .child(Scrollbar.vertical("wt-list").absolute().inset_0())))
      .when(!ready, (el) => el.child(div().flex_1()))
      .child(this.answers(t, ready ? pill(t, "wt-go", "git-branch", "Open", () => this.open(this.shown()[this.at]), { ...this.held("go"), kind: "main", off: !rows.length || Boolean(this.away()) }) : null));
  }

  render(cx) {
    const t = theme();
    if (this.opening) return this.renderOpen(t);
    const remove = props()?.action === "remove";
    // The space goes first, the worktree after it.
    this.called = this.space()?.name || this.called;
    const r = this.repo;
    const title = remove ? `Remove worktree ${this.called}?` : `New worktree${r ? ` of ${r.name}` : ""}`;
    const detail =
      r === undefined
        ? "Reading the repository…"
        : r === null
          ? `${this.folder ? tilde(this.folder, this.userHome) : "This folder"} is not in a git repository.`
          : remove
            ? !r.linked
              ? "This is the repository's main checkout, not a worktree."
              : `Closes the space and deletes ${tilde(r.top, this.userHome)}. The branch stays.`
            : `A new space on a checkout in ${tilde(this.root, this.userHome)}/${r.name}/. A branch that exists is checked out; a new one starts from here.`;
    const blocked = !r || (remove && !r.linked), ends = running(this.ends);
    const danger = (words) => div().flex_none().pt(8).text_color(t.error ?? t.blocked).child(words);
    // How long is all that is known: git doesn't say how far it is.
    const ran = this.busy ? Date.now() - this.busy : 0, time = ran > QUICK ? ` ${elapsed(ran)}` : "";
    const label = remove ? (this.busy ? `Removing${time}` : "Remove") : this.busy ? `Creating${time}` : "Create";
    return this.frame(t, title).key_context("HerdrWorktree")
      .when(remove, (el) => el.on_action("worktree-other", (_e, cx) => this.other(cx)))
      .when(r !== null || !(this.error || this.away()), (el) => el.child(div().flex_none().pt(8).child(detail)))
      .when(remove && this.dirty, (el) => el.child(danger("It has uncommitted changes: they will be lost.")))
      // A long list scrolls; the two answers stay.
      .when(remove && !blocked && ends.length > 0, (el) => el.child(v_flex().id("wt-ends").flex_none().max_h(150).overflow_y_scroll()
        .children(ends.map((end) => danger(`${end.name}${end.helper ? ", a helper," : ""} ${doing(end)}: it ${end.stays ? "may go on" : "ends"}.`)))))
      .when(remove && this.unpushed.length > 0, (el) => el.child(danger(`Submodule ${this.unpushed.join(", ")} has commits that aren't pushed anywhere: they will be lost.`)))
      .when(!remove && !blocked, (el) => el.child(div().flex_none().pt(10).child(field(t, this.input))))
      .children(this.wrong(t))
      .child(this.answers(t, blocked && r !== undefined ? null : pill(t, "wt-go", remove ? "trash" : "check", label, (_e, cx) => this.go(cx),
        { ...this.held("go"), kind: remove ? "danger" : "main", off: Boolean(this.busy || blocked || this.away()) })));
  }
}
