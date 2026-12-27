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

// What the person does: closing what they see, or ending one program (Herdr 98's
// End Task), and what its red pill says.
export const CLOSING = { does: "Closing", label: "End and close" };
export const ENDING = { does: "This", label: "End it" };

// end.name is the program, with what it is on in brackets: "Codex (Add retry jitter)".
export function question(end, state, machine = "Its machine", act = CLOSING) {
  const [, who, task] = /^(.+?) \((.+)\)$/s.exec(end.name) ?? [null, end.name, null];
  if (lost(state)) return beyond(machine, state, who);
  // It ended by itself while the question was open.
  if (state === "ended") return `${who} has ended.\n${act.does} ends nothing more.`;
  // Where nobody can see what it opened, on another machine say, its screen tells.
  if (end.unread && end.held) return `${who} may have an editor or a pager open.\n${act.does} ends it.`;
  // A shell whose jobs can't be seen from here.
  if (end.unread) return `${who} may still run something behind its prompt.\n${act.does} ends it.`;
  const [doing, on] = DOING[state] ?? ["is running", "in"];
  const what = !task ? doing : on ? `${doing} ${on} "${task}"` : `${doing} "${task}"`;
  // Its shell passes no hangup on to it (dash).
  return `${who}${end.helper ? ", a helper," : ""} ${what}.\n${act.does} ${end.stays ? "may not end" : "ends"} it.`;
}
