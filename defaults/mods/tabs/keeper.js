// What one mod of a layout does for all the others: it asks hc how each machine
// is, and puts the number of rows that need the person on the app's icon. The
// bar a layout always draws does it (sheet-tabs, terminals-bar, win98's taskbar,
// tabs), so it holds in every layout and right after a switch. They carry
// identical copies of this file (scripts/copies.test.ts); no other mod writes
// these keys or sets the badge.
//   shared "machines.link":   machine -> hc's state, for reason.js's reader
//   shared "machines.listed": [{ name, state, since_ms, temporary, network }]

import { agents, checking, hc, machines, setBadge, setShared, shared, terminals, window } from "herdr";
import { badgeCount, linksOf, reader } from "./reason.js";

// How often to ask while a machine is away, and while all are well (ms).
export const AWAY = 2000, WELL = 10000;

// Shared values are saved and redraw their readers: write only news.
function publish(listed) {
  const known = listed.map(({ name, state, since_ms = null, temporary = false, network = null }) => ({ name, state, since_ms, temporary, network }));
  for (const [key, value] of [["machines.link", linksOf({ machines: known })], ["machines.listed", known]]) {
    if (JSON.stringify(value) !== JSON.stringify(shared(key))) setShared(key, value);
  }
}

export class Keeper {
  constructor(cx) {
    if (checking()) return;
    this.look(cx);
    cx.timer.every(1000, (cx) => { if (window()?.visible !== false) this.look(cx); });
  }

  // `hc machine ls` names the reason (reconnecting, needs a login) that machines() doesn't.
  look(cx, now = Date.now()) {
    const remote = machines().filter((m) => m.name);
    // What an earlier run left behind says nothing about now.
    if (!remote.length) return publish([]);
    const well = remote.every((m) => m.layout === "ready") && Object.values(shared("machines.link") ?? {}).every((s) => s === "connected");
    if (this.asking || now - (this.asked ?? 0) < (well ? WELL : AWAY)) return;
    this.asking = true;
    this.asked = now;
    cx.spawn(async () => {
      try {
        const r = await hc(["machine", "ls", "--json"]);
        if (r.code === 0) publish(JSON.parse(r.stdout).machines ?? []);
      } catch {} finally {
        this.asking = false;
      }
    });
  }

  // Called from the bar's render, which runs again whenever what it reads changes.
  // A new copy always sets it once: the badge may still be the last layout's.
  count(listed = agents(), all = terminals(), look = reader(listed, all, machines(), shared("machines.link"), Date.now())) {
    if (checking()) return;
    const need = badgeCount(listed, all, look);
    if (need === this.badge) return;
    this.badge = need;
    setBadge(need ? String(need) : null);
  }
}
