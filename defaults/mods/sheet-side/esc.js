// Send Esc, and what became of it. The pane menu sends the key once; the pane
// header then watches the state the agent reports and says what happened.
// Nothing is sent again unless pressed. The menus and the header mods carry
// this same file (scripts/copies.test.ts keeps the copies identical).

import { svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { machines, run, shared, setShared, terminals } from "herdr";
import { away, calls, linkOf, machineOf } from "./reason.js";

const KEY = "esc.sent";
// How long an agent has to stop before it reads as still working, how long an
// end is told, and how long the offer to send again stays.
export const WAIT = 3000, SHOWN = 10000, OFFERED = 30000;

// Core's count of finished turns (it goes up each time the agent stops working).
const turnOf = (terminal) => terminals().find((t) => t.address === terminal)?.turn ?? null;

// The turn goes with the press: a surface first drawn later can tell that turn from the next.
export function sendEsc(terminal, now = Date.now()) {
  const recent = Object.entries(shared(KEY) ?? {}).filter(([, sent]) => now - sent.at < OFFERED);
  setShared(KEY, { ...Object.fromEntries(recent), [terminal]: { at: now, turn: turnOf(terminal) } });
  run("terminal.send_key", { keys: "escape", terminal });
}

// press: { at, turn, told?, over? } for one Esc. seen: { state, since, turn } now,
// the state as reason.js reads it.
// "sent", "still", "stopped", "ended" (no agent reports there any more) or null.
export function outcome(press, { state, since = null, turn = null }, now) {
  if (press.over) return null;
  // Out of reach: what it does now is unknown, and Offline says so.
  if (away(state)) return null;
  const working = state === "working";
  // Stopping counts the turn up by one. Working after that is another turn's work.
  const later = turn !== null && press.turn != null && turn > press.turn + (working ? 0 : 1);
  // What calls the person speaks for itself, and a new turn ends what was said
  // about the last one: for good, whatever comes next.
  if (calls(state) || later || (working && press.told)) {
    press.over = true;
    return null;
  }
  const age = now - press.at;
  if (working) return age < WAIT ? "sent" : age < OFFERED ? "still" : null;
  if (!press.told) {
    if (age >= OFFERED) return null;
    // Told from when it stopped, not from when this surface was first drawn.
    press.told = { when: Math.min(now, Math.max(press.at, since ?? now)), word: state ? "stopped" : "ended" };
  }
  return now - press.told.when < SHOWN ? press.told.word : null;
}

// What a surface should say about `terminal`. `view` keeps the press it watches;
// `seen` is what reason.js's reader said of it.
export function watch(view, terminal, seen, now = Date.now()) {
  const sent = shared(KEY)?.[terminal];
  if (!sent?.at) return null;
  if (view.press?.at !== sent.at || view.press.terminal !== terminal) view.press = { ...sent, terminal };
  // A machine that is away may list no terminal at all: that isn't an end.
  if (!seen.state && linkOf(machineOf(terminal), machines(), shared("machines.link"))) return null;
  return outcome(view.press, { ...seen, turn: turnOf(terminal) }, now);
}

// Time alone turns "Esc sent" into "Still working", so the header redraws while it watches.
export function tick(view, cx) {
  cx.timer.every(500, (cx) => {
    if (view.press && !view.press.over && Date.now() - view.press.at < OFFERED + SHOWN) cx.notify();
  });
}

export const SAYS = {
  sent: ["square", "Esc sent"],
  still: ["spinner", "Still working"],
  stopped: ["circle", "Stopped"],
  ended: ["circle", "Ended"],
};

// The narrowest header that holds the words; below it the glyph and the pill say it.
export const NARROW = 420;

export function note(t, word, id, pill, terminal, narrow) {
  if (!word) return null;
  const [icon, text] = SAYS[word];
  const still = word === "still";
  const glyph = svg(`mods/workspace-chrome/${icon}.svg`).size(16).flex_none();
  return h_flex().id(id).flex_none().gap(6).items_center().text_color(still ? t.working : t.muted)
    .child(still ? glyph.text_color(t.working).spin(1600) : glyph.text_color(t.muted))
    .when(!(narrow && still), (el) => el.child(text))
    .when(still, (el) => el.child(pill(t, `${id}-again`, "square", narrow ? "Send Esc" : "Send Esc again", (_e, cx) => {
      cx.stop_propagation();
      sendEsc(terminal);
    }, { small: true, passive: true })));
}
