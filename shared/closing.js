// What a menu's Close says: what ends with it. Mods whose menu closes something
// carry copies of shared/closing.js.
import { terminals } from "herdr";

// "Close pane, ends Codex": a row that ends something says so. ends: what the
// close question would name (wouldEnd), or null.
export function closing(label, ends) {
  const running = (ends ?? []).filter((end) => end.runs);
  if (!running.length) return label;
  const all = terminals();
  const agent = (end) => !end.job && Boolean(all.find((t) => t.address === end.terminal)?.program?.agent);
  if (running.length > 1) return `${label}, ends ${running.length} ${running.every(agent) ? "agents" : "programs"}`;
  // An agent without what it is on, a program without what it was given.
  const [end] = running;
  return `${label}, ends ${agent(end) ? end.name.replace(/ \(.*\)$/s, "") : end.name.split(" ")[0]}`;
}
