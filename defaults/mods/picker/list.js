// What the picker lists: every terminal of every tab, the helpers under the
// agent that started them, those that call the person first, then by recency.
import { STATES, asks, calls, descendants, families, family, placeOf, reader } from "./reason.js";

export const FILTERS = [
  ["all", "All", null],
  ["needs", "Needs you", "mods/workspace-chrome/user-exclamation-filled.svg"],
  ["working", "Working", "mods/workspace-chrome/spinner.svg"],
  ["shells", "Shells", "icons/shell.svg"],
];

// An agent's title without the status mark programs put before it.
const clean = (s) => (s ?? "").replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}]+/u, "").replace(/^\[ [!.] \] /, "").trim();

// What the agent says it is doing, when that says more than its name.
function telling(t) {
  const live = clean(t.title);
  const path = /^[~/]|^[A-Za-z]:\\/.test((t.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  return live && !path && !live.includes("@") && live !== (t.terminal ?? t.address)
    && live !== t.program?.name && live.toLowerCase() !== t.program?.key ? live : "";
}

const nameOf = (pane, tab) => pane.name || (pane.program?.agent ? telling(pane) : "")
  || (tab.named === false ? pane.program?.name || tab.name : tab.name);

const matches = (row, f) => !f || [row.name, row.ctx.name, row.w.name, row.program?.name, row.machine, STATES[row.state]?.word]
  .join(" ").toLowerCase().includes(f);

const wanted = {
  all: () => true,
  // Requests only: a failed agent is not one that needs you (it still leads "All").
  needs: (row, kids) => asks(row.state) || kids.some((k) => asks(k.state)),
  working: (row, kids) => row.state === "working" || kids.some((k) => k.state === "working"),
  shells: (row) => !row.program?.agent,
};

// The rows to show, a row's helpers right after it.
export function listRows({ spaces, panes, agents, terminals, slots, links, filter = "all", query = "", now }) {
  const f = query.trim().toLowerCase();
  const look = reader(agents, terminals, slots, links, now);
  const found = families(terminals);
  const records = new Map(terminals.map((t) => [t.address, t]));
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
        const base = { w, ctx, machine: w.machine || "This computer" };
        const row = {
          ...base, kind: "term", address, program: pane?.program ?? null, order: order++,
          name: pane ? nameOf(pane, ctx) : ctx.name, state: seen.state, since: seen.since,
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
  const rank = ({ row }) => (calls(row.state) ? placeOf(row.state) : 3);
  groups.sort((a, b) => rank(a) - rank(b) || (b.row.since ?? 0) - (a.row.since ?? 0) || a.row.order - b.row.order);
  return groups.flatMap(({ row, helpers }) => [row, ...helpers]);
}
