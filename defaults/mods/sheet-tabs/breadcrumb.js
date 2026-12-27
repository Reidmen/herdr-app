// What fits in the bar: the project, a slash, its tabs, New and Changes in
// one line. As it narrows, New loses its word, then whole tabs go behind a
// count, then the tab on screen ends in an ellipsis and the project keeps eight
// letters. Where even that leaves the tab no name (a narrow window with Changes
// open), New goes, then the project, then the counts: that there are other tabs is
// said for as long as it can be. The tab on screen and the button that closes the
// panel always stay. Nothing is ever cut in the middle.

// About how wide a word of 14 px is. What is drawn says its real width after.
const NARROW = /[ijl.,:;'"|!()[\]\-/ ftr1]/, WIDE = /[mwMWQOGD@%]/;
export const wordWidth = (text) => [...text].reduce((sum, c) => sum + (NARROW.test(c) ? 5 : WIDE.test(c) ? 11 : /[A-Z]/.test(c) ? 9.5 : 8), 0);

export const ICON = 23; // an icon and its gap
export const PAD = 17; // what lies between two tabs, half on each side
export const LONGEST = 170; // a tab's words
export const PROJECT = 200; // the project's
export const COUNT = 44; // "‹ 12" with its margin
const SLASH = 22, NEW = 17 + ICON;
export const LEAST = ICON + 8 * 8;
// The tab on screen, with its name still to be read.
export const NAMED = PAD + LEAST;
// A name cut for the counts beside it still has about six letters.
export const BRIEF = PAD + 48;
// The least that is still a tab: two letters and the ellipsis.
export const HELD = PAD + 27;

// room: from the project's start to where the right side begins. project: its
// width with its icon. tabs: each tab's width with its padding, in order.
// plain: the width of the tab on screen without its icons, as when it is the
// only one. word: New's. Returns the widths to keep to (a project of 0 isn't drawn), the
// tabs shown: from..to, whether New (add) and the counts are, and whether the tab
// is left without its icons (bare), for its name. The tab never goes below HELD, also
// where room is less, or less than nothing: the bar finds it the rest.
export function fit({ room, project, tabs, active, word, plain = tabs[Math.max(0, active)] ?? 0 }) {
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
  const shown = Math.min(own, Math.max(0, free - named - counts(from, to)));
  if (!tabs.length || shown >= Math.min(own, NAMED)) return { said, add: true, counts: true, bare: false, project: named, from, to, active: shown };
  const hidden = counts(at, at), whole = Math.min(plain, Math.max(HELD, Math.min(NAMED, room)));
  const least = room - hidden >= Math.min(plain, BRIEF) ? Math.min(whole, room - hidden) : whole;
  let left = Math.max(0, room - least);
  const spend = (width) => width <= left && ((left -= width), true);
  const counted = spend(hidden);
  const crumb = spend(SLASH + Math.min(project, LEAST)) ? Math.min(project, LEAST) : 0;
  const add = crumb > 0 && counted && spend(NEW);
  // What is left is the tab's for its whole name, then the project's.
  const more = crumb > 0 ? Math.min(project - crumb, Math.max(0, left - Math.max(0, plain - least))) : 0;
  return { said: false, add, counts: counted, bare: true, project: crumb + more, from: at, to: at, active: least + left - more };
}
