// Send Esc, and what became of it. The pane menu sends the key once. While the
// agent works on, a note over the pane says so and offers to send it again; once
// it stopped, its row says that for a while and its state says the rest.
// Nothing is sent again unless pressed. The menus and the header mods carry
// copies of shared/esc.js, and so do the bars, which send it (keeper.js).

import { hc, machines, notify, paneNote, shared, setShared, terminals } from "herdr";
import { away, calls, linkOf, machineOf } from "./reason.js";

const KEY = "esc.sent", ASKED = "esc.asked";
// How long an agent has to stop before it reads as still working, how long an
// end is told, and how long the offer to send again stays.
export const WAIT = 3000, SHOWN = 10000, OFFERED = 30000;
// How long a press waits for the bar to take it. Whoever sends one says every BEAT
// that they still wait for the core; ALIVE after the last time they are gone.
export const TAKE = 300, BEAT = 400, ALIVE = 1500;
const STEP = 50, BAR = "bar";

// Core's count of finished turns (it goes up each time the agent stops working).
const turnOf = (terminal) => terminals().find((t) => t.address === terminal)?.turn ?? null;

// Everything a menu or a header waits for ends with it, whoever is said to own the
// wait, and what they keep between two openings stays. So the bar a layout always
// draws presses the key and hears the answer, and what is on its way stands where
// all can read it, and only as long as somebody is at it: nothing that went, a
// menu, a bar or Herdr itself, holds the next press back.
//   shared "esc.asked": terminal -> { at, turn, seen, by? }
//     at: when it was asked for. by: who sends it. seen: when they last said so.
const asked = (terminal) => shared(ASKED)?.[terminal] ?? null;
const alive = (ask) => Boolean(ask) && Date.now() - ask.seen < ALIVE;
function put(terminal, ask) {
  const { [terminal]: now, ...others } = shared(ASKED) ?? {};
  if (ask || now) setShared(ASKED, ask ? { ...others, [terminal]: { ...ask, seen: Date.now() } } : others);
}

// The core presses the key, also in a terminal no pane shows, and answers. Only
// an Esc that went is told of; one that didn't is said in a notice.
// The turn goes with the press: a surface first drawn later can tell that turn from the next.
async function press(cx, terminal, by) {
  const ask = { ...asked(terminal), by }, mine = () => asked(terminal)?.at === ask.at;
  put(terminal, ask);
  let over = false;
  cx.spawn(async (cx) => {
    for (;;) {
      await cx.sleep(BEAT);
      if (over || !mine()) return;
      put(terminal, ask);
    }
  });
  const went = await hc(["keys", terminal, "esc"]).then((answer) => answer.code === 0, () => false);
  over = true;
  if (went) {
    const at = Date.now();
    const recent = Object.entries(shared(KEY) ?? {}).filter(([, sent]) => at - sent.at < OFFERED);
    setShared(KEY, { ...Object.fromEntries(recent), [terminal]: { at, turn: ask.turn } });
  } else notify({ title: "Esc was not sent", body: "The terminal did not answer.", level: "error" });
  if (mine()) put(terminal, null);
}

// The bar's side: sends what was asked for since, and takes away what nobody is at
// any more: a press is for now. fresh: the bar just started, and one before it is gone.
export function takeEsc(cx, fresh = false) {
  for (const [terminal, ask] of Object.entries(shared(ASKED) ?? {})) {
    if (!alive(ask) || (fresh && ask.by === BAR)) put(terminal, null);
    else if (!ask.by) cx.spawn((cx) => press(cx, terminal, BAR));
  }
}

// `done` is called once nothing here has to stay for it: the bar has it, or, in a
// layout without one, the answer is in. While one is on its way another press
// adds none: two in a row mean something else to an agent.
export function sendEsc(cx, terminal, done) {
  const going = asked(terminal);
  if (alive(going)) return going.by === BAR ? done?.() : undefined;
  const at = Math.max(Date.now(), (going?.at ?? 0) + 1);
  put(terminal, { at, turn: turnOf(terminal) });
  cx.spawn(async (cx) => {
    for (let waited = 0; waited < TAKE; waited += STEP) {
      await cx.sleep(STEP);
      const ask = asked(terminal);
      if (ask?.at !== at || ask.by) return done?.();
    }
    await press(cx, terminal, "menu");
    done?.();
  });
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
  view.seen = seen;
  // A machine that is away may list no terminal at all: that isn't an end.
  if (!seen.state && linkOf(machineOf(terminal), machines(), shared("machines.link"))) return null;
  return outcome(view.press, { ...seen, turn: turnOf(terminal) }, now);
}

const drawing = (name) => `mods/workspace-chrome/${name}.svg`;

// What the pane says while an Esc is on its way: how long the turn has run, then
// that it still does. Each offers to send the key again. Herdr takes the note
// down when the agent's state changes.
function offer(view, cx) {
  const { press, seen } = view;
  const word = watch(view, press.terminal, seen);
  const said = `${press.at} ${word}`;
  if ((word !== "sent" && word !== "still") || view.offered === said) return;
  view.offered = said;
  const still = word === "still";
  cx.spawn(async (cx) => {
    const heard = await paneNote(press.terminal, {
      ...(still || !seen.since ? { text: SAYS[word][1] } : { since: seen.since }),
      icon: drawing("spinner"), color: "working", spin: true,
      action: { icon: drawing("square"), label: still ? "Send Esc again" : "Send Esc" },
      ms: OFFERED - (Date.now() - press.at),
    });
    if (heard === "pressed") sendEsc(cx, press.terminal);
  });
}

// For the header of a pane, which draws nothing of it: its render reads the press
// (watch), and time alone turns one that was sent into "Still working".
export function tick(view, cx) {
  cx.timer.every(250, (cx) => {
    if (!view.press || view.press.over || Date.now() - view.press.at >= OFFERED + SHOWN) return;
    offer(view, cx);
  });
}

export const SAYS = {
  sent: ["square", "Esc sent"],
  still: ["spinner", "Still working"],
  stopped: ["circle", "Stopped"],
  ended: ["circle", "Ended"],
};
