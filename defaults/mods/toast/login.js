// The way back in to a machine that refused the key: its login runs in a space
// of its own on this computer (machine ""), since the machine that refuses can't
// run it. Mods that offer Log in carry copies of shared/login.js.
import { panes, run, spaces, terminals } from "herdr";

// One space for each machine's login: a login that is still asking is shown
// again, and one that is over makes room for the next.
export function logIn(name) {
  const title = `Log in to ${name}`;
  const mine = spaces().filter((s) => !s.machine && s.name === title);
  const all = terminals();
  // What is no shell at its prompt still runs: the login, or what the person started there.
  const going = mine.find((s) => panes().some((p) => p.terminal && s.tabs.some((tab) => tab.id === p.tab)
    && !all.find((t) => t.address === p.terminal)?.program?.shell));
  if (going) {
    run("space.select", { id: going.id });
    // It asks there, also when that space was on screen already.
    return run("pane.focus", {});
  }
  run("space.new", { machine: "", name: title, argv: ["hc", "machine", "login", name] });
  // Asked about, as any close, if more is behind that prompt.
  for (const old of mine) run("space.close", { id: old.id });
}
