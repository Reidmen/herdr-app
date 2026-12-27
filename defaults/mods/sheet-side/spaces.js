// Workspace spaces adapted from Herdr's shipped spaces mod. Worktrees sit under their checkout,
// grouped by machine when more than one is known. After a space's name, the repo
// its first terminal is in now, only where unusual: branch, ahead/behind. Agent state lives in the agents list, not here. Click to
// switch, right-click for its menu, drag to reorder.

import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { agents, terminals, spaces, machines, panes, run, openOverlay, exec, hc, shared, setShared, watchFolder, window, checking, layoutOptions } from "herdr";
import { STATES, age, away, calls, descendants, families, family, linkOf, placeOf, reader, stateMark, tabState } from "./reason.js";
import { pill } from "./button.js";
import { here, machineName } from "./here.js";
import { ListKeys } from "./list-keys.js";
import { machineLabel } from "./machine.js";
import { FIT } from "./menu-panel.js";
import { logIn } from "./login.js";

// Where a space is now: its first terminal's live folder, else where it was made.
// `ps`: panes(), read once by the caller (each read copies every pane).
export function place(s, ps) {
  const tabs = new Set((s.tabs ?? []).map((c) => c.id));
  return ps.find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s.folder;
}

function spaceLocations(sp, ps) {
  const spaceByTab = new Map();
  const cwdBySpace = new Map();
  for (const s of sp) for (const tab of s.tabs ?? []) spaceByTab.set(tab.id, s.id);
  // Pane order decides the first live folder, even for a space with multiple tabs.
  for (const pane of ps) {
    const id = spaceByTab.get(pane.tab);
    if (id && pane.cwd && !cwdBySpace.has(id)) cwdBySpace.set(id, pane.cwd);
  }
  const locations = sp.map(s => {
    const machine = s.machine ?? null;
    const cwd = cwdBySpace.get(s.id) ?? s.folder;
    return { machine, cwd, key: JSON.stringify([machine, cwd]) };
  });
  return { spaceByTab, locations };
}
const RAIL_CELL = 32;
// A space's name and its git tail never shrink below this, so a short one ("api")
// stays readable instead of turning into an ellipsis next to a long branch.
const SIDE_MIN = 48;
// The heights of Flat's rows, as the agents' list has them (agents.js), and about
// that of a machine that needs a hand.
const ROW = 57.5, SHELF = 32, NOTICE = 32;

// Spaces by their most urgent state, a worktree with its checkout; the order the
// person made holds among equals.
export function byState(rows) {
  const groups = [];
  for (const row of rows) {
    if (row.r.tree && groups.length) groups.at(-1).push(row);
    else groups.push([row]);
  }
  const place = group => Math.min(...group.map(({ info }) => (info.top ? placeOf(info.top) : 8)));
  return groups.map((group, i) => ({ group, i, at: place(group) })).sort((a, b) => a.at - b.at || a.i - b.i).flatMap(({ group }) => group);
}

const railCell = (el) => h_flex().flex_none().justify_center().child(el);
const base = (path) => path.replace(/\/+$/, "").split("/").pop();
// A repo's name from its git folder: the folder holding .git, a bare repo's own
// name, or the folder holding a hidden bare repo (<project>/.bare).
const repoName = (common) => {
  if (common.endsWith("/.git")) return base(common.slice(0, -5));
  const own = base(common);
  return own === ".bare" ? base(common.slice(0, -own.length - 1)) : own.replace(/\.git$/, "");
};
// Changes made outside Herdr (an editor's save, a commit in another app): looked
// for this often, in repos the list shows, while the window is in front.
const FALLBACK = 60000;
// Places looked at together (two git runs each). All at once, a few hundred spaces
// run out of the app's open files (256 when started from the Dock on macOS) or
// past a machine core's 16 running execs, and those spaces wait for FALLBACK.
const AT_ONCE = 6;

// Both runs, finished: a place isn't done while one of its runs still holds a slot.
async function both(a, b) {
  const done = await Promise.allSettled([a, b]);
  const failed = done.find((d) => d.status === "rejected");
  if (failed) throw failed.reason;
  return done.map((d) => d.value);
}

export const PALETTE = [
  ["ansi6", "Cyan"], ["ansi3", "Yellow"], ["ansi4", "Blue"],
  ["ansi5", "Magenta"], ["ansi2", "Green"], ["ansi1", "Red"],
];
export const DEFAULT_COLOR = PALETTE[0][0];
// A colored square with the space's first letter, or its leading emoji. Theme colors can be
// too pale under a letter, so color names map to one strong color per hue, light and dark alike.
const STRONG = { ansi6: "#1b8a7e", ansi3: "#c8653a", ansi4: "#3f74d9", ansi5: "#7461e0", ansi2: "#2f8f55", ansi1: "#c24f84" };
const lettersOn = () => layoutOptions().space_marks === "letter";
// The color a space shows: the swatches in its menu use the same one.
export const markFill = (t, color) => lettersOn() && STRONG[color ?? DEFAULT_COLOR] || colorFill(t, color);
const luminance = hex => {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(c => c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const letterMark = (name, fill, size, text) => h_flex().size(size).flex_none().rounded(5).bg(fill)
  .items_center().justify_center().text_size(text).font_bold()
  // White on the strong colors; on a custom color, whichever of white or near-black reads better.
  .text_color(/^#[0-9a-f]{6}$/i.test(fill) && !Object.values(STRONG).includes(fill) && luminance(fill) > 0.18 ? "#1b1b1b" : "#ffffff")
  .child(EMOJI.exec(name)?.[0] ?? ([...name][0]?.toUpperCase() ?? "?"));

const colorFill = (t, color) => typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color)
  ? color : t[color ?? DEFAULT_COLOR] ?? t[DEFAULT_COLOR];

// Keep the whole leading emoji in the avatar (same rule in spaces and picker).
// Newer pictographs such as 🖥 may be drawn as emoji without VS16. A trailing
// selector, modifier or joiner can signal that we matched only part of a glyph.
const EMOJI = /^(?:[#*0-9]\uFE0F?\u20E3|\p{Regional_Indicator}{2}|(?:\p{Emoji_Presentation}|(?=[\u{1F000}-\u{1FFFF}])\p{Extended_Pictographic}|\p{Extended_Pictographic}(?=\uFE0F)|\p{Emoji_Modifier_Base}(?=\p{Emoji_Modifier}))\uFE0F?[\p{Emoji_Modifier}\u{E0020}-\u{E007F}]*(?:\u200D\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?)*)(?![\p{Grapheme_Extend}\p{Emoji_Modifier}\u200D])/u;

// A space speaks up only when something in it needs you or finished.
function spaceState(space) {
  const tabs = new Set(space.tabs.map(tab => tab.id));
  const addresses = panes().filter(p => tabs.has(p.tab) && p.terminal).map(p => p.terminal);
  const all = terminals();
  const state = tabState(reader(agents(), all, machines(), shared("machines.link"), Date.now()), all, addresses);
  return calls(state) || state === "done" ? state : null;
}

export async function coreMachines() {
  const result = await hc(["machine", "ls", "--json"]);
  return result.code === 0 ? (JSON.parse(result.stdout).machines ?? []).filter(m => !m.temporary) : null;
}

export class SpaceList {
  // `active`: whether this copy is the one drawing spaces, so it alone asks git and the core.
  constructor(cx, persist, active = () => true) {
    this.persist = persist;
    // The keyboard's place in the list; Flat's Spaces shelf is a part of the agents' list.
    this.keys = new ListKeys(cx);
    this.git = {}; // location key -> { name, branch, ahead, behind, repo, linked }, null: not a repo
    this.checked = {}; // location key -> when it was last looked at
    this.unsure = new Set(); // locations git couldn't answer for (a machine away)
    this.pending = new Set(); // locations to look at next
    this.busy = {}; // pane -> an agent working or a program in front of its shell
    this.ready = {}; // machine -> its layout was readable at the last look
    this.at = {}; // space -> its location key at the last look
    this.watching = new Map(); // local repos' pending folder watches
    // Spaces made while this runs wait (at most a moment) for their git, so a
    // worktree appears under its repo instead of jumping there.
    this.shown = new Set(spaces().map((s) => s.id));
    this.born = {};
    this.pressed = null;
    this.over = null;
    this.activeAt = -1; // the active space's place among the list's children (headers and rows), -1 when not drawn
    this.machines = [];
    this.machinesLoaded = false;
    try {
      this.reconnecting = JSON.parse(localStorage.getItem("machines.reconnecting") ?? "{}");
      if (!this.reconnecting || typeof this.reconnecting !== "object" || Array.isArray(this.reconnecting)) this.reconnecting = {};
      for (const state of Object.values(this.reconnecting)) state.busy = false;
    } catch { this.reconnecting = {}; }
    try { this.folded = new Set(JSON.parse(localStorage.getItem("machines.folded") ?? "[]")); } catch { this.folded = new Set(); }
    if (checking()) return;
    if (active()) this.refreshMachines(cx);
    cx.timer.every(15000, cx => { if (window()?.visible && active()) this.refreshMachines(cx); });
    // Refresh only when the refs could have changed (see `due`).
    cx.timer.every(250, cx => { if (window()?.visible && active()) this.checkNew(cx); });
  }

  save(key, value) {
    if (this.persist) localStorage.setItem(key, JSON.stringify(value));
  }

  checkNew(cx) {
    const now = Date.now();
    const sp = spaces(), ms = machines();
    for (const s of sp) if (!this.shown.has(s.id)) this.born[s.id] ??= now;
    const due = this.due(now, sp, panes(), ms);
    if (due.size) this.refreshGit(due, cx);
    if (sp.some((s) => !this.shown.has(s.id)) || this.orderingDue(now, ms)) cx.notify();
  }

  // Places whose git could have changed: new ones (a new space, a cd), where a
  // command or an agent's turn just ended (a checkout, a commit, edits), those on
  // a machine that is back, and repos in view whose fallback is due.
  due(now, sp, ps, ms) {
    // Moved there: what it knew of that place may be old.
    const { spaceByTab, locations } = spaceLocations(sp, ps);
    const at = Object.fromEntries(sp.map((s, i) => [s.id, locations[i].key]));
    const placeByKey = new Map();
    for (const loc of locations) if (loc.cwd) placeByKey.set(loc.key, loc.machine);
    const keys = new Set(placeByKey.keys());
    for (const k of Object.keys(this.git)) if (!keys.has(k)) {
      delete this.git[k];
      delete this.checked[k];
      this.unsure.delete(k);
    }
    const repos = new Set(Object.values(this.git).filter(Boolean).map((g) => g.repo));
    for (const [repo, pending] of this.watching) if (!repos.has(JSON.stringify([null, repo]))) {
      this.watching.delete(repo);
      pending.cancel();
    }
    const due = new Set([...keys].filter((k) => !(k in this.git)));
    for (const [id, k] of Object.entries(at)) if (this.at[id] && this.at[id] !== k && keys.has(k)) due.add(k);
    this.at = at;
    const busy = {};
    for (const p of ps) {
      const space = spaceByTab.get(p.tab);
      if (!p.terminal || !space) continue;
      busy[p.pane] = p.status === "working" || !(p.program?.shell || p.program?.agent);
      if (this.busy[p.pane] && !busy[p.pane]) this.sameRepo(at[space], keys).forEach((k) => due.add(k));
    }
    this.busy = busy;
    const returned = new Set();
    for (const m of ms) {
      const ready = m.layout === "ready";
      if (ready && this.ready[m.name] === false) returned.add(m.name);
      this.ready[m.name] = ready;
    }
    const active = window()?.active;
    for (const [key, machine] of placeByKey) {
      if (returned.has(machine)) due.add(key);
      if (active && (this.git[key] || this.unsure.has(key)) && !this.folded.has(machine)
        && now - (this.checked[key] ?? 0) > FALLBACK) due.add(key);
    }
    return due;
  }

  // `key` and the other places in its repo (a commit there moves their ahead/behind).
  sameRepo(key, keys) {
    const repo = this.git[key]?.repo;
    return [key, ...(repo ? [...keys].filter((k) => this.git[k]?.repo === repo) : [])];
  }

  refreshMachines(cx) {
    cx.spawn(async cx => {
      try {
        const known = await coreMachines();
        if (known) {
          this.machines = known;
          this.machinesLoaded = true;
          // Another version may have re-paired the machine while this store was inactive.
          let repaired = false;
          for (const machine of known) {
            if (machine.state !== "connected" || !Object.hasOwn(this.reconnecting, machine.name)) continue;
            if (this.reconnecting[machine.name].busy) continue;
            delete this.reconnecting[machine.name];
            repaired = true;
          }
          if (repaired) this.save("machines.reconnecting", this.reconnecting);
        }
      } catch {}
      cx.notify();
    });
  }

  rebuilt(machine) {
    return machine?.state === "unreachable" && /^a different core answers there \("[^"]+"\)$/.test(machine.why ?? "");
  }

  reconnect(machine, cx) {
    const name = machine.name;
    if (this.reconnecting[name]?.busy) return;
    const state = this.reconnecting[name] ??= { machine, removed: false };
    state.busy = true;
    state.error = null;
    this.save("machines.reconnecting", this.reconnecting);
    cx.notify();
    cx.spawn(async cx => {
      try {
        const ask = async args => {
          const r = await hc([...args, "--json"]);
          if (r.code !== 0) {
            let error;
            try { error = JSON.parse(r.stdout || r.stderr).error?.message; } catch {}
            throw new Error(error || r.stderr || r.stdout || "Couldn't connect.");
          }
        };
        if (!state.removed) {
          await ask(["machine", "rm", name]);
          state.removed = true;
          this.save("machines.reconnecting", this.reconnecting);
        }
        const args = ["machine", "add"];
        if (machine.via) args.push("--via", machine.target);
        else args.push(machine.target);
        args.push("--name", name);
        if (machine.session) args.push("--session", machine.session);
        if (machine.temporary) args.push("--temp");
        await ask(args);
        this.folded.delete(name);
        this.save("machines.folded", [...this.folded]);
        delete this.reconnecting[name];
      } catch (e) {
        state.error = String(e.message ?? e);
        state.busy = false;
      }
      this.save("machines.reconnecting", this.reconnecting);
      this.refreshMachines(cx);
      cx.notify();
    });
  }

  // One look at a time, each place once however often it was asked for meanwhile.
  refreshGit(keys, cx) {
    for (const k of keys) this.pending.add(k);
    if (this.refreshing) return;
    this.refreshing = true;
    cx.spawn(async (cx) => {
      while (this.pending.size) {
        const keys = [...this.pending];
        this.pending.clear();
        let next = 0;
        await Promise.all(Array.from({ length: Math.min(AT_ONCE, keys.length) }, async () => {
          while (next < keys.length) await this.check(keys[next++], cx);
        }));
      }
      this.refreshing = false;
      cx.notify();
    });
  }

  // One place's git: branch, ahead/behind, its repo.
  async check(key, cx) {
    const [on, cwd] = JSON.parse(key);
    this.checked[key] = Date.now();
    this.unsure.delete(key);
    try {
      // Ref-only reads avoid scanning the worktree or waking its index watch.
      // Two reads: a folder name may itself contain a newline.
      const [r, common] = await both(
        exec("git", ["rev-parse", "--path-format=absolute", "--show-toplevel"], { cwd, on }),
        exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd, on }),
      );
      if (r.code !== 0 || common.code !== 0) {
        // Only git's own "no" is remembered as no repo; anything else is asked again.
        if (!/not a git repository/i.test(r.code !== 0 ? r.stderr : common.stderr)) {
          this.unsure.add(key);
          this.git[key] ??= null;
        } else this.git[key] = null;
        return;
      }
      // The repo's own .git folder names it; a worktree's top differs from it.
      const top = r.stdout.replace(/\n$/, ""), repo = common.stdout.replace(/\n$/, "");
      const [branch, counts] = await both(
        exec("git", ["symbolic-ref", "-q", "HEAD"], { cwd, on }),
        exec("git", ["rev-list", "--left-right", "--count", "HEAD...@{upstream}"], { cwd, on }),
      );
      const name = repoName(repo);
      const [ahead, behind] = counts.code === 0 ? counts.stdout.trim().split(/\s+/).map(Number) : [0, 0];
      const info = { name, branch: branch.code === 0 ? branch.stdout.trim().replace(/^refs\/heads\//, "") : "(detached)", ahead, behind, repo: JSON.stringify([on, repo]), linked: repo !== `${top}/.git` };
      this.git[key] = info;
      if (!on) this.watch(repo, cx);
    } catch {
      // Couldn't ask (the machine is away): keep what it showed, look again later.
      this.git[key] ??= null;
      this.unsure.add(key);
    }
  }

  watch(repo, cx) {
    if (this.watching.has(repo)) return;
    const pending = watchFolder(repo);
    this.watching.set(repo, pending);
    cx.spawn(async (cx) => {
      let current = pending;
      try {
        for (;;) {
          await current;
          if (this.watching.get(repo) !== current) return;
          const mine = JSON.stringify([null, repo]);
          const keys = Object.keys(this.git).filter((k) => this.git[k]?.repo === mine);
          if (!keys.length) break;
          this.refreshGit(keys, cx);
          current = watchFolder(repo);
          this.watching.set(repo, current);
        }
      } catch {}
      if (this.watching.get(repo) === current) this.watching.delete(repo);
    });
  }

  // What git said of a space's folder: "main", "linked", null outside git; nothing until it answered.
  checkout(w) {
    const info = this.git[JSON.stringify([w.machine ?? null, place(w, panes())])];
    return info ? (info.linked ? "linked" : "main") : info;
  }

  menu(w, at) {
    openOverlay({ mod: "sheet-side", kind: "popup", width: FIT, ...(at ? { at } : {}), props: { menu: "space", space: w.id, git: this.checkout(w) } });
  }

  orderingDue(now, ms) {
    return this.ordering && now - this.ordering.at >= 1000
      && this.ordering.machines.every(name => ms.some(m => m.name === name && m.layout === "ready"));
  }

  // Spaces in order, each worktree space moved under its main checkout's.
  ordered(sp, ms) {
    const { locations } = spaceLocations(sp, panes());
    const now = Date.now();
    const list = sp.map((w, i) => {
      const key = locations[i].key;
      if (!this.shown.has(w.id) && (key in this.git || now - (this.born[w.id] ??= now) > 1500))
        this.shown.add(w.id);
      return { w, i, g: this.git[key] ?? null };
    });
    const mains = new Set(list.filter((r) => r.g && !r.g.linked).map((r) => r.g.repo));
    const nested = (r) => r.g?.linked && mains.has(r.g.repo);
    const worktrees = new Map();
    for (const r of list) {
      if (!nested(r)) continue;
      if (!worktrees.has(r.g.repo)) worktrees.set(r.g.repo, []);
      worktrees.get(r.g.repo).push({ ...r, tree: true });
    }
    const out = [];
    const placed = new Set(); // repos whose worktrees are listed (under the first of its spaces)
    for (const r of list) {
      if (nested(r)) continue;
      out.push({ ...r, tree: false });
      if (!r.g || r.g.linked || placed.has(r.g.repo)) continue;
      placed.add(r.g.repo);
      for (const k of worktrees.get(r.g.repo) ?? []) out.push(k);
    }
    // Simulate the batch so later indexes include earlier moves. An attempted
    // write can lose a sync conflict: allow the echo to settle before retrying.
    const order = sp.map(w => w.id);
    const target = out.map(r => r.w.id);
    const key = JSON.stringify([order, target, ms]);
    if (order.every((id, i) => id === target[i])) {
      this.ordering = null;
    } else if (this.ordering?.key !== key || this.orderingDue(now, ms)) {
      const moved = new Set();
      this.ordering = { key, at: Date.now(), machines: [] };
      for (let i = 0; i < out.length; i++) {
        const from = order.indexOf(out[i].w.id);
        if (from === i) continue;
        run("space.move", { id: out[i].w.id, index: i + 1 });
        moved.add(out[i].w.machine ?? null);
        order.splice(i, 0, order.splice(from, 1)[0]);
      }
      this.ordering.machines = [...moved];
    }
    return out.filter(r => this.shown.has(r.w.id));
  }

  // The rows, under a header per machine once one isn't this computer.
  // `notices`: only the headers of machines that need a hand, as Flat shows them.
  // A machine gets one mark there: its glyph, and a word when it isn't connected.
  grouped(t, collapsed, sp, ms, colors, notices = false) {
    const rows = this.ordered(sp, ms);
    const fromIndex = this.pressed === null ? -1 : sp.findIndex(s => s.id === this.pressed);
    const draw = r => {
      const fill = markFill(t, colors[r.w.id]);
      return collapsed ? this.compact(r, t, fill) : this.row(r, t, fill, fromIndex, sp);
    };
    // Where the active space's row lands among the children this returns: the list scrolls by its direct
    // children, and machine headers, login notes and loading rows count too.
    this.activeAt = -1;
    let before = 0;
    const remote = [...new Set([...rows.map(r => r.w.machine).filter(Boolean), ...this.machines.map(m => m.name), ...Object.keys(this.reconnecting)])].sort();
    const loading = m => {
      const layout = ms.find(k => k.name === m)?.layout;
      return layout === "loading" || (!layout && this.machines.some(k => k.name === m && k.state === "connected"))
        || sp.some(s => (s.machine ?? null) === m && !this.shown.has(s.id));
    };
    const loadingRow = m => h_flex().id(`machine-loading-${m ?? "local"}`).h(28).flex_none().px(collapsed ? 0 : 8).items_center().when(collapsed, el => el.justify_center()).text_size(12).text_color(t.dim).child(collapsed ? "…" : "Loading…");
    if (!remote.length) {
      if (notices) return [];
      if (loading(null) && !rows.length) return [loadingRow(null)];
      this.activeAt = rows.findIndex(r => r.w.active);
      return rows.map(draw);
    }
    const machineNames = [null, ...remote];
    return machineNames.flatMap((m) => {
      const mine = rows.filter((r) => (r.w.machine ?? null) === m);
      const repair = this.reconnecting[m];
      const machine = this.machines.find(k => k.name === m) ?? repair?.machine;
      // The one answer every surface reads (reason.js); this list is asked for less often.
      const link = m ? linkOf(m, ms, shared("machines.link")) : null;
      const ready = ms.some(slot => slot.name === m && slot.layout === "ready");
      const connected = !m || (!link && (ready || machine?.state === "connected"));
      const word = link ? STATES[link].word : (machine?.state ?? "asleep").replace(/_/g, " ");
      const rebuilt = this.rebuilt(machine) || !!repair;
      const login = machine?.state === "needs_login";
      const folded = this.folded.has(m);
      const icon = svg("mods/workspace-chrome/monitor.svg").size(16).flex_none();
      const badge = div().absolute().right(-3).bottom(-2).size(6).rounded(3).border_1().border_color(t.chrome).bg(connected ? t.ansi2 : t.dim);
      const fold = cx => {
        if (collapsed && login) { logIn(m); return; }
        folded ? this.folded.delete(m) : this.folded.add(m);
        this.save("machines.folded", [...this.folded]);
        cx.notify();
      };
      // Flat's rows, a notice and Settings say why a machine is away. That its agents
      // stop with the connection is said nowhere else.
      if (notices) return connected && m && machine?.keeps_running_after_logout === false ? [this.stops(t, m)] : [];
      const troubled = Boolean(m) && (!connected || Boolean(login) || machine?.keeps_running_after_logout === false);
      // Only what is drawn is a stop for the keyboard.
      const stop = (el, item, corner) => this.keys.reach(t, el, item, corner);
      const head = stop(h_flex().id(`machine-${m ?? "local"}`).rounded(6), { id: `machine ${m ?? ""}`, press: fold, open: collapsed ? undefined : !folded }, 6).h(26).flex_none().px(collapsed ? 0 : 8).gap(7).items_center().text_size(11).text_color(t.dim)
        .accessibility_label(machineName(m))
        .when(collapsed, el => el.mt(4).w(RAIL_CELL).justify_center().rounded(6).tooltip(login ? `${m} · ${STATES.refused.word}. Click to log in.` : m ? `${m} · ${connected ? "connected" : word}` : here()))
        .cursor_pointer().hover(s => s.bg(t.hover))
        .on_click((_e, cx) => fold(cx))
        .when(machine?.keeps_running_after_logout === false, el => el.child(div().id(`machine-logout-${m}`)
          .flex_none().text_color(t.blocked)
          .accessibility_label("Agents stop when you disconnect").tooltip("Agents stop when you disconnect. Click for the fix.")
          .on_click((_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "machine-add", kind: "dialog", width: 620, modal: true, props: { tab: "ssh" } }); }).child(svg("mods/workspace-chrome/alert-triangle.svg").size(16))))
        .when(!collapsed, el => el.child(icon))
        // A server glyph isn't guessed by itself: on the rail another machine is its name.
        .when(collapsed, el => el.child(div().relative().flex_none().child(m ? div().max_w(RAIL_CELL - 8).truncate().text_size(10).child(m) : icon)
          .when(Boolean(m), el => el.child(badge))))
        .when(!collapsed, el => el.child(machineLabel(m).flex_1())
          .when(Boolean(machine?.shadows_network), el => el.child(div().px(4).rounded(3).bg(t.raised).child("SSH")))
          .when(!connected && !rebuilt, el => el.child(login ? stateMark(t, "refused") : div().flex_none().child(word)))
          .when(rebuilt, el => el.child(h_flex().flex_none().gap(3).items_center()
            .child(div().max_w(140).truncate().child(repair?.error || "rebuilt ·"))
            .child(div().id(`machine-connect-${m}`).text_color(repair?.error ? t.blocked : t.muted)
              .hover(s => s.text_color(t.foreground))
              .tooltip(repair?.error || "This machine was rebuilt or replaced. Click to connect to the new one.")
              .on_click((_e, cx) => { cx.stop_propagation(); this.reconnect(machine, cx); })
              .child(repair?.busy ? "Connecting…" : "Connect"))))
          .when(connected, el => el.child(div().id(`machine-add-${m ?? "local"}`).flex_none().px(4).rounded(4).hover(s => s.bg(t.hover).text_color(t.foreground))
            .accessibility_label(`New space on ${machineName(m)}`).tooltip(`New space on ${machineName(m)}`)
            .on_click((_e, cx) => { cx.stop_propagation(); run("space.new", { machine: m ?? "" }); }).child(svg("mods/workspace-chrome/plus.svg").size(16))))
          .child(div().size(6).rounded(3).flex_none().bg(connected ? t.ansi2 : t.dim))
            .child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(16).flex_none()));
      const add = () => run("space.new", { machine: m ?? "" });
      const vacant = !folded && !mine.length && !loading(m);
      const empty = (vacant ? this.keys.reach.bind(this.keys) : (_t, el) => el)(t, h_flex().id(`machine-new-${m ?? "local"}`).rounded(7), { id: `new ${m ?? ""}`, press: add }, 7).h(28).flex_none().px(collapsed ? 0 : 8).gap(7).items_center()
        .text_size(12).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
        .on_click(add)
        .accessibility_label(`New space on ${machineName(m)}`)
        .when(collapsed, el => el.w(RAIL_CELL).rounded(6).justify_center().tooltip(`New space on ${machineName(m)}`)
          .child(h_flex().size(22).rounded(5).border_1().border_color(t.dim).items_center().justify_center()
            .child(svg("mods/workspace-chrome/plus.svg").size(16))))
        .when(!collapsed, el => el.child(svg("mods/workspace-chrome/plus.svg").size(16)).child("New space there"));
      if (!collapsed && rebuilt) { before += 1; return [head]; }
      const cell = collapsed ? railCell : (el) => el;
      const guidance = !collapsed && login ? [h_flex().px(8).pt(2).pb(6).flex_none().justify_end()
        .child(pill(t, `machine-login-${m}`, "key-round", "Log in", (_e, cx) => { cx.stop_propagation(); logIn(m); }, { small: true }))] : [];
      const items = [cell(head), ...guidance, ...(folded ? [] : mine.length ? mine.map(draw) : [loading(m) ? loadingRow(m) : cell(empty)])];
      const first = folded ? -1 : mine.findIndex(r => r.w.active);
      if (first >= 0) this.activeAt = before + 1 + guidance.length + first;
      before += items.length;
      return items;
    });
  }

  // Flat's one line about a machine that is well: its agents end with the
  // connection. It is drawn as a shelf is, and leads to the fix.
  stops(t, m) {
    const said = "Agents stop when you disconnect";
    const fix = () => openOverlay({ mod: "machine-add", kind: "dialog", width: 620, modal: true, props: { tab: "ssh" } });
    return this.keys.reach(t, h_flex().id(`machine-logout-${m}`).rounded(10), { id: `machine ${m}`, press: fix }).h(NOTICE).flex_none().px(12).gap(10).items_center()
      .text_size(13).text_color(t.dim).cursor_pointer().hover(s => s.bg(t.hover)).role("button")
      .accessibility_label(`${m}: ${said}`).tooltip(`${m}: ${said}. Click for the fix.`).on_click(fix)
      .child(svg("mods/workspace-chrome/alert-triangle.svg").size(16).flex_none().text_color(t.blocked))
      .child(h_flex().flex_1().min_w(0).gap(4).child(div().min_w(0).truncate().child(m)).child(div().flex_none().child("agents stop on disconnect")));
  }

  // Only what's unusual, after the name: "herdr \u00b7 spike \u21912 \u21931". The repo or
  // branch goes when the name already says it (a worktree is named after its branch),
  // and master/main go: nearly every space is on one. When the row is full, it
  // and the name both start from their text's width and give way in proportion.
  gitTail(g, tree, name, t) {
    const raw = g.branch ?? "detached";
    const fullName = name.toLowerCase();
    const emoji = EMOJI.exec(name)?.[0];
    const label = emoji ? name.slice(emoji.length).trim().toLowerCase() : fullName;
    const same = (a) => {
      const text = a.toLowerCase();
      return text === fullName || text === label;
    };
    const branch = same(raw) || raw === "master" || raw === "main" ? "" : raw;
    const repo = tree || same(g.name) ? "" : g.name;
    const where = [repo, branch].filter(Boolean).join(" \u00b7 ");
    return h_flex()
      .flex_auto()
      .min_w(where ? SIDE_MIN : 0)
      .gap(5)
      .justify_end()
      .items_center()
      .text_size(11.5)
      .text_color(t.dim)
      .when(Boolean(where), (el) => el.child(div().min_w(0).max_w(110).truncate().tooltip(where).child(where)))
      .when(g.ahead > 0, (el) => el.child(div().flex_none().child(`\u2191${g.ahead}`)))
      .when(g.behind > 0, (el) => el.child(div().flex_none().child(`\u2193${g.behind}`)));
  }

  row({ w, i, g, tree }, t, fill, fromIndex, sp) {
    const on = w.active;
    const emoji = EMOJI.exec(w.name)?.[0];
    const letters = lettersOn();
    return this.handles(v_flex()
      .relative()
      .id(`space-${w.id}`)
      .px(8)
      .h(tree ? 28 : 30)
      .flex_none()
      .justify_center()
      .rounded(7)
      .when(on, (el) => el.bg(t.selected))
      .when(!on, (el) => el.hover((s) => s.bg(t.hover))), t, w, i, fromIndex, sp)
      .child(
        h_flex()
          .gap(9)
          .items_center()
          .when(Boolean(tree), el => el.pl(22).child(svg("mods/workspace-chrome/git-branch.svg").size(16).flex_none().text_color(t.dim)))
          .when(!tree && letters, el => el.child(letterMark(w.name, fill, 18, 10.5)))
          .when(!tree && !letters, el => el.child(h_flex().w(15).flex_none().items_center().justify_center()
            .child(emoji ? div().text_size(13).child(emoji) : div().size(9).rounded(3).bg(fill))))
          .child(div().flex_initial().min_w(SIDE_MIN).truncate().text_color(on ? t.foreground : t.muted).child(emoji && !tree ? w.name.slice(emoji.length).trimStart() : w.name))
          .child(g ? this.gitTail(g, tree, w.name, t) : div().flex_1()),
      );
  }

  // A space row's clicks: select it, drag it to reorder, right-click for its menu.
  handles(el, t, w, i, fromIndex, sp, reach = {}) {
    const go = () => run("space.select", { id: w.id });
    return this.keys.reach(t, el, { id: `space ${w.id}`, press: go, menu: at => this.menu(w, at), ...reach }, reach.show ? 10 : 7)
      .when(this.pressed === w.id && this.over !== w.id, (el) => el.opacity(0.5))
      .when(this.pressed !== null && this.over === w.id && this.pressed !== w.id, (el) => el.child(
        div().absolute().left(0).right(0).h(2).bg(t.accent)
          .when(fromIndex < i, line => line.bottom(0))
          .when(fromIndex > i, line => line.top(0)),
      ))
      .on_mouse_down("left", () => {
        this.pressed = w.id;
        this.over = w.id;
      })
      .on_mouse_move((_e, cx) => {
        if (this.pressed === null) return;
        const source = sp.find(s => s.id === this.pressed);
        const over = source && (source.machine ?? null) === (w.machine ?? null) ? w.id : null;
        if (this.over !== over) {
          this.over = over;
          cx.notify();
        }
      })
      .on_mouse_up("left", (_e, cx) => {
        const from = this.pressed;
        const over = this.over;
        this.pressed = null;
        this.over = null;
        if (from !== null && over === w.id && from !== w.id) {
          const index = spaces().findIndex(s => s.id === w.id);
          if (index !== -1) run("space.move", { id: from, index: index + 1 });
        }
        cx.notify();
      })
      // A press that ends on another row is a drag, never a click.
      .on_click(go)
      .on_mouse_down("right", () => this.menu(w));
  }

  // What a space says in Flat: the state that matters most among its terminals,
  // and how many work, finished or are plain shells.
  summary(w, look, found, ps) {
    const tabs = new Set(w.tabs.map(tab => tab.id));
    const seen = ps.filter(p => tabs.has(p.tab) && p.terminal)
      .map(p => family(look, [p.terminal, ...descendants(found, p.terminal)]));
    const states = seen.map(s => s.state).filter(Boolean);
    const news = states.filter(s => calls(s) || away(s) || s === "done" || s === "working");
    const top = news.reduce((top, s) => (!top || placeOf(s) < placeOf(top) ? s : top), null);
    const count = state => states.filter(s => s === state).length;
    return { top, working: count("working"), done: count("done"), shells: seen.length - states.length,
      agents: states.length, since: Math.max(0, ...seen.filter(s => s.state).map(s => s.since ?? 0)) };
  }

  // Flat's row: folder, name and state; the machine, branch and one count under them.
  flatRow({ w, i, g, tree }, t, info, fill, now, fromIndex, sp, reach) {
    const on = w.active;
    const meta = on ? t.muted : t.dim;
    const quiet = !info.top;
    const glyph = (icon, ink = meta) => svg(icon).size(16).flex_none().text_color(ink);
    const word = info.top === "working" && info.working > 1 ? `${info.working} Working` : undefined;
    const right = info.top ? stateMark(t, info.top, word ? { word } : {})
      : info.since ? div().flex_none().text_size(13).text_color(meta).child(age(now - info.since)) : null;
    // One count, for what the word on the right doesn't already say.
    const [icon, many] = [
      [STATES.working.icon, info.top === "working" ? 0 : info.working],
      [STATES.done.icon, info.top === "done" ? 0 : info.done],
      ["icons/shell.svg", info.shells],
    ].find(([, n]) => n > 0) ?? [null, 0];
    return this.handles(v_flex().relative().id(`space-${w.id}`).flex_none().when(Boolean(reach?.tall), el => el.min_h(reach.tall)).px(12).py(9).gap(2).rounded(10).cursor_pointer()
      .when(Boolean(tree), el => el.pl(26))
      // The agent on screen has the ground; its space only the bright words.
      .hover(s => s.bg(t.hover)).tooltip([w.name, machineName(w.machine), g?.branch].filter(Boolean).join(" · ")), t, w, i, fromIndex, sp, reach)
      .child(h_flex().h(20).gap(10).items_center()
        .child(h_flex().w(20).flex_none().justify_center().child(lettersOn() ? letterMark(w.name, fill, 18, 10.5)
          : glyph(`mods/workspace-chrome/${tree ? "git-branch" : "folder"}.svg`, quiet ? meta : t.foreground)))
        .child(div().flex_1().min_w(0).truncate().text_size(14).when(!quiet, el => el.font_medium())
          .text_color(quiet && !on ? t.muted : t.foreground).child(w.name))
        .when(Boolean(right), el => el.child(right)))
      .child(h_flex().h(17).pl(30).items_center().min_w(0).text_size(13).text_color(meta)
        // Which machine it is isn't known, so every one is drawn as a computer.
        .child(glyph("mods/workspace-chrome/monitor.svg").mr(5))
        .child(machineLabel(w.machine).mr(10))
        .when(Boolean(g), el => el.child(glyph("mods/workspace-chrome/git-branch.svg").mr(5))
          // The machine's name gives way to it, as in an agent's row.
          .child(div().flex_none().max_w(96).truncate().child(g.branch)))
        .child(div().flex_1())
        .when(many > 0, el => el.child(h_flex().flex_none().ml(8).gap(5).items_center().child(glyph(icon)).child(String(many)))));
  }

  // Flat's Spaces shelf, and what is under it while open: every space, what
  // matters most first, and those without an agent behind one more fold. Any
  // machine that needs a hand follows, open or closed. list: the agents' list it
  // is a part of. Rows come with their height: { el, h }.
  flatShelf(t, list) {
    const sp = spaces(), ms = machines(), open = list.shelves.spaces;
    this.keys = list.keys;
    const rows = [];
    let offset = 0;
    const add = (h, make) => {
      const index = rows.length, y = offset;
      offset += h;
      rows.push({ h, el: make({ tall: Math.round(offset) - Math.round(y), show: () => list.scrolls.spaces.scroll_to_item(index), at: () => list.beside("spaces", y) }) });
    };
    // Without a space there is no shelf for them.
    const header = sp.length ? list.shelf(t, { id: "spaces", icon: "mods/workspace-chrome/layers.svg", word: "Spaces" }, sp.length, open) : null;
    if (open && header) {
      const all = terminals(), ps = panes(), now = Date.now();
      const look = reader(agents(), all, ms, shared("machines.link"), now);
      const found = families(all);
      const colors = shared("space.colors") ?? {};
      const drawn = byState(this.ordered(sp, ms).map(r => ({ r, info: this.summary(r.w, look, found, ps) })));
      const fromIndex = this.pressed === null ? -1 : sp.findIndex(s => s.id === this.pressed);
      const draw = ({ r, info }) => add(ROW, reach => this.flatRow(r, t, info, markFill(t, colors[r.w.id]), now, fromIndex, sp, reach));
      // The space on screen is never folded away.
      const empty = drawn.filter(({ r, info }) => !info.agents && !r.w.active);
      drawn.filter(row => !empty.includes(row)).forEach(draw);
      if (empty.length) {
        const unfolded = list.shelves.empty;
        add(SHELF, reach => list.shelf(t, { id: "empty", icon: "mods/workspace-chrome/folder.svg", word: "Empty spaces" }, empty.length, unfolded, reach));
        if (unfolded) empty.forEach(draw);
      }
    }
    // A machine that needs a hand stays in sight while the shelf is closed.
    for (const el of this.grouped(t, false, sp, ms, {}, true)) add(NOTICE, () => el);
    return header || rows.length ? { header, rows } : null;
  }

  compact({ w }, t, fill) {
    const state = spaceState(w);
    const emoji = EMOJI.exec(w.name)?.[0];
    return railCell(h_flex()
      .id(`space-${w.id}`)
      .relative()
      .w(RAIL_CELL)
      .h(26)
      .rounded(6)
      .justify_center()
      .items_center()
      .when(w.active, (el) => el.bg(t.selected))
      .when(!w.active, (el) => el.hover((s) => s.bg(t.hover)))
      .on_click(() => run("space.select", { id: w.id }))
      .on_mouse_down("right", () => this.menu(w))
      .tooltip(state ? `${w.name} · ${STATES[state].word}` : w.name)
      // The same mark as the open list (the color dot a size up), so a folded space is still recognised.
      .child(lettersOn() ? letterMark(w.name, fill, 18, 10.5)
        : emoji ? div().text_size(14).child(emoji)
        : div().size(12).rounded(4).bg(fill).opacity(w.active ? 1 : 0.75))
      .when(Boolean(state), el => el.child(div().absolute().right(-2).bottom(0).rounded_full().bg(t.chrome)
        .child(stateMark(t, state, { word: null })))));
  }

  rows(t, collapsed, sp) {
    const ms = machines();
    const colors = { ...(shared("space.colors") ?? {}) };
    let changed = false;
    // Absent spaces can be on a machine whose layout has not loaded yet.
    if (sp.length && this.machinesLoaded && ms.length && ms.every(m => m.layout === "ready")
      && this.machines.every(m => m.state === "connected" && ms.some(slot => slot.name === m.name))) {
      const ids = new Set(sp.map(p => p.id));
      for (const id of Object.keys(colors)) {
        if (ids.has(id)) continue;
        delete colors[id];
        changed = true;
      }
    }
    const counts = new Map(PALETTE.map(([token]) => [token, 0]));
    for (const color of Object.values(colors)) if (counts.has(color)) counts.set(color, counts.get(color) + 1);
    for (const p of sp) {
      if (colors[p.id] || p.name === "~") continue;
      let color = DEFAULT_COLOR;
      for (const [token, count] of counts) if (count < counts.get(color)) color = token;
      colors[p.id] = color;
      counts.set(color, counts.get(color) + 1);
      changed = true;
    }
    if (changed) setShared("space.colors", colors);
    return this.grouped(t, collapsed, sp, ms, colors);
  }
}
