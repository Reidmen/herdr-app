// What a close question says of the one program it ends: who, what it is
// doing now, on what, and on a line of its own what closing does to it.
const DOING = {
  permission: ["is asking for permission", "in"],
  question: ["has a question", "in"],
  signin: ["needs you to sign in", "for"],
  needs: ["is waiting for you", "in"],
  error: ["stopped on an error", "in"],
  working: ["is working", "on"],
  done: ["has finished", null],
  idle: ["is idle", "in"],
};
// What became of its machine since: nothing there can be ended until it is back.
const LOST = { offline: "is offline", reconnecting: "is reconnecting", refused: "refused the key" };
export const lost = (state) => state in LOST;
export const beyond = (machine, state, who = "What runs there") => `${machine} ${LOST[state]}.\n${who} can't be ended until it is back.`;

// end.name is the program, with what it is on in brackets: "Codex (Add retry jitter)".
export function question(end, state, machine = "Its machine") {
  const [, who, task] = /^(.+?) \((.+)\)$/s.exec(end.name) ?? [null, end.name, null];
  if (lost(state)) return beyond(machine, state, who);
  // It ended by itself while the question was open.
  if (state === "ended") return `${who} has ended.\nClosing ends nothing more.`;
  const [doing, on] = DOING[state] ?? ["is running", "in"];
  const what = !task ? doing : on ? `${doing} ${on} "${task}"` : `${doing} "${task}"`;
  return `${who}${end.helper ? ", a helper," : ""} ${what}.\nClosing ends it.`;
}
