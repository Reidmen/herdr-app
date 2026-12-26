// G21: what changes moves to its place with opacity, left and top only, in the
// guide's times, and the first thing a surface draws does not move at all.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const read = (mod: string) => readFileSync(join(root, `defaults/mods/${mod}/motion.js`), "utf8");
const M = new Function(`${read("sheet-side").replace(/^export /gm, "")}\nreturn { Entrances, GLYPH, SHELF, TOAST, CONFIRM };`)();

function clock() {
  const due: ((cx: { notify(): void }) => void)[] = [];
  let drawn = 0;
  return {
    timer: { after: (_ms: number, fn: (cx: { notify(): void }) => void) => due.push(fn) },
    frame() { for (const fn of due.splice(0)) fn({ notify: () => drawn++ }); },
    get drawn() { return drawn; },
  };
}

test("the first state is not news; a change is drawn unseen, then shown on the next frame", () => {
  const c = clock(), motion = new M.Entrances(c.timer);
  expect(motion.of("t1", "working")).toMatchObject({ n: 0, here: true });
  expect(motion.of("t1", "working")).toMatchObject({ n: 0, here: true });
  const turned = motion.of("t1", "done");
  expect(turned).toMatchObject({ n: 1, here: false });
  c.frame();
  expect([turned.here, c.drawn]).toEqual([true, 1]);
  // Back to an earlier state is a change of its own, with a new identity.
  expect(motion.of("t1", "working").n).toBe(2);
});

test("an arrival starts away from its place, and a view with no timer shows it at once", () => {
  const c = clock();
  const entry = new M.Entrances(c.timer).arrive();
  expect(entry.here).toBe(false);
  c.frame();
  expect(entry.here).toBe(true);
  expect(new M.Entrances(undefined).arrive().here).toBe(true);
});

test("the times are the guide's", () => {
  expect([M.GLYPH, M.SHELF, M.TOAST, M.CONFIRM].map(p => [p.duration, p.easing]))
    .toEqual([[180, "ease-out"], [180, "ease-out"], [220, "ease-out"], [240, "ease-out"]]);
});

test("every surface that moves carries the same motion.js and moves only opacity, left and top", () => {
  const first = read("sheet-side");
  for (const mod of ["sheet-pane", "pane", "toast", "confirm"]) expect(read(mod), mod).toBe(first);
  for (const path of ["sheet-side/agents.js", "sheet-pane/main.js", "pane/main.js", "toast/main.js", "confirm/main.js"]) {
    const moved = [...readFileSync(join(root, "defaults/mods", path), "utf8").matchAll(/\.transition\("(\w+)"/g)].map(m => m[1]);
    expect(moved.length, path).toBeGreaterThan(0);
    expect(moved.filter(p => !["opacity", "left", "top"].includes(p)), path).toEqual([]);
  }
});
