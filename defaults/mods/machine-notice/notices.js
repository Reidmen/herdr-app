// Which machines are worth a notice right now, and what each one says.
import { linkOf, linksOf } from "./reason.js";

// A machine is often away for a moment while it dials: say nothing until it
// has been gone this long (ms).
export const SETTLE = 3000;
// How long "is connected" stays.
export const BACK = 4000;

const two = (n) => String(n).padStart(2, "0");

// "09:12", with the day when it isn't today.
export function clock(ms, now) {
  if (!ms) return null;
  const d = new Date(ms);
  const day = new Date(now).toDateString() === d.toDateString() ? "" : `${d.getDate()}.${d.getMonth() + 1}. `;
  return `${day}${two(d.getHours())}:${two(d.getMinutes())}`;
}

// seen: name -> { since (first seen away here), state, told }, kept between
// looks. listed: `hc machine ls`. slots: machines(). holds(name): whether the
// person has a space or an agent there. Returns the notices.
// A herd lists every machine of its members, and most sleep most of the time:
// one of them is told of when it wants a login, which only the person can give,
// or when something of the person's is out of reach with it.
export function notices(seen, listed, slots, now, holds = () => false) {
  const links = linksOf({ machines: listed });
  const out = [];
  const names = new Set();
  for (const m of listed) {
    if (m.temporary) continue;
    const state = linkOf(m.name, slots, links);
    if (m.network && state && state !== "refused" && !holds(m.name)) continue;
    names.add(m.name);
    const before = seen[m.name];
    if (state) {
      const entry = seen[m.name] = { at: before?.state ? before.at : now, state, told: before?.told };
      if (now - entry.at < SETTLE) continue;
      entry.told = true;
      out.push({ name: m.name, state, since: clock(m.since_ms ?? entry.at, now) });
    } else if (before?.told) {
      const at = before.state ? now : before.at;
      if (now - at < BACK) {
        seen[m.name] = { at, state: null, told: true };
        out.push({ name: m.name, state: "connected", since: null });
      } else delete seen[m.name];
    } else delete seen[m.name];
  }
  for (const name of Object.keys(seen)) if (!names.has(name)) delete seen[name];
  return out;
}

// One card for everything that happened alike, however many machines it happened
// to: { state, names, since }. What needs the person comes first.
const ORDER = ["refused", "offline", "reconnecting", "connected"];
export function cards(found) {
  return ORDER.flatMap((state) => {
    const alike = found.filter((n) => n.state === state);
    return alike.length ? [{ state, names: alike.map((n) => n.name), since: alike[0].since }] : [];
  });
}

// The sentence of a card for several machines, and which they are.
export function sums({ state, names, tried }) {
  const said = { offline: tried ? "are still offline" : "are offline", connected: "are connected" }[state];
  return [said ? `${names.length} machines ${said}` : words({ state })[0], names.join(", ")];
}

// The sentence and the line under it. tried: when a Retry was in vain.
export function words(notice) {
  const { name, state, since, tried } = notice;
  if (state === "offline" && tried) return [`${name} is still offline`, `Tried ${tried}`];
  if (state === "offline") return [`${name} is offline`, since ? `Since ${since}` : null];
  if (state === "reconnecting") return ["Reconnecting", name];
  if (state === "refused") return ["Key refused", name];
  return [`${name} is connected`, null];
}
