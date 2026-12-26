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
  offline: ["can't be reached", "in"],
  reconnecting: ["can't be reached", "in"],
  refused: ["can't be reached", "in"],
};

// end.name is the program, with what it is on in brackets: "Codex (Add retry jitter)".
export function question(end, state) {
  const [, who, task] = /^(.+?) \((.+)\)$/s.exec(end.name) ?? [null, end.name, null];
  const [doing, on] = DOING[state] ?? ["is running", "in"];
  const what = !task ? doing : on ? `${doing} ${on} "${task}"` : `${doing} "${task}"`;
  return `${who}${end.helper ? ", a helper," : ""} ${what}.\nClosing ends it.`;
}
