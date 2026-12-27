// What `hc machine add` says about each thing it needs, as named checks with
// the way past the one that failed.
//
// It makes them in one go: a single ssh call reaches the machine, logs in and
// starts herdr-core there, and it answers once, at the end. So while it runs
// only the first can be said to be on its way, and nothing is ticked before
// the answer.

// id, what it is called while open or failed, what it is called once passed.
export const CHECKS = [
  ["reached", "Machine", "Machine reached", "mods/workspace-chrome/monitor.svg"],
  ["login", "Login", "Logged in", "mods/workspace-chrome/key-round.svg"],
  ["core", "herdr-core", "herdr-core found", "icons/shell.svg"],
];

const LOGIN = ["login_needed", "needs_login", "auth_failed", "host_key"];
// Something only a person can answer, in a terminal.
export const needsPerson = (why) => ["hc_missing", "incompatible", ...LOGIN].includes(why?.kind)
  || /password|passphrase|host key|permission denied|login/i.test(why?.message ?? "");

// The check that failed, or null when hc didn't say which.
export function failedAt(why) {
  if (why.kind === "hc_missing" || why.kind === "incompatible") return "core";
  if (needsPerson(why)) return "login";
  return why.kind === "unreachable" || why.kind === "offline" ? "reached" : null;
}

// ssh's own words for a name that leads nowhere.
export const unknownName = (why) => failedAt(why) === "reached"
  && /resolve hostname|name or service not known|nodename nor servname|no such host|no address associated/i.test(why.message ?? "");

// The checks reached so far, each { id, label, icon, state }. result: "adding",
// "ok", or what hc refused with. One after a failure hasn't been made: it isn't listed.
export function checkRows(result) {
  const row = ([id, open, passed, icon], state) => ({ id, label: state === "ok" ? passed : open, icon, state });
  if (result === "ok") return CHECKS.map((check) => row(check, "ok"));
  if (result === "adding") return [row(CHECKS[0], "checking")];
  const at = CHECKS.findIndex(([id]) => id === failedAt(result));
  if (at < 0) return [row(CHECKS[0], "failed")];
  const bad = { hc_missing: "missing", incompatible: "old" }[result.kind] ?? (at > 0 ? "refused" : unknownName(result) ? "unknown" : "silent");
  return CHECKS.slice(0, at + 1).map((check, i) => row(check, i < at ? "ok" : bad));
}

// How it stands with the machine, in one line that names it.
export function outcome(result, name) {
  if (result === "ok") return `${name} is connected`;
  if (result === "adding") return `Connecting to ${name}`;
  if (result.kind === "hc_missing") return `${name} has no herdr-core`;
  if (result.kind === "incompatible") return `herdr-core on ${name} is too old`;
  const at = failedAt(result);
  if (at === "login") return `${name} refused the login`;
  if (at === "reached") return unknownName(result) ? `${name} was not found` : `${name} did not answer`;
  return `${name} was not added`;
}

// What to do about it: { command } to run and then retry, or { text } where no
// command helps. known: hc has the machine already, so its login can be
// repeated; for one that isn't added, `hc machine login` answers "unknown
// machine", and adding it in a terminal is what asks for the password.
export function wayPast(why, target, quoted, known = false) {
  const at = failedAt(why);
  if (at === "login") return { command: `hc machine ${known ? "login" : "add"} ${quoted}` };
  if (at === "core") return { command: `hc machine add ${quoted}` };
  if (unknownName(why)) return { text: "Check the name, then retry." };
  if (at === "reached") return { command: `ssh ${quoted}` };
  const said = (why.message ?? "").split("\n", 1)[0].trim();
  return { text: said ? said.replace(/^./, (c) => c.toUpperCase()).replace(/[^.!?]$/, "$&.") : "It was not added." };
}

// What runs on a connected machine: a mark and a count for each program.
export function found(terminals, machine) {
  const groups = new Map();
  for (const t of terminals) {
    if (t.state !== "live" || !t.address.startsWith(`${machine}/`)) continue;
    const agent = t.program?.agent;
    const key = agent ? t.program.key : "shell";
    const group = groups.get(key) ?? { key, name: agent ? t.program.name : "Terminals", icon: agent ? t.program.icon : "icons/shell.svg", tint: agent ? t.program.tint : true, count: 0 };
    group.count++;
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => (a.key === "shell") - (b.key === "shell") || b.count - a.count);
}
