// What the picker lists: every terminal of every tab, the helpers under the
// agent that started them, in the sidebar's order: pinned ones, then by what
// their state asks of the person, the last to change first.
import { STATES, asks, descendants, families, family, placeOf, reader } from "./reason.js";
import { telling } from "./name.js";
import { machineName } from "./here.js";

export const FILTERS = [
  ["all", "All", null],
  ["needs", "Needs you", "mods/workspace-chrome/user-exclamation.svg"],
  ["working", "Working", "mods/workspace-chrome/spinner.svg"],
  ["shells", "Shells", "icons/shell.svg"],
];

// A shell is called what its row and its pane's header call it, never its tab's name.
const nameOf = (pane, tab) => pane.name || (pane.program?.agent
  ? telling(pane) || (tab.named === false ? pane.program.name || tab.name : tab.name)
  : pane.program?.name || tab.name);

const matches = (row, f) => !f || [row.name, row.ctx.name, row.w.name, row.program?.name, machineName(row.machine), STATES[row.state]?.word]
  .join(" ").toLowerCase().includes(f);

const wanted = {
  all: () => true,
  // Requests only: a failed agent is not one that needs you (it still leads "All").
  needs: (row, kids) => asks(row.state) || kids.some((k) => asks(k.state)),
  working: (row, kids) => row.state === "working" || kids.some((k) => k.state === "working"),
  shells: (row) => !row.program?.agent,
};

// The rows to show, a row's helpers right after it. sidebar: the agents as the
// sidebar on screen has them, which orders those that are alike here.
export function listRows({ spaces, panes, agents, terminals, slots, links, filter = "all", query = "", now, sidebar = [] }) {
  const f = query.trim().toLowerCase();
  const look = reader(agents, terminals, slots, links, now);
  const found = families(terminals);
  const records = new Map(terminals.map((t) => [t.address, t]));
  const pinned = new Set(agents.filter((a) => a.pinned).map((a) => a.address));
  const paned = new Set(panes.map((p) => p.terminal).filter(Boolean));
  const groups = [];
  let order = 0;
  for (const w of spaces) {
    for (const ctx of w.tabs) {
      const mine = panes.filter((p) => p.tab === ctx.id && p.terminal);
      // A tab with no terminal (a mod's pane) is still a place to go to.
      for (const pane of mine.length ? mine : [null]) {
        const address = pane?.terminal ?? null;
        const kids = address ? descendants(found, address).filter((a) => !paned.has(a)) : [];
        const seen = address ? family(look, [address, ...kids]) : { state: null, since: null };
        const base = { w, ctx, machine: w.machine || null };
        const row = {
          ...base, kind: "term", address, program: pane?.program ?? null, order: order++,
          name: pane ? nameOf(pane, ctx) : ctx.name, state: seen.state,
          // A shell reports no turn: since its program changed, or it started.
          since: seen.since ?? records.get(address)?.status_ms ?? records.get(address)?.created_ms ?? null,
          many: mine.length > 1,
        };
        const helpers = kids.map((a) => {
          const k = records.get(a);
          return {
            ...base, kind: "helper", address: a, program: k.program ?? null,
            name: k.name || telling(k) || k.template || k.program?.name || a,
            state: look(a).state, since: look(a).since,
          };
        });
        if (!wanted[filter](row, helpers)) continue;
        const hit = helpers.filter((h) => matches(h, f));
        if (!matches(row, f) && !hit.length) continue;
        groups.push({ row, helpers: matches(row, f) ? helpers : hit });
      }
    }
  }
  const rank = ({ row }) => (pinned.has(row.address) ? 0 : placeOf(row.state));
  const at = new Map(sidebar.map((address, i) => [address, i]));
  const beside = (a, b) => (at.has(a.row.address) && at.has(b.row.address) ? at.get(a.row.address) - at.get(b.row.address) : 0);
  groups.sort((a, b) => rank(a) - rank(b) || beside(a, b) || (b.row.since ?? 0) - (a.row.since ?? 0) || a.row.order - b.row.order);
  return groups.flatMap(({ row, helpers }) => [row, ...helpers]);
}
