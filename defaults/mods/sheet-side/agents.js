import { div, image, svg } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle } from "gpui-base";
import { agents, terminals, panes, focused, spaces, machines, hc, run, shared, setAgentOrder, window, layoutOptions, openOverlay, settings } from "herdr";
import { STATES, age, asks, away, countCallers, calls, descendants, elapsed, families, family, hue, machineOf, placeOf, reader, report, requestIcon, stateMark } from "./reason.js";
import { signInLink } from "./link.js";
import { SAYS, watch } from "./esc.js";
import { Entrances, grown, SHELF } from "./motion.js";
import { agentName, telling } from "./name.js";
import { machineName } from "./here.js";
import { machineLabel } from "./machine.js";
import { ListKeys } from "./list-keys.js";
import { FIT, mono } from "./menu-panel.js";

// Card's groups, in the order of its list, by the place of a state: what asks,
// what failed, what can't be reached, then as before.
const SECTIONS = {
  1: { id: "asks", label: "Needs you", color: "need" },
  2: { id: "error", label: "Error", color: "err" },
  3: { id: "offline", label: "Offline", color: "idle" },
  4: { id: "done", label: "Done", color: "done" },
  6: { id: "working", label: "Working", color: "work" },
};
const IDLE = { id: "idle", label: "Idle" };
const sectionOf = place => SECTIONS[place] ?? IDLE;
// Card sorts finished, seen agents with the idle ones: they were one group.
const cardRank = place => (place === 5 || place > 6 ? 7 : place);
// Flat's two shelves hold what needs nobody, at the end of its list.
const SHELVES = [
  { id: "working", state: "working", place: 6 },
  { id: "idle", state: "idle", place: 7 },
];
export const groupedBySpace = () => shared("agents.sort") === "grouped";
export const flat = () => layoutOptions().style === "flat";

// What every row's state is read from, fresh for one render.
export function look(now = Date.now()) {
  return reader(agents(), terminals(), machines(), shared("machines.link"), now);
}
// How many agents ask and how many failed, for the heading.
export const callers = (list = agents()) => countCallers(list, terminals(), look());

function labelsFor(list) {
  const leads = new Map();
  for (const pane of panes()) {
    if (!pane.terminal) continue;
    const lead = leads.get(pane.tab);
    if (!lead || (!lead.program?.agent && (pane.program?.agent || (!lead.focused && pane.focused)))) leads.set(pane.tab, pane);
  }
  const tabs = new Map(spaces().flatMap(s => s.tabs).map(tab => [tab.id, tab]));
  const counts = new Map();
  for (const a of list) counts.set(a.tab, (counts.get(a.tab) ?? 0) + 1);
  const labels = new Map();
  const seen = new Map();
  for (const a of list) {
    const tab = tabs.get(a.tab);
    const many = counts.get(a.tab) > 1;
    const lead = many ? a : leads.get(a.tab);
    const program = lead?.program?.name;
    const live = telling(lead);
    const label = tab ? ((tab.name === program || !tab.named || many) && live ? live : tab.name) : a.title || a.program?.name || "";
    const detail = /^\d+$/.test(label) ? null : label;
    const key = JSON.stringify([a.space_name, detail]);
    seen.set(key, (seen.get(key) ?? 0) + 1);
    // Flat calls the row what its pane header does.
    labels.set(a.address, { label, detail, key, task: agentName(lead, a.pane_name, detail) || a.program?.name || label });
  }
  for (const entry of labels.values()) {
    if (entry.detail === null && seen.get(entry.key) > 1) entry.detail = entry.label;
  }
  return labels;
}

// A helper is called by its name, else what it says it is doing.
function helperName(k) {
  return k.name || telling(k) || k.template || k.program?.name || k.address;
}

function appIcon(program, size, t) {
  if (!program?.icon) return null;
  return program.tint
    ? svg(program.icon).size(size).flex_none().text_color(t.foreground)
    : image(program.icon).size(size).flex_none();
}

// Card's mark at the end of a row: what calls you or can't be reached is named,
// finished, running and resting agents keep their glyph alone.
function mark(t, state, move) {
  const slot = h_flex().flex_none().items_center().justify_center();
  if (!state) return slot.w(16);
  const word = calls(state) || away(state);
  const shown = state === "seen" ? "idle" : state;
  return slot.child(stateMark(t, shown, { word: word ? STATES[shown].word : null, size: 11.5, move }))
    .when(!word, el => el.id(`state-${shown}`).accessibility_label(STATES[shown].word));
}

// Flat's type: 14 for names, 13 for the rest, 12 mono for what is asked.
const line = (el, h) => el.h(h).line_height(`${h}px`);
// Its heights, in px: a row of two lines and one with a request; a shelf; the
// line over an agent's helpers and each of theirs.
export const ROW = 57.5, ASKING = 80.3, SHELF_ROW = 32, HELPERS = 44, HELPER = 34;
// From the list's top to its first row: the bar over it.
const TOP = 46;

// How tall each opened shelf may be when all doesn't fit in `room`: the rows
// that need the person keep two fifths of it, and what is left goes to the
// shelves in equal parts, none getting more than it has. null: as tall as it is.
export function allot(room, rows, bodies) {
  if (rows + bodies.reduce((sum, h) => sum + h, 0) <= room) return bodies.map(() => null);
  let left = Math.max(0, room - Math.min(rows, room * 0.4));
  const given = new Map();
  const small = bodies.map((h, i) => [h, i]).sort((a, b) => a[0] - b[0]);
  small.forEach(([h, i], n) => {
    const share = Math.min(h, left / (small.length - n));
    given.set(i, Math.floor(share));
    left -= share;
  });
  return bodies.map((_h, i) => given.get(i));
}

// Where row `i` begins, or the list ends: each edge on a whole pixel.
const edgeOf = (rows, i) => Math.round(rows.slice(0, i).reduce((sum, { h }) => sum + h, 0));

// The most of `room` that shows whole rows: the height the first ones from `start`
// on take together. All of them where they fit.
export function whole(rows, room, start = 0) {
  let end = start;
  while (end < rows.length && edgeOf(rows, end + 1) - edgeOf(rows, start) <= room) end++;
  return edgeOf(rows, end) - edgeOf(rows, start);
}

// Where a list of `rows` that shows `room` of them starts: a row's place, so none is
// cut at its top. `want`, the row to be seen (-1: none), is whole, the list moves
// from `now` no further than it takes, and nothing is left empty under its last row.
export function topRow(rows, room, want, now = 0) {
  const holds = (first, last) => edgeOf(rows, last + 1) - edgeOf(rows, first) <= room;
  let top = Math.min(now, rows.length - 1);
  if (want >= 0) {
    top = Math.min(top, want);
    while (top < want && !holds(top, want)) top++;
  }
  while (top > 0 && holds(top - 1, rows.length - 1)) top--;
  return Math.max(0, top);
}

// The terminals with a pane and no agent in them. They have no state: a row
// each in the Idle shelf, and their mark on the rail.
function shells(listed, all) {
  const homes = new Map(spaces().flatMap(space => space.tabs.map(tab => [tab.id, space])));
  const records = new Map(all.map(t => [t.address, t]));
  const at = focused()?.pane ?? null;
  return panes().filter(p => p.terminal && homes.has(p.tab) && !listed.has(p.terminal) && !report(records.get(p.terminal) ?? {})).map(p => {
    const known = records.get(p.terminal);
    return {
      shell: true, seen: { address: p.terminal, state: null, request: "", since: known?.status_ms ?? known?.created_ms ?? null, place: 7 },
      agent: { address: p.terminal, pane: p.pane, tab: p.tab, space: homes.get(p.tab).id, space_name: homes.get(p.tab).name, program: p.program,
        focused: p.pane === at, title: p.title, pane_name: p.name, seq: 0 },
      name: p.name || p.program?.name || p.title || "Terminal",
    };
  });
}

// Agent address -> helpers folded (true) or shown (false), as the person last chose. Read fresh
// each time: several copies of this mod share the store, and none may write over another's click.
function helperChoices() {
  try {
    const value = JSON.parse(localStorage.getItem("helpers.folded") ?? "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch { return {}; }
}
const saveHelperChoices = choices => localStorage.setItem("helpers.folded", JSON.stringify(choices));

export class AgentList {
  constructor(cx, persist) {
    this.persist = persist;
    this.idleOpen = localStorage.getItem("idle.open") === "true";
    // Flat's shelves start closed and stay as they were left.
    this.shelves = Object.fromEntries([...SHELVES.map(s => s.id), "spaces", "empty"].map(id => [id, localStorage.getItem(`shelf.${id}`) === "true"]));
    this.folded = new Set();
    // Each row watches the Esc its menu sent (esc.js).
    this.presses = {};
    this.motion = new Entrances(cx.timer);
    this.keys = new ListKeys(cx);
    // Where each part of Flat's list is scrolled to.
    this.scrolls = Object.fromEntries(["rows", ...SHELVES.map(s => s.id), "spaces"].map(id => [id, ScrollHandle.new()]));
    this.arriving = {};
    this.pendingPins = new Map();
    this.writingPins = new Set();
    this.restoringPins = new Set();
    try { this.changed = JSON.parse(localStorage.getItem("agents.changed") ?? "{}"); }
    catch { this.changed = {}; }
    if (!this.changed || typeof this.changed !== "object" || Array.isArray(this.changed)) this.changed = {};

    if (persist) {
      cx.timer.every(30000, cx => { if (window()?.visible && agents().length) cx.notify(); });
      // A working row counts its turn to the second.
      cx.timer.every(1000, cx => { if (this.counting && window()?.visible) cx.notify(); });
    }
  }

  restorePins(all) {
    const stored = localStorage.getItem("agents.pendingPins");
    if (!stored) return;
    let pins;
    try { pins = JSON.parse(stored); } catch { return; }
    if (!Array.isArray(pins) || !pins.length) return;

    const live = new Map(all.filter(terminal => terminal.state === "live").map(terminal => [terminal.address, terminal]));
    // The core's label is the confirmation, even if the write was sent earlier.
    const pending = pins.filter(address => {
      if (typeof address !== "string" || !address) return false;
      const terminal = live.get(address);
      if (!terminal || terminal.labels?.["herdr.pinned"]) {
        this.restoringPins.delete(address);
        return !terminal;
      }
      if (!this.restoringPins.has(address)) {
        this.restoringPins.add(address);
        run("terminal.pin", { terminal: address, pinned: true });
      }
      return true;
    });
    if (pending.length !== pins.length) localStorage.setItem("agents.pendingPins", JSON.stringify(pending));
  }

  togglePin(agent, cx) {
    const request = this.pendingPins.get(agent.address);
    this.writePin(agent.address, !(request?.visible ? request.pinned : agent.pinned), cx);
  }

  writePin(address, pinned, cx) {
    const request = { pinned, accepted: false, visible: true };
    this.pendingPins.set(address, request);
    this.hovered = null;
    cx.notify();
    // The feedback can expire while an older request still holds up this one.
    cx.timer.after(4000, cx => {
      if (this.pendingPins.get(address) !== request) return;
      request.visible = false;
      if (request.accepted) this.pendingPins.delete(address);
      cx.notify();
    });

    // Use the same core label as terminal.pin, with a result we can check.
    // Serialize clicks on one row so a slow pin cannot overwrite a newer unpin.
    if (this.writingPins.has(address)) return;
    this.writingPins.add(address);
    cx.spawn(async cx => {
      try {
        for (let next = this.pendingPins.get(address); next; next = this.pendingPins.get(address)) {
          let accepted = false;
          try {
            const result = await hc(["label", address, `herdr.pinned=${next.pinned ? "1" : ""}`]);
            accepted = result.code === 0;
          } catch {}
          if (this.pendingPins.get(address) !== next) continue;
          if (accepted && next.visible) next.accepted = true;
          else this.pendingPins.delete(address);
          cx.notify();
          break;
        }
      } finally {
        this.writingPins.delete(address);
      }
    });
  }

  track(list, now) {
    let dirty = false;
    for (const a of list) {
      const status = a.status === "done" ? "idle" : a.status;
      const previous = this.changed[a.address];
      if ((previous?.s ?? previous?.status) === status) continue;
      this.changed[a.address] = { s: status, at: now };
      dirty = true;
    }
    if (!dirty) return;
    const addresses = new Set(list.map(a => a.address));
    for (const [address, entry] of Object.entries(this.changed)) {
      if (!addresses.has(address) && now - entry.at > 30 * 86400000) {
        delete this.changed[address];
      }
    }
    // A fold outlives its agent only as long as the agent's age record does.
    if (this.persist) {
      const choices = helperChoices();
      const stale = Object.keys(choices).filter(a => !addresses.has(a) && !(a in this.changed));
      if (stale.length) { for (const a of stale) delete choices[a]; saveHelperChoices(choices); }
    }
    if (this.persist) localStorage.setItem("agents.changed", JSON.stringify(this.changed));
  }

  // A state that changed brings its new glyph in where it stands.
  turned(address, state) {
    return grown(`turned-${address}`, this.motion.of(`state-${address}`, state));
  }

  // The rows of a shelf just opened fade in and drop into place.
  dropped(id, rows) {
    const entry = this.arriving[id];
    if (!entry) return rows;
    return rows.map((row, i) => div().id(`enter-${id}-${entry.count}-${i}`).flex_none().relative().top(entry.here ? 0 : -6)
      .opacity(entry.here ? 1 : 0).transition("top", SHELF).transition("opacity", SHELF).child(row));
  }

  // What became of an Esc sent from this row's menu, or null. seen: the state
  // the row shows, a helper's when that one calls.
  escWord(a, seen) {
    return watch(this.presses[a.address] ??= {}, a.address, seen);
  }

  escSaid(t, word, size) {
    if (!word) return null;
    this.counting = true;
    const [glyph, text] = SAYS[word];
    const still = word === "still";
    const ink = still ? t.working : t.muted;
    const picture = svg(`mods/workspace-chrome/${glyph}.svg`).size(16).flex_none().text_color(ink);
    return h_flex().flex_none().gap(5).items_center().text_size(size).text_color(ink)
      .child(still ? picture.spin(1600) : picture).child(text);
  }

  row(t, a, { label, detail }, seen, members, now, byPriority, folded, forced) {
    const { state } = seen;
    const said = this.escSaid(t, this.escWord(a, seen), 11.5);
    const toggle = (_e, cx) => {
      cx.stop_propagation();
      saveHelperChoices({ ...helperChoices(), [a.address]: !folded });
      cx.notify();
    };
    const duration = age(now - this.changed[a.address].at);
    const machine = a.address.includes("/") ? a.address.split("/")[0] : null;
    const pic = appIcon(a.program, 16, t);
    const full = byPriority || a.pinned;
    const title = full ? a.space_name || label : detail ?? (/^\d+$/.test(label) ? a.program?.name || label : label);
    const helper = members.reduce((top, kid) => placeOf(kid.state) < placeOf(top) ? kid.state : top, null);
    const go = () => run("pane.focus", { pane: a.pane });
    return this.keys.reach(t, h_flex().id(`agent-${a.address}`), { id: a.address, press: go, menu: at => this.menu(a, at) }, 7).h(30).px(8).gap(7).rounded(7).flex_none().items_center()
      .when(a.focused, el => el.bg(t.selected))
      .hover(s => s.bg(t.hover)).cursor_pointer()
      .tooltip([a.space_name, detail, machine].filter(Boolean).join(" · "))
      .on_hover((over, cx) => {
        if (over) this.hovered = a.address;
        else if (this.hovered === a.address) this.hovered = null;
        cx.notify();
      })
      .on_click(go)
      .on_mouse_down("right", () => this.menu(a))
      .when(Boolean(pic), el => el.child(div().id(`agent-icon-${a.address}`).flex_none().child(pic)
        .when(members.length > 0 && !forced, icon => icon
        .accessibility_label(folded ? "Show helpers" : "Hide helpers").tooltip(folded ? "Show helpers" : "Hide helpers").on_click(toggle))))
      .child(h_flex().flex_1().min_w(0).items_center().gap(5)
        // A short name is whole and a long one takes half, so neither is left as three dots beside the other.
        .child(div().flex_none().max_w(full && detail ? "50%" : 200).truncate().text_color((state === "idle" || state === "seen" || away(state)) && !a.focused ? t.muted : t.foreground).child(title))
        .when(full && Boolean(detail), el => el.child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(`· ${detail}`))))
      .when(Boolean(machine), el => el.child(div().text_size(10).text_color(t.dim).child(machine)))
      .when(members.length > 0, el => el.child(h_flex().id(`helper-fold-${a.address}`).gap(2).flex_none().items_center()
        .text_size(11.5).text_color(folded && STATES[helper] ? hue(t, STATES[helper].color) : t.dim)
        .when(!forced, btn => btn.h(18).px(3).rounded(4).cursor_pointer()
          .hover(s => s.bg(t.hover).text_color(t.foreground))
          .on_click(toggle).accessibility_label(folded ? "Show helpers" : "Hide helpers").tooltip(folded ? "Show helpers" : "Hide helpers"))
        .child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(16))
        .when(folded, btn => btn.child(String(members.length)))))
      .when(this.hovered === a.address, el => el.child(
        div().id(`pin-${a.address}`).p(2).rounded(4).flex_none().text_color(t.dim).cursor_pointer()
          .hover(s => s.bg(t.hover).text_color(t.foreground))
          .accessibility_label(a.pinned ? "Unpin" : "Pin to the top").tooltip(a.pinned ? "Unpin" : "Pin to the top")
          .on_click((_e, cx) => {
            cx.stop_propagation();
            this.togglePin(a, cx);
          })
          .child(svg(`mods/workspace-chrome/${a.pinned ? "pin-off" : "pin"}.svg`).size(16))))
      // A named state takes the age's place, so the title keeps its room.
      .when(this.hovered !== a.address && !said && !calls(state) && !away(state), el => el.child(div().flex_none().text_size(11.5).text_color(t.dim).child(duration)))
      .child(said ?? mark(t, state, this.turned(a.address, state)));
  }

  subRow(t, parent, { terminal: k, state, lines }, shown, listed) {
    const pic = appIcon(k.program, 16, t);
    const go = () => run(listed.has(k.address) ? "pane.focus" : "terminal.peek", { terminal: k.address });
    return this.keys.reach(t, h_flex().id(`helper-${parent}-${k.address}`), { id: `${parent} ${k.address}`, press: go }, 7).h(26).pl(28).pr(8).rounded(7).flex_none().items_center()
      .when(k.address === shown, el => el.bg(t.selected)).hover(s => s.bg(t.hover)).cursor_pointer()
      .on_click(go)
      .children(lines.map(line => div().self_start().mt(-4).w(9).h(17).mr(4).flex_none()
        .when(Boolean(line), el => el.border_l(1.5).border_color(t.input))
        .when(line === "└" || line === "├", el => el.border_b(1.5).rounded_bl(6))))
      .when(Boolean(pic), el => el.child(div().mr(8).child(pic)))
      .child(div().flex_1().min_w(0).truncate().text_color(k.address === shown ? t.foreground : t.muted).child(helperName(k)))
      .child(mark(t, state));
  }

  // A row's menu: beside the pointer, or where the keyboard's row is.
  menu(a, at) {
    openOverlay({ mod: "sheet-side", kind: "popup", width: FIT, ...(at ? { at } : {}), props: { menu: "agent", agent: a.address } });
  }

  // A shell has no turn to mark or stop: its menu is its pane's.
  shellMenu(a, at) {
    openOverlay({ mod: "menu", kind: "popup", width: FIT, ...(at ? { at } : {}), props: { tab: "pane", target: { pane: a.pane, terminal: a.address } } });
  }

  // Flat's row: mark and state on the name's line, the place under it, and what
  // is asked under that. Nothing else: what an Esc does is told over the pane
  // and in its header.
  flatRow(t, { agent: a, seen, shell }, name, project, now, reach) {
    // A refused key is unreachable too, but the person can fix it: it keeps its colour.
    const faded = shell || seen.state === "seen" || seen.state === "idle" || (away(seen.state) && seen.state !== "refused");
    const on = a.focused;
    const pic = appIcon(a.program, 20, t);
    const meta = on ? t.muted : t.dim;
    const request = seen.request;
    const verb = request ? requestIcon(request) : null;
    const since = seen.since ?? this.changed[a.address]?.at ?? now;
    const move = this.turned(a.address, seen.state);
    let right;
    if (faded && !away(seen.state)) right = line(div(), 18).flex_none().text_size(13).text_color(meta).child(age(now - since));
    else if (seen.state === "working") {
      this.counting = true;
      right = stateMark(t, "working", { word: seen.since ? elapsed(now - seen.since) : STATES.working.word, move });
    } else right = stateMark(t, seen.state, faded ? { ink: meta, move } : { move });
    const go = () => run("pane.focus", { pane: a.pane });
    const menu = at => (shell ? this.shellMenu(a, at) : this.menu(a, at));
    return this.keys.reach(t, v_flex().id(`agent-${a.address}`).rounded(10), { id: a.address, press: go, menu, ...reach })
      .flex_none().when(Boolean(reach?.tall), el => el.min_h(reach.tall)).px(12).py(9).gap(2).cursor_pointer()
      .when(on, el => el.bg(t.selected))
      .when(!on, el => el.hover(s => s.bg(t.hover)))
      // A cut name is whole here, and so are its machine's and what is asked.
      .tooltip([name, machineName(machineOf(a.address)), request].filter(Boolean).join(" · "))
      .on_click(go)
      .on_mouse_down("right", () => menu())
      .child(line(h_flex(), 20).gap(10).items_center()
        .child(h_flex().w(20).flex_none().justify_center().when(faded, el => el.opacity(0.55)).child(pic ?? div().size(20)))
        .child(div().flex_1().min_w(0).truncate().text_size(14)
          .when(!faded, el => el.font_medium()).text_color(faded ? t.dim : t.foreground).child(name))
        .child(right))
      .child(line(h_flex(), request ? 18 : 17).pl(30).items_center().text_size(13).text_color(meta).min_w(0)
        .child(svg("mods/workspace-chrome/monitor.svg").size(16).flex_none().text_color(meta).mr(5))
        // In a narrow sidebar the machine's name gives way first.
        .child(machineLabel(machineOf(a.address)).mr(10))
        .child(div().flex_none().max_w(132).truncate().child(project)))
      .when(Boolean(request), el => el.child(this.requestLine(t, a, seen.state, request, verb, seen.whole)));
  }

  // What is asked, in one line. A Sign in request with an https address offers
  // it, named by its host, so the person reads where it goes before going. The
  // host takes as many lines as it needs: its end is the domain it belongs to,
  // and a cut one could pass for another ("accounts.google.com.evil.example").
  requestLine(t, a, state, request, verb, whole = request) {
    const link = state === "signin" ? signInLink(whole) : null;
    const text = div().min_w(0).font_family(mono()).text_size(12);
    if (!link) {
      const row = line(h_flex(), 17).mt(3).pl(30).gap(7).items_center().min_w(0);
      return row.when(Boolean(verb), el => el.child(svg(verb).size(16).flex_none().text_color(t.muted)))
        .child(text.flex_1().truncate().text_color(t.muted).child(request));
    }
    return h_flex().flex_none().line_height("17px").mt(3).pl(30).min_w(0).child(h_flex().id(`open-link-${a.address}`).gap(7).items_start().min_w(0).cursor_pointer().role("button")
      .tooltip(link.url).hover(s => s.opacity(0.8))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { cx.stop_propagation(); cx.open_url(link.url); })
      .child(svg("mods/workspace-chrome/external-link.svg").size(16).flex_none().text_color(t.muted))
      .child(text.whitespace_normal().text_color(t.muted).child(`Open ${link.host}`)));
  }

  // The line over an agent's helpers, then one short row for each.
  helperLine(t, a, kids, folded, forced, reach) {
    const toggle = cx => {
      saveHelperChoices({ ...helperChoices(), [a.address]: !folded });
      cx.notify();
    };
    const el = h_flex().id(`helper-fold-${a.address}`).rounded(10);
    return (forced ? el : this.keys.reach(t, el, { id: `helpers ${a.address}`, press: toggle, open: !folded, ...reach }))
      .h(HELPERS).flex_none().pl(42).pr(12).gap(12).items_center()
      .text_size(13).text_color(t.dim)
      .when(!forced, line => line.cursor_pointer().hover(s => s.bg(t.hover))
        .accessibility_label(folded ? "Show helpers" : "Hide helpers").tooltip(folded ? "Show helpers" : "Hide helpers")
        .on_click((_e, cx) => toggle(cx)))
      .child(svg("mods/workspace-chrome/list-tree.svg").size(16).flex_none().text_color(t.dim))
      .child(div().flex_1().child("Helpers"))
      // Folded, each helper still shows how it is doing.
      .when(folded, line => line.children(kids.filter(k => k.state && k.state !== "seen" && k.state !== "idle")
        .map(k => stateMark(t, k.state, { word: null }))))
      .child(h_flex().flex_none().gap(10).items_center().child(String(kids.length)).child(this.chevron(t, !folded)));
  }

  helperRow(t, parent, { terminal: k, state, depth }, shown, listed, reach) {
    const pic = appIcon(k.program, 16, t);
    const go = () => run(listed.has(k.address) ? "pane.focus" : "terminal.peek", { terminal: k.address });
    return this.keys.reach(t, h_flex().id(`helper-${parent}-${k.address}`).rounded(10), { id: `${parent} ${k.address}`, press: go, ...reach })
      .h(HELPER).flex_none().pl(42 + depth * 14).pr(12).gap(12).items_center()
      .when(k.address === shown, el => el.bg(t.selected)).hover(s => s.bg(t.hover)).cursor_pointer().tooltip(helperName(k))
      .on_click(go)
      .child(h_flex().w(16).flex_none().when(Boolean(pic), el => el.child(pic)))
      .child(div().flex_1().min_w(0).truncate().text_size(13.5).text_color(k.address === shown ? t.foreground : t.muted)
        .child(helperName(k)))
      .when(Boolean(state) && state !== "seen", el => el.child(stateMark(t, state)));
  }

  // The same chevron turns down when what it folds is open.
  chevron(t, open) {
    return svg("mods/workspace-chrome/chevron-right.svg").size(16).flex_none().text_color(t.dim).rotate(open ? 90 : 0).transition("rotate", SHELF);
  }

  // A shelf: its icon, word and count. Working and Idle take both from their state.
  shelf(t, { id, state, icon = STATES[state].icon, word = STATES[state].word }, count, open, reach) {
    const toggle = cx => {
      this.opens = (this.opens ?? 0) + 1;
      if (open) delete this.arriving[id];
      else this.arriving[id] = Object.assign(this.motion.arrive(), { count: this.opens });
      this.shelves[id] = !open;
      if (this.persist) localStorage.setItem(`shelf.${id}`, String(!open));
      cx.notify();
    };
    return this.keys.reach(t, h_flex().id(`agent-shelf-${id}`).rounded(10), { id: `shelf ${id}`, press: toggle, open, ...reach })
      .h(SHELF_ROW).flex_none().px(12).gap(10).items_center()
      .text_size(13).text_color(t.dim).cursor_pointer().hover(s => s.bg(t.hover))
      .role("button").accessibility_label(`${word}, ${count}`)
      .on_click((_e, cx) => toggle(cx))
      .child(h_flex().w(20).flex_none().justify_center()
        .child(svg(icon).size(16).flex_none().text_color(t.dim)))
      .child(div().flex_1().child(word))
      .child(div().flex_none().child(String(count)))
      .child(this.chevron(t, open));
  }

  // The rail: each agent's mark with its state's glyph, nothing else. Flat's has
  // cells of 40 with 8 between them. The open one keeps its row's ground: nothing
  // else there says where you are.
  railCell(t, { agent: a, seen, shell, name }, i, tall, task) {
    const badge = seen.state && seen.state !== "seen" && seen.state !== "idle" ? seen.state : null;
    const go = () => run("pane.focus", { pane: a.pane });
    const menu = at => (shell ? this.shellMenu(a, at) : this.menu(a, at));
    const cell = this.keys.reach(t, h_flex().id(`agent-${a.address}`).rounded(tall ? 10 : 8), { id: a.address, press: go, menu }, tall ? 10 : 8)
      .relative().w(tall ? 40 : 36).h(tall ? 40 : 30).flex_none().items_center().justify_center()
      .when(a.focused, el => el.bg(t.selected)).hover(s => s.bg(t.hover)).cursor_pointer()
      .tooltip([name ?? task ?? a.tab_name, badge ? STATES[badge].word : null, a.space_name].filter(Boolean).join(" · "))
      .on_click(go)
      .on_mouse_down("right", () => menu())
      .child(div().flex_none().when(tall && seen.state === "seen", el => el.opacity(0.55))
        .child(appIcon(a.program, tall ? 20 : 16, t) ?? div().text_color(a.focused ? t.foreground : t.muted).child(String(i + 1))))
      .when(Boolean(badge), el => el.child(div().absolute().right(tall ? 0 : 3).bottom(tall ? 2 : 0).p(tall ? 2 : 0).rounded_full().bg(a.focused ? t.selected : t.chrome)
        .child(stateMark(t, badge, { word: null }))));
    return h_flex().flex_none().justify_center().when(tall, el => el.mb(8)).child(cell);
  }

  // Every row, in order, with what it is drawn from.
  read(rail) {
    const all = terminals();
    if (this.persist) this.restorePins(all);
    const list = agents().map(agent => {
      const request = this.pendingPins.get(agent.address);
      if (!request?.visible) return agent;
      if (request.accepted && agent.pinned === request.pinned) {
        this.pendingPins.delete(agent.address);
        return agent;
      }
      return { ...agent, pinned: request.pinned };
    });
    const listed = new Map(list.map(a => [a.address, a.status]));
    const found = families(all);
    const now = Date.now();
    this.counting = false;
    const read = reader(list, all, machines(), shared("machines.link"), now);
    const tree = (parent, lead = []) => {
      const members = found.get(parent) ?? [];
      return members.flatMap((k, i) => {
        const last = i === members.length - 1;
        return [{ terminal: k, state: read(k.address).state, depth: lead.length, lines: [...lead, last ? "└" : "├"] },
          ...tree(k.address, [...lead, last ? "" : "│"])];
      });
    };
    const helpers = new Map(list.map(a => [a.address, tree(a.address)]));
    const nested = new Set([...helpers.values()].flatMap(ks => ks.map(k => k.terminal.address)));
    this.track(list, now);
    const isFlat = flat();
    const top = list.filter(a => rail || a.pinned || !nested.has(a.address)).map(a => {
      const seen = family(read, [a.address, ...helpers.get(a.address).map(k => k.terminal.address)]);
      const esc = this.escWord(a, seen);
      // Stopped by the person: nothing finished, so it goes to rest at once.
      return { agent: a, esc, seen: isFlat && esc === "stopped" ? { ...seen, state: "idle", place: placeOf("idle") } : seen };
    });
    const byPriority = isFlat || !groupedBySpace();
    const rank = isFlat ? place => place : cardRank;
    if (byPriority) top.sort((a, b) => rank(a.seen.place) - rank(b.seen.place)
      || this.changed[b.agent.address].at - this.changed[a.agent.address].at
      || b.agent.seq - a.agent.seq);
    const pinned = top.filter(item => item.agent.pinned);
    const rest = top.filter(item => !item.agent.pinned);

    const ordered = [...pinned, ...rest];
    setAgentOrder(ordered.map(({ agent }) => agent.address));
    const quiet = isFlat ? shells(listed, all) : [];
    const titles = labelsFor(ordered.map(({ agent }) => agent));
    if (rail) return { ordered: [...ordered, ...quiet], titles, isFlat };

    const shown = focused()?.agent;
    const choices = helperChoices();
    const unfold = item => {
      const a = item.agent;
      const kids = helpers.get(a.address);
      const forced = kids.some(k => calls(k.state));
      // Until the person chooses, the layout's option decides; a helper that needs you always shows.
      const folded = (choices[a.address] ?? layoutOptions().helpers === "folded") && !forced;
      return { a, kids, forced, folded };
    };
    return { ordered, pinned, rest: [...rest, ...quiet], titles, shown, unfold, listed, now, byPriority, isFlat };
  }

  // Card's list, and either style's rail.
  rows(t, rail) {
    this.keys.begin();
    const { ordered, pinned, rest, titles, shown, unfold, listed, now, byPriority, isFlat } = this.read(rail);
    const active = ordered.find(({ agent }) => agent.focused)?.agent.address;
    if (rail) {
      const cells = ordered.map((item, i) => this.railCell(t, item, i, isFlat, titles.get(item.agent.address)?.task));
      this.keys.end(active);
      return cells;
    }
    const groups = pinned.length ? [{ id: "pinned", label: "Pinned", members: pinned }] : [];
    for (const item of rest) {
      const { agent, seen } = item;
      const section = sectionOf(seen.place);
      const id = byPriority ? `status-${section.id}` : `space-${agent.space}`;
      if (groups.at(-1)?.id === id) groups.at(-1).members.push(item);
      else groups.push({ id, label: byPriority ? section.label : agent.space_name, members: [item], section: byPriority ? section : null });
    }
    const drawn = groups.flatMap(({ id, label, members, section }) => {
      const idle = section === IDLE;
      const open = idle ? this.idleOpen : !this.folded.has(id);
      const top = members.reduce((top, { seen }) => placeOf(seen.state) < placeOf(top) ? seen.state : top, null);
      const toggle = cx => {
        if (idle) {
          this.idleOpen = !open;
          if (this.persist) localStorage.setItem("idle.open", String(this.idleOpen));
        } else if (open) this.folded.add(id);
        else this.folded.delete(id);
        cx.notify();
      };
      const header = this.keys.reach(t, h_flex().id(`agent-section-${id}`), { id: `section ${id}`, press: toggle, open }, 7).mt(4).h(26).px(8).gap(7).flex_none().items_center().text_size(11.5)
        .text_color(idle ? t.muted : section ? hue(t, section.color) : t.dim).child(div().font_medium().truncate().child(label))
        .when(byPriority || !open, el => el.child(div().text_color(t.dim).child(String(members.length))))
        .rounded(7).hover(s => s.bg(t.hover)).cursor_pointer()
        .on_click((_e, cx) => toggle(cx))
        .child(div().flex_1())
        .when(!open && !byPriority && top && top !== "idle" && top !== "seen", el => el.child(mark(t, top)))
        .when(!open || idle, el => el.child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(16).text_color(t.dim)));
      return [header, ...(open ? members.flatMap(item => {
        const { a, kids, forced, folded } = unfold(item);
        return [this.row(t, a, titles.get(a.address), item.seen, kids, now, byPriority, folded, forced),
          ...(folded ? [] : kids.map(k => this.subRow(t, a.address, k, shown, listed)))];
      }) : [])];
    });
    this.keys.end(active);
    return drawn;
  }

  // Flat's list: what needs the person scrolls, and under it the shelves stay in
  // their place at the bottom, each scrolling on its own when it is open and
  // long. below(list): the Spaces shelf, { header, rows: [{ el, h }], active }.
  flatList(t, below = () => null) {
    this.keys.begin();
    const { ordered, pinned, rest, titles, shown, unfold, listed, now } = this.read(false);
    const shelved = item => !item.agent.pinned && SHELVES.some(s => s.place === item.seen.place);
    let offset = 0;
    // Each row is drawn for a part of the list, with its height and its place in
    // it, so that part can bring it into view and a menu can open beside it.
    const part = (id, items) => {
      const rows = [];
      const add = (h, make, asking = false) => {
        const index = rows.length, y = offset;
        offset += h;
        // A row starts and ends on a whole pixel: 57 and 58 by turns, so none drifts.
        rows.push({ h, asking, el: make({ tall: Math.round(offset) - Math.round(y), show: () => this.show(id, index), at: () => this.beside(id, y) }) });
        return index;
      };
      offset = 0;
      let active = -1;
      for (const item of items) {
        const { agent: a, seen } = item;
        const names = titles.get(a.address);
        const index = add(seen.request ? ASKING : ROW, reach => this.flatRow(t, item, item.name ?? names.task, a.space_name || names?.label, now, reach), asks(seen.state));
        if (a.focused) active = index;
        if (item.shell) continue;
        const { kids, forced, folded } = unfold(item);
        if (!kids.length) continue;
        add(HELPERS, reach => this.helperLine(t, a, kids, folded, forced, reach));
        if (!folded) for (const k of kids) {
          const at = add(HELPER, reach => this.helperRow(t, a.address, k, shown, listed, reach));
          if (k.terminal.address === shown) active = at;
        }
      }
      return { rows, active };
    };
    const main = part("rows", [...pinned, ...rest.filter(item => !shelved(item))]);
    const shelves = SHELVES.flatMap(shelf => {
      const members = rest.filter(item => item.seen.place === shelf.place);
      // Idle is always there once anything runs, so the end of the list keeps its shape.
      if (!members.length && !(shelf.id === "idle" && (ordered.length || rest.length))) return [];
      const open = this.shelves[shelf.id];
      const header = this.shelf(t, shelf, members.length, open);
      // A closed shelf still shows the agent that is on screen, and one the person just stopped.
      return [{ id: shelf.id, header, open, ...part(shelf.id, open ? members : members.filter(item => item.agent.focused || item.esc)) }];
    });
    const more = below(this);
    if (more) shelves.push({ id: "spaces", open: this.shelves.spaces, active: -1, ...more });
    this.keys.end(ordered.find(({ agent }) => agent.focused)?.agent.address);

    const tall = rows => rows.reduce((sum, row) => sum + row.h, 0);
    const headers = shelves.filter(s => s.header).length * SHELF_ROW;
    // What the window gave, in the px that rows are counted in.
    const height = this.height === undefined ? Infinity : this.height / (settings().zoom ?? 1);
    const room = height - headers - 8;
    const parts = [{ id: "rows", ...main }, ...shelves];
    const allotted = allot(room, tall(main.rows), shelves.map(s => tall(s.rows)));
    const cut = allotted.some(h => h !== null) || tall(main.rows) > room;
    // What is on screen comes into view when it changes or its part does, and the
    // row the keyboard is on when that moves.
    const seat = parts.map(p => (p.active >= 0 ? `${p.id} ${p.active} ${p.rows.length}` : "")).join() + [room, ...allotted].join();
    // Asked twice: a frame given up for being slow takes its request with it.
    if (seat !== this.seat) this.follow = 2;
    this.seat = seat;
    // A part whose rows or room changed is turned to a row's edge again, and to the first
    // agent that asks where it is out of sight; not one that was turned by hand.
    this.shapes ??= {};
    parts.forEach(p => {
      const shape = [room, ...allotted, ...p.rows.map(row => row.h + (row.asking ? "?" : ""))].join();
      if (shape === this.shapes[p.id]?.shape) return;
      const known = this.shapes[p.id], byHand = Boolean(known) && Math.abs((this.scrolls[p.id].offset?.().y ?? 0) - known.at) >= 1;
      this.shapes[p.id] = { shape, at: known?.at ?? 0, byHand, left: 2 };
    });
    const settles = p => this.shapes[p.id].left > 0 && !this.shapes[p.id].byHand;
    const from = (p, space) => {
      const now = this.startNow(p);
      if (!settles(p)) return now;
      const first = p.rows.findIndex(row => row.asking);
      return first < 0 ? now : topRow(p.rows, space, first, now);
    };
    const want = p => (this.showing?.id === p.id ? this.showing.index : this.follow > 0 || settles(p) ? p.active : -1);
    // Each part starts at a row and, with the rows from there on, ends on a whole
    // one. Turned by hand it stands anywhere, and keeps its height meanwhile.
    this.starts ??= {};
    const turns = p => p.rows.length > 0 && (want(p) >= 0 || settles(p));
    const start = (p, space) => {
      const now = from(p, space);
      return (this.starts[p.id] = turns(p) ? topRow(p.rows, space, want(p) >= 0 ? want(p) : now, now) : now);
    };
    // What is left over goes to the next row that fits in it, the list's first, and
    // is empty after that. An open shelf always shows one row.
    const given = allotted.map((h, i) => {
      if (h === null) return null;
      const { rows } = shelves[i], at = start(shelves[i], h);
      return Math.max(whole(rows, h, at), whole(rows.slice(0, at + 1), Infinity, at));
    });
    const taken = () => given.reduce((sum, h, i) => sum + (h ?? Math.round(tall(shelves[i].rows))), 0);
    let first = cut ? whole(main.rows, room - taken(), start(parts[0], room - taken())) : null;
    if (cut) shelves.forEach((s, i) => {
      if (given[i] !== null) given[i] = whole(s.rows, given[i] + room - taken() - first, this.starts[s.id]);
    });
    parts.forEach((p, i) => {
      const shape = this.shapes[p.id], height = i ? given[i - 1] : first;
      if (height === null) shape.at = 0;
      else if (turns(p)) this.startAt(p, height);
      else if (shape.left > 0) {
        // Turned by hand it stays where it is, unless that cuts an agent that asks.
        const top = this.scrolls[p.id].offset?.().y ?? 0;
        const inside = edge => [top, top + height].some(at => edge(0) < at - 1 && at + 1 < edge(1));
        const half = p.rows.findIndex((row, n) => row.asking && inside(k => edgeOf(p.rows, n + k)));
        if (half >= 0) {
          this.starts[p.id] = topRow(p.rows, height, half, this.startNow(p));
          const shown = whole(p.rows, height, this.starts[p.id]);
          if (i) given[i - 1] = shown; else first = shown;
          this.startAt(p, shown);
        }
      }
      if (shape.left > 0) shape.left -= 1;
    });
    this.showing = null;
    if (this.follow > 0) this.follow -= 1;
    // Where the shelves' rows are, for `beside`.
    this.tops = {};
    let y = (this.height === undefined ? 0 : height) - 8;
    [...shelves].reverse().forEach((s, i) => {
      y -= given[shelves.length - 1 - i] ?? tall(s.rows);
      this.tops[s.id] = y;
      if (s.header) y -= SHELF_ROW;
    });
    return this.keys.list(v_flex().id("flat-list")).size_full().min_h(0).pb(8)
      .on_size_change(({ height }, cx) => {
        if (height === this.height) return;
        this.height = height;
        cx.notify();
      })
      .child(v_flex().id("sheet-agents").when(first === null, el => el.flex_1()).when(first !== null, el => el.flex_none().h(first)).min_h(0).px(8).overflow_y_scrollbar().mode("hover").track_scroll(this.scrolls.rows)
        .children(main.rows.map(row => row.el)))
      .when(first !== null, el => el.child(div().flex_1()))
      .children(shelves.flatMap(({ id, header, open, rows }, i) => [
        ...(header ? [h_flex().flex_none().px(8).child(header.flex_1())] : []),
        ...(rows.length ? [v_flex().id(`shelf-rows-${id}`).flex_none().px(8).h(given[i] ?? Math.round(tall(rows)))
          .overflow_y_scrollbar().mode("hover").track_scroll(this.scrolls[id])
          .children(open ? this.dropped(id, rows.map(row => row.el)) : rows.map(row => row.el))] : []),
      ]));
  }

  // Brings a row of a part of the list into view, in the frame that is being drawn.
  show(id, index) {
    this.showing = { id, index };
  }

  // The row at a part's top edge, or, while it is turned to between two, the last one that was.
  startNow({ id, rows }) {
    const at = this.scrolls[id].offset?.().y ?? 0;
    const row = rows.findIndex((_row, i) => Math.abs(edgeOf(rows, i) - at) < 1);
    return row >= 0 ? row : Math.max(0, Math.min(this.starts[id] ?? 0, rows.length - 1));
  }

  // Turns a part to its start. Its height ends on a row, so the last one seen
  // from there brings the start to the top edge when the part comes from above.
  startAt({ id, rows }, height) {
    if (height === null) return;
    const start = this.starts[id], edge = edgeOf(rows, start);
    this.shapes[id].at = edge;
    let last = start;
    while (last + 1 < rows.length && edgeOf(rows, last + 2) - edge <= height) last++;
    this.scrolls[id].scroll_to_item((this.scrolls[id].offset?.().y ?? 0) > edge ? start : last);
  }

  // Beside a row the keyboard is on, for its menu: over the row's end, under its first line.
  beside(id, y) {
    const zoom = settings().zoom ?? 1;
    const scrolled = this.scrolls[id].offset?.().y ?? 0;
    return { x: 216 * zoom, y: (TOP + (this.tops?.[id] ?? 0) + y + 33 - scrolled) * zoom };
  }
}
