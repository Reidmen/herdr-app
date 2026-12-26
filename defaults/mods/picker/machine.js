// A machine's name where there is little room for it: cut in the middle, so that
// the part it does not share with another machine stays in sight. What draws it
// tells the whole name in its tooltip. Mods carry copies of shared/machine.js.
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { machines } from "herdr";
import { here, machineName } from "./here.js";

// Names that start alike for this long read the same once their ends are cut.
const ALIKE = 6;

// [what may be cut, what stays]: "build-server-eu-west" and "-2" beside
// "build-server-eu-west-1". A name that starts as no other does is cut at its end.
export function tellApart(name, others) {
  let from = name.length;
  for (const other of others) {
    if (other === name) continue;
    let same = 0;
    while (same < name.length && name[same] === other[same]) same++;
    if (same >= ALIKE) from = Math.min(from, same);
  }
  if (from === name.length) return [name, ""];
  // The whole part that differs, with the dash before it; in one word, its whole number.
  const dash = name.slice(0, from + 1).search(/[-_.][^-_.]*$/);
  while (dash < 0 && /\d/.test(name[from - 1])) from--;
  const cut = dash > 0 ? dash : from;
  return [name.slice(0, cut), name.slice(cut)];
}

// machine: its name, null for this computer. As wide as it may be; both parts
// give way only when even the end finds no room.
export function machineLabel(machine) {
  const [start, end] = tellApart(machineName(machine), [here(), ...machines().map((m) => m.name).filter(Boolean)]);
  const label = h_flex().min_w(0).child(div().min_w(0).text_right().truncate().child(start));
  return end ? label.child(div().flex_none().max_w(110).truncate().child(end)) : label;
}
