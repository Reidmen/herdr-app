// What one mod of a layout does for all the others: it asks hc how each machine
// is and this computer its name, notes the turns the person stopped, and puts
// the number of rows that need the person on the app's icon. The
// bar a layout always draws does it (sheet-tabs, terminals-bar, win98's taskbar,
// tabs), so it holds in every layout and right after a switch. They carry
// copies of shared/keeper.js; no other mod writes
// these keys or sets the badge.
// A machine whose adding was called off (machine-add) and that hc added after all is taken out here.
//   shared "machines.link":   machine -> hc's state, for reason.js's reader
//   shared "machines.listed": [{ name, state, since_ms, temporary, network }]

import { agents, checking, hc, machines, setBadge, setShared, shared, terminals, window } from "herdr";
import { learnHere } from "./here.js";
import { badgeCount, linksOf, reader, report } from "./reason.js";

// How often to ask while a machine is away, and while all are well (ms).
export const AWAY = 2000, WELL = 10000;
// How long after an Esc sent from Herdr (esc.js) the end of the turn is its doing.
const STOPS = 30000;
// How long `hc machine add` can still answer after it was called off: the app stops it at 30 s.
const LATE = 35000;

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
    this.cx = cx;
    this.marked = new Set();
    cx.spawn(learnHere);
    this.look(cx);
    cx.timer.every(1000, (cx) => { if (window()?.visible !== false) this.look(cx); });
  }

  // `hc machine ls` names the reason (reconnecting, needs a login) that machines() doesn't.
  look(cx, now = Date.now()) {
    const remote = machines().filter((m) => m.name);
    // What an earlier run left behind says nothing about now.
    if (!remote.length) return publish([]);
    const well = remote.every((m) => m.layout === "ready") && Object.values(shared("machines.link") ?? {}).every((s) => s === "connected");
    const late = Object.keys(shared("machines.unwanted") ?? {}).length > 0;
    if (this.asking || now - (this.asked ?? 0) < (well && !late ? WELL : AWAY)) return;
    this.asking = true;
    this.asked = now;
    cx.spawn(async () => {
      try {
        const r = await hc(["machine", "ls", "--json"]);
        if (r.code !== 0) return;
        const listed = JSON.parse(r.stdout).machines ?? [];
        await this.takeOut(listed, now);
        publish(listed);
      } catch {} finally {
        this.asking = false;
      }
    });
  }

  async takeOut(listed, now) {
    const unwanted = shared("machines.unwanted") ?? {};
    const kept = {};
    for (const [target, at] of Object.entries(unwanted)) {
      const added = listed.find((m) => [m.target, m.name, m.host].includes(target));
      if (added) await hc(["machine", "rm", added.name]).catch(() => null);
      else if (now - at < LATE) kept[target] = at;
    }
    if (Object.keys(kept).length !== Object.keys(unwanted).length) setShared("machines.unwanted", kept);
  }

  // Called from the bar's render, which runs again whenever what it reads changes.
  // A new copy always sets it once: the badge may still be the last layout's.
  count(listed = agents(), all = terminals(), look = reader(listed, all, machines(), shared("machines.link"), Date.now())) {
    if (checking()) return;
    this.stopped(all);
    const need = badgeCount(listed, all, look);
    if (need === this.badge) return;
    this.badge = need;
    setBadge(need ? String(need) : null);
  }

  // A turn that ended by the person's own Esc is no news to them: every client
  // reads it as seen, and Herdr as Idle (docs/labels.md).
  stopped(all, now = Date.now()) {
    for (const [address, sent] of Object.entries(shared("esc.sent") ?? {})) {
      if (now - sent.at >= STOPS || sent.turn == null) continue;
      const t = all.find((k) => k.address === address);
      const mark = `${address} ${t?.turn}`;
      if (!t || t.turn !== sent.turn + 1 || !["idle", "done"].includes(report(t)?.state) || this.marked.has(mark)) continue;
      this.marked.add(mark);
      this.cx.spawn(async () => {
        const saved = await hc(["label", address, `herdr.seen=${t.turn}`, `herdr.stopped=${t.turn}`]).then((r) => r.code === 0, () => false);
        if (!saved) this.marked.delete(mark);
      });
    }
  }
}
