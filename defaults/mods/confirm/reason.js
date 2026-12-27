// What a terminal's report means, for every surface: one function picks the
// state, one table gives it its word, glyph and colour. The sidebar, the tabs,
// the pane headers, the peek and the picker carry copies of shared/reason.js
// (a mod can't import another's), and no other file of theirs maps a status.

import { svg } from "gpui-kit";
import { h_flex } from "gpui-base";

// One terminal in, one state out. t: an entry of terminals(). a: the same address in agents(), or undefined.
// online: is its machine connected (hc machine ls). now: Date.now().
const ASKS = { permission: "permission", question: "question", auth: "signin" };
const DAY = 24 * 60 * 60 * 1000;
export function report(t) {
  if (t.report?.state) return t.report;
  // A startup question arrives as a child record before the agent itself reports.
  return Object.values(t.records ?? {}).find(r => r.state === "blocked") ?? null;
}
export function stateOf(t, a, online, now) {
  const r = report(t);
  if (!r) return null; // a shell: no mark, no state
  if (!online) return "offline";
  if (r.state === "blocked") return ASKS[r.kind] ?? "needs";
  if (r.state === "error") return "error";
  if (r.state === "working") return "working";
  // Stopped with Esc from here: the person knows how that turn ended.
  if (t.turn > 0 && Number(t.labels?.["herdr.stopped"]) === t.turn) return "idle";
  if (a?.status === "done") return "done";
  return t.turn > 0 && a?.since && now - a.since < DAY ? "seen" : "idle";
}
// Text a program chose, safe to show beside our own words: one line without
// control characters, or the marks that reorder or hide what is read, and no
// longer than `max` characters. Herdr's own alerts, questions and titles follow
// the same rule (`plain` in its model.rs; scripts/fixtures/plain.json holds both to it).
const HIDDEN = /[\p{Cc}\u061c\u200b\u200e\u200f\u2028-\u202e\u2060-\u206f\ufeff]/u;
export function plain(text, max = 240) {
  const shown = [];
  for (const c of text) {
    if (c !== "\t" && HIDDEN.test(c)) continue;
    if (shown.length === max) { shown[max - 1] = "\u2026"; break; }
    shown.push(c === "\t" ? " " : c);
  }
  return shown.join("").trim();
}
// The request line. Empty when the agent sent no message: show no line then.
const said = t => String(report(t)?.msg ?? "").split("\n", 1)[0];
export const request = t => plain(said(t));

const glyphs = "mods/workspace-chrome/";
// place: where its row goes. 1 to 5 are rows, in this order; 6 and 7 are shelves.
export const STATES = {
  permission: { word: "Permission", icon: `${glyphs}shield-filled.svg`, color: "need", place: 1 },
  question: { word: "Question", icon: `${glyphs}help-circle-filled.svg`, color: "ask", place: 1 },
  signin: { word: "Sign in", icon: `${glyphs}key-filled.svg`, color: "ask", place: 1 },
  needs: { word: "Needs you", icon: `${glyphs}user-exclamation-filled.svg`, color: "ask", place: 1 },
  error: { word: "Error", icon: `${glyphs}alert-circle-filled.svg`, color: "err", place: 2 },
  offline: { word: "Offline", icon: `${glyphs}wifi-off.svg`, color: "idle", place: 3 },
  reconnecting: { word: "Reconnecting", icon: `${glyphs}refresh-cw.svg`, color: "idle", place: 3 },
  refused: { word: "Key refused", icon: `${glyphs}key-filled.svg`, color: "ask", place: 3 },
  done: { word: "Done", icon: `${glyphs}circle-check-filled.svg`, color: "done", place: 4 },
  // A seen row shows its age where the others show their state.
  seen: { word: "Seen", icon: `${glyphs}mail-open.svg`, color: "fg-3", place: 5 },
  working: { word: "Working", icon: `${glyphs}spinner.svg`, color: "work", place: 6 },
  idle: { word: "Idle", icon: `${glyphs}circle.svg`, color: "idle", place: 7 },
};
export const placeOf = state => STATES[state]?.place ?? 8;
// Permission, Question, Sign in, Needs you and Error call the person: they are
// the rows the app's badge counts.
export const calls = state => placeOf(state) <= 2;
export const asks = state => placeOf(state) === 1;
export const away = state => placeOf(state) === 3;

// The theme colour of a state's colour name. Themes without ask and error use
// their blocked colour for them.
export function hue(t, name) {
  return {
    need: t.blocked, ask: t.ask ?? t.blocked, err: t.error ?? t.blocked,
    work: t.working, done: t.done, idle: t.idle ?? t.dim, "fg-3": t.dim,
  }[name];
}

// The state's glyph and, unless `word` is null, its word: the only pair that
// takes the state's colour. `word` replaces the word (a working row's time),
// `move` brings a new glyph in (motion.js).
export function stateMark(t, state, { word = STATES[state]?.word, size = 13, ink, move } = {}) {
  const view = STATES[state];
  if (!view) return null;
  const color = ink ?? hue(t, view.color);
  let glyph = svg(view.icon).size(16).flex_none().text_color(color);
  if (state === "working" || state === "reconnecting") glyph = glyph.spin(1600);
  if (move) glyph = move(glyph);
  const pair = h_flex().flex_none().items_center().gap(5).text_color(color).child(glyph);
  if (word === null) return pair;
  // Quiet states are told in the regular weight.
  return (view.color === "idle" ? pair : pair.font_semibold()).text_size(size).child(word);
}

// Why a machine can't be reached, or null when it can. slots: machines(), which
// the app keeps current. links: what `hc machine ls` said of each (see linksOf).
export function linkOf(machine, slots, links) {
  if (!machine) return null;
  const known = links?.[machine];
  const layout = slots.find(m => m.name === machine)?.layout;
  if (layout === "ready") return null;
  if (layout !== "unavailable" && (!known || known === "connected")) return null;
  return known === "connecting" ? "reconnecting" : known === "needs_login" ? "refused" : "offline";
}
// The same three as a sentence, after the machine's name: "laptop is offline".
export const LOST = { offline: "is offline", reconnecting: "is reconnecting", refused: "refused the key" };
export const linksOf = listed => Object.fromEntries((listed.machines ?? []).map(m => [m.name, m.state]));
export const machineOf = address => address.includes("/") ? address.split("/")[0] : null;

// A helper has no pane, so agents() does not list it: its own record says
// whether its finished turn was looked at.
function unlisted(t) {
  const seen = Number(t.labels?.["herdr.seen"] ?? 0);
  return { status: report(t)?.state === "done" && (t.turn ?? 0) > seen ? "done" : "idle", since: t.status_ms };
}

// Looks up terminals by address: { state, request, since }, and for a sign in also
// `whole`: the request uncut, to find its link in and never to show. What is passed in is
// what agents(), terminals() and machines() returned.
export function reader(agents, terminals, slots, links, now) {
  const listed = new Map(agents.map(a => [a.address, a]));
  const records = new Map(terminals.map(t => [t.address, t]));
  return address => {
    // A listing can be a step behind agents(): then all that is known of an
    // agent is its status, with no kind.
    let t = records.get(address);
    if (listed.has(address) && !(t && report(t))) t = { ...t, report: { state: listed.get(address).status } };
    if (!t) return { address, state: null, request: "", since: null };
    const a = listed.get(address) ?? unlisted(t);
    const link = linkOf(machineOf(address), slots, links);
    let state = stateOf(t, a, !link, now);
    if (state === "offline") state = link;
    return { address, state, request: asks(state) ? request(t) : "", since: a.since ?? null, ...(state === "signin" ? { whole: said(t) } : {}) };
  };
}

// The live helpers under each terminal.
export function families(terminals) {
  const found = new Map();
  for (const k of terminals) {
    if (!k.parent || k.state !== "live") continue;
    if (!found.has(k.parent)) found.set(k.parent, []);
    found.get(k.parent).push(k);
  }
  return found;
}
export function descendants(found, address) {
  return (found.get(address) ?? []).flatMap(k => [k.address, ...descendants(found, k.address)]);
}

// A terminal with its helpers as one row. A helper that asks or failed shows on
// its parent, with its request; `place` is where the row goes.
export function family(look, helpers) {
  let [own, ...rest] = helpers;
  let shown = look(own);
  let working = null;
  for (const address of rest) {
    const kid = look(address);
    if (calls(kid.state) && placeOf(kid.state) < placeOf(shown.state)) shown = { ...kid, address: own };
    if (kid.state === "working") working ??= kid;
  }
  // An idle parent whose helper still works is work in progress, and its row
  // says so. One that finished stays where it is, read or not.
  if (working && shown.state === "idle") shown = { ...shown, state: "working", since: working.since };
  return { ...shown, place: placeOf(shown.state) };
}

// How many rows ask and how many failed, a helper counted on its parent's row
// unless it is pinned as a row of its own.
export function countCallers(agents, terminals, look) {
  const found = families(terminals);
  const nested = new Set(agents.flatMap(a => descendants(found, a.address)));
  const places = agents.filter(a => a.pinned || !nested.has(a.address))
    .map(a => family(look, [a.address, ...descendants(found, a.address)]).place);
  return { asks: places.filter(p => p === 1).length, errors: places.filter(p => p === 2).length };
}

// How urgent a state is in a list sorted most urgent first.
export const urgency = state => ({ 1: 6, 2: 5, 3: 4, 4: 3, 6: 2 })[placeOf(state)] ?? 1;

// How many rows need the person: the number on the app's badge.
export function badgeCount(agents, terminals, look) {
  const { asks, errors } = countCallers(agents, terminals, look);
  return asks + errors;
}

// What a tab says for the terminals in it: its most urgent state that is news.
export function tabState(look, terminals, addresses) {
  const found = families(terminals);
  const states = addresses.map(a => family(look, [a, ...descendants(found, a)]).state);
  return states.filter(s => s && s !== "seen" && s !== "idle")
    .reduce((top, s) => (placeOf(s) < placeOf(top) ? s : top), null);
}

// The glyph of a request, by the verb it starts with. Another first word gets
// none: nothing is guessed about what is asked.
export function requestIcon(text) {
  if (/^edit\b/i.test(text)) return `${glyphs}pencil.svg`;
  if (/^run\b/i.test(text)) return "icons/shell.svg";
  if (/^read\b/i.test(text)) return `${glyphs}file-text.svg`;
  if (/^open\b.*\blink\b/i.test(text)) return `${glyphs}external-link.svg`;
  return null;
}

// How long ago, in one unit.
export function age(ms) {
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}

// How long a turn has run: 1:02, or 1:02:03.
export function elapsed(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const two = n => String(n).padStart(2, "0");
  const h = Math.floor(s / 3600);
  return h ? `${h}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`;
}
