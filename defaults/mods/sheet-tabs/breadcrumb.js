// What fits in Flat's bar: the project, a slash, its tabs, New and Changes in
// one line. As it narrows, New loses its word, then whole tabs go behind a
// count, then the tab on screen ends in an ellipsis, and last the project, which
// keeps eight letters. Nothing is ever cut in the middle.

// About how wide a word of 14 px is. What is drawn says its real width after.
const NARROW = /[ijl.,:;'"|!()[\]\-/ ftr1]/, WIDE = /[mwMWQOGD@%]/;
export const wordWidth = (text) => [...text].reduce((sum, c) => sum + (NARROW.test(c) ? 5 : WIDE.test(c) ? 11 : /[A-Z]/.test(c) ? 9.5 : 8), 0);

export const ICON = 23; // an icon and its gap
export const PAD = 17; // what lies between two tabs, half on each side
export const LONGEST = 170; // a tab's words; the project's may be 200
export const COUNT = 44; // "‹ 12" with its margin
const SLASH = 22, NEW = 17 + ICON;
export const LEAST = ICON + 8 * 8;

// room: from the project's start to where the right side begins. project: its
// width with its icon. tabs: each tab's width with its padding, in order.
// word: New's. Returns the widths to keep to, and the tabs shown: from..to.
export function fit({ room, project, tabs, active, word }) {
  const all = tabs.reduce((sum, w) => sum + w, 0);
  const said = project + SLASH + all + NEW + word <= room;
  const free = room - SLASH - NEW - (said ? word : 0);
  const at = Math.max(0, active);
  const counts = (from, to) => (from > 0 ? COUNT : 0) + (to < tabs.length - 1 ? COUNT : 0);
  const own = tabs[at] ?? 0;
  // The tab on screen and the project share what there is.
  const named = Math.min(project, Math.max(Math.min(project, LEAST), free - own - counts(at, at)));
  let from = at, to = at, sum = Math.min(own, Math.max(0, free - named - counts(at, at)));
  const holds = (f, l, w) => sum + w + counts(f, l) <= free - named;
  // From the first tab on where that reaches it, so tabs keep their places.
  while (from > 0 && holds(from - 1, to, tabs[from - 1])) sum += tabs[--from];
  while (to < tabs.length - 1 && holds(from, to + 1, tabs[to + 1])) sum += tabs[++to];
  return { said, project: named, from, to, active: Math.min(own, Math.max(0, free - named - counts(from, to))) };
}
