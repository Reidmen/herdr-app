// What `hc machine add` says about each thing it needs, as three named checks
// with the fix for the one that failed.

export const CHECKS = [
  ["reached", "Machine reached", "mods/workspace-chrome/monitor.svg"],
  ["login", "Login", "mods/workspace-chrome/key-round.svg"],
  ["core", "herdr-core found", "icons/shell.svg"],
];

// Something only a person can answer, in a terminal.
export const needsPerson = (why) => ["hc_missing", "incompatible", "login_needed", "auth_failed", "host_key"].includes(why?.kind)
  || /password|passphrase|host key|permission denied|login/i.test(why?.message ?? "");

// The check that failed, or null when hc didn't say which.
export function failedAt(why) {
  if (why.kind === "hc_missing" || why.kind === "incompatible") return "core";
  if (needsPerson(why)) return "login";
  return why.kind === "unreachable" || why.kind === "offline" ? "reached" : null;
}

// Each check's answer. result: "adding", "ok", or what hc refused with. Only
// what is known is claimed: checks after a failure haven't been made.
export function checkStates(result) {
  if (result === "ok") return ["ok", "ok", "ok"];
  if (result === "adding") return ["checking", "unchecked", "unchecked"];
  const at = CHECKS.findIndex(([id]) => id === failedAt(result));
  const bad = result.kind === "hc_missing" ? "missing" : result.kind === "incompatible" ? "old" : "refused";
  return CHECKS.map((_, i) => (at < 0 || i > at ? "unchecked" : i < at ? "ok" : bad));
}

// The exact command that lets a person past the failed check.
export function fixCommand(why, quoted) {
  return failedAt(why) === "reached" ? `ssh ${quoted}` : `hc machine add ${quoted}`;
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
