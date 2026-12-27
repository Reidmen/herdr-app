// What one mod of a layout does for all the others: it asks hc how each machine
// is and this computer its name, notes the turns the person stopped, and puts
// the number of rows that need the person on the app's icon. The
// bar a layout always draws does it (sheet-tabs, terminals-bar, win98's taskbar,
// tabs), so it holds in every layout and right after a switch. They carry
// copies of shared/keeper.js; no other mod writes
// these keys or sets the badge.
// It also runs hc for a machine that is being added (adding.js) and for an Esc a
// menu sends (esc.js), as it outlives the page and the menu.
//   shared "machines.link":   machine -> hc's state, for reason.js's reader
//   shared "machines.listed": [{ name, state, since_ms, temporary, network }]

import { agents, checking, hc, machines, setBadge, setShared, shared, terminals, window } from "herdr";
import { addFor, adding, put, takeOut } from "./adding.js";
import { takeEsc } from "./esc.js";
import { learnHere } from "./here.js";
import { badgeCount, linksOf, reader, report } from "./reason.js";

// How often to ask while a machine is away, and while all are well (ms).
export const AWAY = 2000, WELL = 10000;
// How long after an Esc sent from Herdr (esc.js) the end of the turn is its doing.
const STOPS = 30000;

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
    // Asked for in an earlier run or under another layout, whose bar heard hc: what
    // became of them stays as it is, and nothing is added now.
    for (const [target] of adding()) put(target, null);
    takeEsc(cx, true);
    cx.spawn(learnHere);
    this.look(cx);
    this.adds();
    cx.timer.every(1000, (cx) => { this.adds(); if (window()?.visible !== false) this.look(cx); });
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
        if (r.code !== 0) return;
        publish(JSON.parse(r.stdout).machines ?? []);
      } catch {} finally {
        this.asking = false;
      }
    });
  }

  // Starts what a page or a menu asked for since; read in the bar's render, so at once.
  adds() {
    takeEsc(this.cx);
    for (const [target, ask] of adding()) {
      if (ask.answer) {
        // Called off when hc had just answered, by a page that closed at once.
        if (ask.off && !ask.leaving) this.cx.spawn(() => takeOut(target));
      } else if (ask.taken) continue;
      else if (ask.off) put(target, null);
      else this.cx.spawn(() => addFor(target));
    }
  }

  // Called from the bar's render, which runs again whenever what it reads changes.
  // A new copy always sets it once: the badge may still be the last layout's.
  count(listed = agents(), all = terminals(), look = reader(listed, all, machines(), shared("machines.link"), Date.now())) {
    if (checking()) return;
    this.adds();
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
