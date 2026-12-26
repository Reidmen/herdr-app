// Send Esc, and what became of it. The pane menu sends the key once; the pane
// header then watches the state the agent reports and says what happened.
// Nothing is sent again unless pressed. The menu and the three header mods
// carry this same file (scripts/send-esc.test.ts keeps the copies identical).

import { svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { run, shared, setShared } from "herdr";

const KEY = "esc.sent";
// How long an agent has to stop before it reads as still working, how long an
// end is told, and how long the offer to send again stays.
export const WAIT = 3000, SHOWN = 10000, OFFERED = 30000;

export function sendEsc(terminal, now = Date.now()) {
  const recent = Object.entries(shared(KEY) ?? {}).filter(([, at]) => now - at < OFFERED);
  setShared(KEY, { ...Object.fromEntries(recent), [terminal]: now });
  run("terminal.send_key", { keys: "escape", terminal });
}

// press: { at, told? } for one Esc. status: what the terminal reports now.
// "sent", "still", "stopped", "ended" (no agent reports there any more) or null.
export function outcome(press, status, now) {
  if (press.told) {
    // A new turn ends what was said about the last one.
    if (status === "working" || now - press.told.when >= SHOWN) return null;
    return press.told.word;
  }
  const age = now - press.at;
  if (age >= OFFERED) return null;
  if (status === "working") return age < WAIT ? "sent" : "still";
  // It asks or failed: that state speaks for itself.
  const word = status === "blocked" || status === "error" ? null : status ? "stopped" : "ended";
  press.told = { when: now, word };
  return word;
}

// What this header should say about `terminal`. `view` keeps the press it watches.
export function watch(view, terminal, status, now = Date.now()) {
  const at = shared(KEY)?.[terminal];
  if (!at) return null;
  if (view.press?.at !== at || view.press.terminal !== terminal) view.press = { at, terminal };
  return outcome(view.press, status, now);
}

// Time alone turns "Esc sent" into "Still working", so the header redraws while it watches.
export function tick(view, cx) {
  cx.timer.every(500, (cx) => {
    if (view.press && Date.now() - view.press.at < OFFERED + SHOWN) cx.notify();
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
