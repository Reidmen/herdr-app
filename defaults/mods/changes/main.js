// What changed in the focused folder's working tree: a block for each file, its
// lines under it, and a box to commit them all. Read with git, never by itself
// written to: only Commit changes the repository.
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Scrollbar, VirtualListScrollHandle, v_virtual_list } from "gpui-base";
import { spaces, panes, focused, exec, readTextFile, watchFolder, theme, settings, shared, setShared, window, props, machines, notify, run } from "herdr";
import { alpha, pill } from "./button.js";
import { field, nothing } from "./controls.js";
import { inBar, inSight, panelHead, tellWidth } from "./panel-head.js";
import { LOST, STATES, elapsed, linkOf, stateMark } from "./reason.js";

// The panels share data in one VM, but their host tasks belong to separate copies.
const scans = globalThis[Symbol.for("herdr.repoStatus.v2")] ??= new Map();

async function repoStatus(root, on, { after, visiting, urgent, allowInactive }, cx, current) {
  const repo = JSON.stringify([on, root]), now = Date.now();
  for (const [key, scan] of scans) {
    if (scan.pollAt <= now || (!scan.pollAt && scan.task.is_done())) scans.delete(key);
  }
  while (current()) {
    let scan = scans.get(repo);
    const pending = scan && !scan.pollAt && !scan.task.is_done();
    const reusable = scan?.status?.code === 0 && Date.now() < scan.pollAt
      && (scan.started >= after || (!urgent && Date.now() < scan.watchAt));
    if (!reusable && (!pending || (visiting && scan.started !== undefined && scan.started < after))) {
      if (!allowInactive && window()?.active === false) return null;
      const next = {};
      next.task = cx.spawn(async cx => {
        await cx.sleep(25); // Let both listeners for a watch batch join before starting Git.
        if (!allowInactive && window()?.active === false) return;
        next.started = Date.now();
        try {
          next.status = await exec("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"], { cwd: root, on });
        } catch (error) {
          next.error = error;
        } finally {
          const finished = Date.now(), duration = finished - next.started;
          const delay = duration < 500 ? 0 : Math.min(60000, 5 * duration);
          next.watchAt = finished + delay;
          next.pollAt = finished + Math.max(10000, delay);
          if (next.status?.code !== 0 && scans.get(repo) === next) scans.delete(repo);
        }
      });
      scans.set(repo, next);
      scan = next;
    }
    // Resume through our own host task, so another copy's close cannot cancel our follow-up work.
    while (current() && !scan.pollAt && !scan.task.is_done()) await cx.sleep(50);
    if (!current()) return null;
    if (!scan.pollAt) continue; // The scanning copy closed or reloaded.
    return scan;
  }
  return null;
}

function location() {
  const space = spaces().find((s) => s.active), f = focused();
  const pane = f?.pane ? panes().find(p => p.pane === f.pane) : null;
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  return { cwd: pane?.cwd || f?.cwd || space?.folder, on };
}
const key = () => JSON.stringify(location());
// Why the machine the folder is on can't be reached, or null.
const awayOf = (on) => linkOf(on, machines(), shared("machines.link"));
// Hooks can take minutes; a commit that is quick says no time.
const COMMIT = 600000, QUICK = 2000;
// Reads write nothing under .git (no index refresh or lock, no fsmonitor cookie):
// the folder watch would see it, and every refresh would start the next one.
const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "diff.autoRefreshIndex=false"];
const countLines = (text) => text ? text.split("\n").length - Number(text.endsWith("\n")) : 0;
const wideGlyph = /[\p{Ideographic}\p{Emoji_Presentation}\p{Extended_Pictographic}\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\ufe10-\ufe19\ufe30-\ufe6f\uff01-\uff60\uffe0-\uffe6]/gu;

// Keep room for spacing marks and give wide glyphs at least two columns.
function displayColumns(text) {
  let columns = text.length;
  for (const glyph of text.match(wideGlyph) ?? []) {
    if (glyph.length === 1) columns++;
  }
  return columns;
}

// The guide's block: a head of 44, lines of 20 in 11.5 where the terminals' text
// is 14; both follow the person's size.
const HEAD = 44, TEXT = 11.5 / 14, LINE = 1.75;
const charWidth = size => size * 0.6;
// What came and what went. A theme that names the grounds of the two (`added`,
// `removed`) has them in its done and error colors; in another, done may be any
// color, so the terminal's own green and red say it.
const sides = t => (t.added && t.removed ? { in: t.done, out: t.error ?? t.blocked, added: t.added, removed: t.removed }
  : { in: t.ansi2, out: t.ansi1, added: alpha(t.ansi2, 0.16), removed: alpha(t.ansi1, 0.18) });
// So many files open by themselves; the rest wait for a click.
const OPEN = 20;

// Text draws a tab as nothing: pad each to the next 4-column stop.
const untab = (text) => text.replace(/[^\t]*\t/g, (s) => s.slice(0, -1).padEnd((s.length - 1) - (s.length - 1) % 4 + 4));

// Numbers each diff line once, so a frame only draws the rows on screen.
function diffRows(lines) {
  let old = 0, next = 0;
  return lines.map((line) => {
    const match = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(line);
    if (match) { old = +match[1]; next = +match[2]; return { kind: "@", text: line }; }
    const kind = line[0];
    if (kind === "-") return { kind, number: old++, text: untab(line.slice(1)) || " " };
    if (kind === "+") return { kind, number: next++, text: untab(line.slice(1)) || " " };
    if (kind === " ") { old++; return { kind, number: next++, text: untab(line.slice(1)) || " " }; }
    return { kind: "", text: line };
  });
}

// What was typed and not committed yet, by repository: it waits there while the
// person looks at another folder, closes the panel or restarts Herdr.
const DRAFTS = "drafts";
function drafts() {
  try {
    const kept = JSON.parse(localStorage.getItem(DRAFTS) ?? "{}");
    if (kept && typeof kept === "object" && !Array.isArray(kept)) return kept;
  } catch {}
  return {};
}
function keepDraft(repo, text) {
  const { [repo]: before, ...others } = drafts();
  if ((before ?? "") !== text) localStorage.setItem(DRAFTS, JSON.stringify(text ? { ...others, [repo]: text } : others));
}
// How long the panel says that a commit is made.
const COMMITTED = 4000;

const said = (error) => String(error?.message ?? error).trim();

// How much of this panel's foot (the Commit button) notices leave in sight.
function tellFoot({ height }) {
  const px = Math.round(height / settings().zoom), kept = shared("notices.clear") ?? {};
  if (kept.changes !== px) setShared("notices.clear", { ...kept, changes: px });
}

export default class Changes extends View {
  init(_props, cx) {
    this.files = []; this.diffs = new Map(); this.folds = new Map(); this.rows = []; this.longest = 0; this.shift = 0; this.gutterChars = 2;
    this.commits = new Map(); // folder -> when its commit began
    this.failed = new Map(); // repository -> why its last commit failed
    this.committed = null; // { repo, subject }, for a moment
    this.repo = null; // the repository on screen, with its machine
    this.message = ""; this.handle = cx.focus_handle(); this.list = VirtualListScrollHandle?.new?.();
    this.input = InputState.new({ placeholder: "Message" });
    this.input.on("change", (_e, cx) => { this.message = this.input.value(); if (this.repo) keepDraft(this.repo, this.message); cx.notify(); });
    this.input.on("submit", (_e, cx) => this.commit(cx));
    this.input.on("focus", (_e, cx) => { this.typing = true; cx.notify(); });
    this.input.on("blur", (_e, cx) => { this.typing = false; cx.notify(); });
    // Drawn, it reads the folder it is drawn for.
    if (inSight("changes")) this.refresh(cx);
    cx.timer.every(500, cx => { if (this.busySince()) cx.notify(); this.refreshIfDue(cx); });
  }

  // When the commit that runs in the folder on screen began; another folder's holds nothing up here.
  busySince() {
    return this.commits.get(this.context?.key);
  }

  refreshIfDue(cx) {
    const active = window()?.active !== false, context = this.context;
    const refocused = active && this.windowActive === false;
    this.windowActive = active;
    if (!context) return;
    if (this.busySince()) return;
    // Closed, git is left alone; what changed is read at once when it opens.
    if (!inSight("changes")) { context.closed = true; return; }
    if (context.closed) { context.closed = false; context.catchUp = true; }
    // A machine that is back is read at once.
    const away = Boolean(awayOf(context.on));
    if (context.away && !away) context.catchUp = true;
    context.away = away;
    if (away) return;
    if (refocused && (context.dirtyAt || !context.watch)) context.catchUp = true;
    if (!active || this.loading) return;
    const now = Date.now();
    if (context.catchUp || (context.dirtyAt && now >= context.watchAt) || now >= context.pollAt) this.refresh(cx);
  }

  watch(root, context, cx) {
    if (context.on || context.watch?.root === root) return;
    context.watch?.pending?.cancel();
    const watch = { root };
    context.watch = watch;
    cx.spawn(async cx => {
      try {
        while (this.context === context && context.watch === watch) {
          watch.pending = watchFolder(root);
          const paths = await watch.pending;
          if (paths.length && context.watch === watch && this.current(context)) {
            context.dirtyAt = Date.now() + 1;
            this.refreshIfDue(cx);
          }
        }
      } catch {
        if (context.watch === watch) context.watch = null;
      }
    });
  }

  // One visit to a folder: results from an earlier visit to the same folder are stale too.
  current(context) {
    return this.context === context && key() === context.key;
  }

  refresh(cx, force = false) {
    const { cwd, on } = location(), next = key();
    const visiting = next !== this.context?.key;
    if (visiting) {
      this.context?.watch?.pending?.cancel();
      this.context = { key: next, on, dirtyAt: 0 }; this.root = null; this.files = [];
      this.diffs = new Map(); this.folds = new Map(); this.at = null; this.shift = 0; this.lay();
      this.repo = null; this.show(""); this.error = null; this.limited = false;
      this.loading = false;
    }
    // A load left behind in another folder (a slow git, a read that never ends) must not hold this one.
    const context = this.context;
    const now = Date.now();
    if (!cwd) {
      context.catchUp = false;
      context.dirtyAt = 0;
      context.pollAt = now + 10000;
      return;
    }
    if (this.loading || (this.busySince() && !visiting)) return;
    if (force || (context.catchUp && !context.dirtyAt)) context.dirtyAt = now + 1;
    const request = {
      after: visiting ? now + 1 : context.dirtyAt || (context.lastStatus ?? -1) + 1,
      visiting,
      urgent: force || visiting || context.catchUp,
      allowInactive: force || visiting,
    };
    context.catchUp = false;
    context.pollAt = context.watchAt = now + 10000;
    this.loading = true;
    cx.spawn(async (cx) => {
      try {
        const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on });
        if (!this.current(context)) return;
        if (top.code !== 0) { this.root = null; this.files = []; this.lay(); this.error = "Not a git repository"; return; }
        const root = top.stdout.trim(), git = (args) => exec("git", [...READ, ...args], { cwd: root, on });
        this.watch(root, context, cx);
        const scan = await repoStatus(root, on, request, cx, () => this.context === context);
        if (!scan || !this.current(context)) return;
        const { status, started, pollAt, watchAt } = scan;
        context.lastStatus = started;
        context.pollAt = pollAt;
        context.watchAt = watchAt;
        // A failed scan still answers the edit that asked for it: retrying at once would spin.
        if (context.dirtyAt <= started) context.dirtyAt = 0;
        if (scan.error) throw scan.error;
        if (status.code !== 0) throw new Error(status.stderr);
        if (request.urgent && request.after > started) context.catchUp = true;
        const entries = status.stdout.split("\0").filter(Boolean), shown = entries.slice(0, 1000);
        const tracked = shown.some(entry => !entry.startsWith("??"));
        const hasHead = tracked && (await git(["rev-parse", "--verify", "HEAD"])).code === 0;
        const stats = {};
        const results = !tracked ? [] : hasHead ? [await git(["diff", "HEAD", "--numstat", "-z", "--no-renames"])] : [await git(["diff", "--cached", "--numstat", "-z", "--no-renames"]), await git(["diff", "--numstat", "-z", "--no-renames"])];
        for (const result of results) {
          if (result.code !== 0) throw new Error(result.stderr);
          for (const entry of result.stdout.split("\0")) {
            const [a, d, ...parts] = entry.split("\t");
            if (!parts.length) continue;
            const path = parts.join("\t"), old = stats[path] ?? { add: 0, del: 0 };
            stats[path] = { add: old.add + (Number(a) || 0), del: old.del + (Number(d) || 0), binary: a === "-" };
          }
        }
        const files = [];
        for (const entry of shown) {
          const xy = entry.slice(0, 2), path = entry.slice(3), fresh = xy === "??";
          const conflict = xy.includes("U") || xy === "AA" || xy === "DD";
          const s = conflict ? "U" : xy.includes("D") ? "D" : fresh || xy.includes("A") ? "A" : "M";
          const stat = stats[path] ?? { add: 0, del: 0 };
          files.push({ path, status: s, fresh, ...stat });
        }
        if (!this.current(context)) return;
        const repo = JSON.stringify([on ?? null, root]);
        if (repo !== this.repo) { this.repo = repo; this.show(drafts()[repo] ?? ""); }
        this.root = root; this.on = on; this.hasHead = hasHead; this.files = files; this.limited = entries.length > 1000; this.error = null;
        for (const path of this.diffs.keys()) if (!files.some((f) => f.path === path)) this.diffs.delete(path);
        this.lay();
        for (const file of files.filter((f) => this.isOpen(f.path))) {
          await this.preview(file.path, context);
          if (!this.current(context)) return;
        }
      } catch (e) { if (this.current(context)) this.error = said(e); }
      finally {
        if (this.context === context) this.loading = false;
        cx.notify();
      }
    });
  }

  // The message box's text, as this folder has it.
  show(text) {
    if (text === this.message) return;
    this.message = text;
    this.input.set_value(text);
  }

  // Whether a file's lines show: what the person said, else the first ones do.
  isOpen(path) {
    return this.folds.get(path) ?? this.files.findIndex((f) => f.path === path) < OPEN;
  }

  async preview(path, context) {
    try { await this.load(path, context); }
    catch { if (this.current(context)) this.setLines(path, ["Cannot preview this diff (too large or unreadable)"]); }
  }

  async load(path, context) {
    const file = this.files.find((f) => f.path === path), root = this.root, on = this.on;
    if (!file) return;
    let lines;
    if (file.fresh || (!this.hasHead && file.status === "A")) {
      const text = await readTextFile(`${root}/${path}`, { on }).catch(() => null);
      if (text === null) lines = ["Cannot preview this file (binary, too large, or unreadable)"];
      else if (text.includes("\0")) lines = ["Binary file · no text diff"];
      else {
        file.add = countLines(text);
        lines = [`@@ -0,0 +1,${file.add} @@`, ...text.slice(0, 400000).replace(/\n$/, "").split("\n").slice(0, 1500).map(l => `+${l}`)];
      }
    } else {
      const r = await exec("git", [...READ, "diff", ...(this.hasHead ? ["HEAD"] : []), "--no-ext-diff", "--no-textconv", "--no-color", "--", path], { cwd: root, on });
      if (r.code !== 0) throw new Error(r.stderr);
      const all = r.stdout.replace(/\n$/, "").split("\n"), first = all.findIndex((l) => l.startsWith("@@"));
      lines = first < 0 ? [file.binary ? "Binary file changed" : "No text diff available"] : all.slice(first);
    }
    if (this.current(context) && this.isOpen(path)) this.setLines(path, lines.slice(0, 1500).map(line => line.length > 4000 ? line.slice(0, 4000) + "… (line truncated)" : line));
  }

  setLines(path, lines) {
    this.diffs.set(path, diffRows(lines));
    this.lay();
  }

  // Every row of the list, a file's lines under its head.
  lay() {
    this.rows = this.files.flatMap((file) => [{ kind: "file", file }, ...(this.isOpen(file.path) ? this.diffs.get(file.path) ?? [] : [])]);
    const lines = this.rows.filter((row) => row.kind !== "file");
    this.longest = lines.reduce((most, row) => Math.max(most, displayColumns(row.text)), 0);
    this.gutterChars = Math.max(2, String(lines.reduce((most, row) => Math.max(most, row.number ?? 0), 0)).length);
  }

  fold(path, cx) {
    const open = !this.isOpen(path), context = this.context;
    this.folds.set(path, open);
    this.at = path;
    this.lay();
    if (open && !this.diffs.has(path)) cx.spawn(async (cx) => { await this.preview(path, context); cx.notify(); });
    cx.notify();
  }

  // The arrows walk the files, Enter or Space folds one. Esc goes back to the pane
  // the person was in, also from the message.
  key(e, cx) {
    if (e.key === "escape") run("pane.focus", {});
    else if (this.typing || !this.files.length) return;
    else if (e.key === "down" || e.key === "up") {
      const from = this.files.findIndex((f) => f.path === this.at), last = this.files.length - 1;
      this.at = this.files[from < 0 ? 0 : Math.max(0, Math.min(last, from + (e.key === "down" ? 1 : -1)))].path;
      this.list?.scroll_to_item?.(this.rows.findIndex((row) => row.kind === "file" && row.file.path === this.at));
    } else if ((e.key === "enter" || e.key === "space") && this.at) this.fold(this.at, cx);
    else return;
    cx.stop_propagation();
    cx.notify();
  }

  commit(cx) {
    if (!this.root || this.loading || this.context?.key !== key() || this.busySince() || awayOf(this.on)) return;
    // A commit is named first.
    if (!this.message.trim()) { this.input.focus(); return; }
    const root = this.root, on = this.on, repo = this.repo, context = this.context, message = this.message.trim();
    const subject = message.split("\n", 1)[0], folder = root.split("/").pop();
    // The person may have left and come back.
    const here = () => this.context?.key === context.key && key() === context.key;
    this.commits.set(context.key, Date.now()); this.failed.delete(repo); this.committed = null;
    cx.spawn(async (cx) => {
      try {
        for (const args of [["add", "-A"], ["commit", "-m", message]]) {
          const r = await exec("git", args, { cwd: root, on, timeout: COMMIT });
          if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim());
        }
        // What was written meanwhile is the next commit's.
        if ((drafts()[repo] ?? "").trim() === message) keepDraft(repo, "");
        if (this.repo === repo && this.message.trim() === message) this.show("");
        if (here() && inSight("changes")) {
          const done = this.committed = { repo, subject };
          cx.timer.after(COMMITTED, (cx) => { if (this.committed === done) { this.committed = null; cx.notify(); } });
        } else notify({ title: `Committed in ${folder}`, body: subject, level: "success" });
      } catch (e) {
        this.failed.set(repo, `Commit failed: ${said(e)}`);
        // Another folder is on screen by now, or the panel is closed: said where it is seen, with its folder.
        if (!here() || !inSight("changes")) notify({ title: `Commit failed in ${folder}`, body: said(e).split("\n", 1)[0], level: "error" });
      } finally {
        this.commits.delete(context.key);
        if (here()) this.refresh(cx, true);
        cx.notify();
      }
    });
    cx.notify();
  }

  // A line: a bar of its color at the edge, its number, its sign, its text.
  diffRow({ kind, number, text }, t, size, height) {
    const { in: came, out: went, added, removed } = sides(t);
    const [ground, bar] = { "+": [added, came], "-": [removed, went] }[kind] ?? ["#00000000", "#00000000"];
    const quiet = kind === "@" || kind === "";
    return h_flex().w_full().h(height).flex_none().overflow_hidden().items_center().bg(ground)
      .child(div().w(3).h_full().flex_none().bg(bar))
      .child(div().w(Math.max(28, Math.ceil(this.gutterChars * charWidth(size)) + 6)).mr(8).flex_none().text_right().text_color(t.dim).child(number === undefined ? "" : String(number)))
      .child(div().w(14).flex_none().text_color(bar).child(kind === "+" || kind === "-" ? kind : ""))
      // Long lines move under the numbers with a sideways scroll.
      .child(div().flex_1().min_w(0).overflow_hidden().child(div().relative().left(-this.shift).whitespace_nowrap().text_color(quiet ? t.dim : t.foreground).child(text)));
  }

  fileRow({ file }, t, size) {
    const on = file.path === this.at && this.handle.is_focused?.();
    return h_flex().relative().w_full().h(HEAD).flex_none().px(14).gap(8).items_center()
      .child(svg("mods/workspace-chrome/file-text.svg").size(20).flex_none().text_color(t.muted))
      .child(div().flex_1().min_w(0).truncate().text_size(size).text_color(t.foreground).child(file.path))
      .child(h_flex().flex_none().gap(8).text_size(13).font_medium()
        .when(file.add > 0, (e) => e.child(div().text_color(sides(t).in).child(`+${file.add}`)))
        .when(file.del > 0, (e) => e.child(div().text_color(sides(t).out).child(`-${file.del}`))))
      .child(svg(`mods/workspace-chrome/chevron-${this.isOpen(file.path) ? "down" : "right"}.svg`).size(16).flex_none().text_color(t.dim))
      .when(Boolean(on), (e) => e.child(div().absolute().left(3).right(3).top(3).bottom(3).rounded(12).border_2().border_color(t.ring)));
  }

  render(cx) {
    if (key() !== this.context?.key) this.refresh(cx);
    else this.refreshIfDue(cx);
    const t = theme(), { font_size, font_family } = settings(), size = font_size * TEXT, line = Math.round(size * LINE);
    const bare = props()?.bare === true;
    const why = this.error || (this.loading ? null : this.root ? "" : "No folder");
    const away = awayOf(location().on), busy = this.busySince(), ran = busy ? Date.now() - busy : 0;
    const done = this.committed?.repo === this.repo ? this.committed : null, note = this.failed.get(this.repo);
    const none = away ? { icon: STATES[away].icon, title: `${location().on} ${LOST[away]}`, text: "Changes show once it is back." }
      : done ? { icon: STATES.done.icon, tint: t.done, title: "Committed", text: done.subject }
      : why && !["Not a git repository", "No folder"].includes(why) ? { icon: "folder", title: "Not read", text: why }
        : why ? { icon: "folder", title: why, text: "Changes show for a folder that git keeps." }
          : { icon: "mods/changes/changes.svg", title: "No changes", text: "Files edited since the last commit show here." };
    return v_flex().id("changes").size_full().min_h(0).overflow_hidden().bg(t.background).text_color(t.foreground).text_size(13)
      .when(!bare, el => el.rounded(10).border_1().border_color(t.border))
      .when(bare, el => el.on_size_change(tellWidth))
      .track_focus(this.handle).tab_index(0)
      // A click folds a file and leaves the keyboard with the terminal; the message takes it itself.
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_mouse_down("right", (_e, cx) => cx.stop_propagation())
      .on_key_down((e, cx) => this.key(e, cx))
      .when(!bare || !inBar(), el => el.child(panelHead(t, "changes")))
      .child(div().id("changes-area").flex_1().min_h(0).relative()
        .on_scroll_wheel((e, cx) => {
          // What is past the edge at most: a wide list needs no more.
          const most = Math.max(0, (this.longest + 2) * charWidth(size) - ((this.width ?? 300) - 56));
          const next = Math.max(0, Math.min(most, this.shift - e.delta.x));
          if (next !== this.shift) { this.shift = next; cx.notify(); }
        })
        .on_size_change(({ width }) => { this.width = width; })
        .when(this.files.length > 0, el => el.font_family(font_family ?? "JetBrains Mono").text_size(size)
          .child(v_virtual_list("changes-list", this.rows.length, this.rows.map((row) => (row.kind === "file" ? HEAD : line)),
            (i) => (this.rows[i]?.kind === "file" ? `file:${this.rows[i].file.path}` : `line:${i}`),
            (range) => this.rows.slice(range.start, range.end).map((row) => (row.kind === "file" ? this.fileRow(row, t, size) : this.diffRow(row, t, size, line))))
            .size_full().when(Boolean(this.list), (list) => list.track_scroll(this.list))
            .on_item_click((name, cx) => { if (name.startsWith("file:")) this.fold(name.slice(5), cx); }))
          .child(Scrollbar.vertical("changes-list").mode("hover").absolute().inset_0()))
        .when(!this.files.length, el => el.child(why === null && !away ? div().p(24).text_center().text_size(14).text_color(t.muted).child("Loading changes…")
          : nothing(t, "changes-none", none))))
      .when(this.limited, el => el.child(div().flex_none().px(14).py(4).text_size(12.5).text_color(t.dim).child("Showing the first 1,000 changed files")))
      // Always there, so its height is told when it empties too: Herdr's notices keep off it.
      .child(v_flex().id("changes-foot").flex_none().on_size_change(tellFoot)
        .when(Boolean(note), (e) => e.child(div().flex_none().px(14).pb(this.files.length ? 0 : 14).pt(8).text_size(12.5).text_color(t.error ?? t.blocked)
          // A hook can say a lot: the files keep their room.
          .id("changes-note").max_h(120).overflow_y_scroll().child(note)))
        .when(this.files.length > 0, el => el.pt(10).px(14).pb(14).gap(12)
        .when(Boolean(away || this.error), (e) => e.child(h_flex().id("changes-kept").flex_none().gap(8).items_center().text_size(12.5).text_color(t.muted)
          .when(Boolean(away), (line) => line.child(stateMark(t, away))).child(div().min_w(0).truncate().child("last list kept"))))
        // What is left was edited meanwhile: that the commit is made is said beside it.
        .when(Boolean(done), (e) => e.child(h_flex().id("changes-committed").flex_none().child(stateMark(t, "done", { word: "Committed" }))))
        .child(div().id("commit-message").on_mouse_down("left", (_e, cx) => cx.stop_propagation()).child(field(t, this.input)))
        .child(pill(t, "commit", "git-branch", busy ? `Committing${ran > QUICK ? ` ${elapsed(ran)}` : ""}` : "Commit", (_e, cx) => this.commit(cx), { off: Boolean(busy || away) }).w_full())));
  }
}
