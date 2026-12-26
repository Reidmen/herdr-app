// G21: what changes moves to its place with opacity, left, top and a glyph's
// scale only, in the guide's times, and the first thing a surface draws does not move at all.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const read = (mod: string) => readFileSync(join(root, `defaults/mods/${mod}/motion.js`), "utf8");
const M = new Function(`${read("sheet-side").replace(/^export /gm, "")}\nreturn { Entrances, GLYPH, SHELF, TOAST, CONFIRM, grown };`)();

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
  // "Ease-out is cubic-bezier(.2, .8, .2, 1)" (the guide, line 1316).
  expect([M.GLYPH, M.SHELF, M.TOAST, M.CONFIRM].map(p => [p.duration, p.easing]))
    .toEqual([[180, "ease-out-strong"], [180, "ease-out-strong"], [220, "ease-out-strong"], [240, "ease-out-strong"]]);
});

test("a new state's glyph fades and grows in from .6; the first one stands", () => {
  const glyph = () => { const calls: [string, any[]][] = []; const g: any = new Proxy({ calls }, { get: (n: any, k: string) => k in n ? n[k] : (...a: any[]) => { calls.push([k, a]); return g; } }); return g; };
  const still = glyph();
  expect(M.grown("s", { n: 0, here: true })(still).calls).toEqual([]);
  expect(M.grown("s", undefined)(still).calls).toEqual([]);
  const at = (here: boolean) => Object.fromEntries(M.grown("s", { n: 2, here })(glyph()).calls.filter(([k]: [string]) => k !== "transition").map(([k, a]: [string, any[]]) => [k, a[0]]));
  expect(at(false)).toEqual({ id: "s-2", scale: 0.6, opacity: 0 });
  expect(at(true)).toEqual({ id: "s-2", scale: 1, opacity: 1 });
  expect(M.grown("s", { n: 2, here: true })(glyph()).calls.filter(([k]: [string]) => k === "transition").map(([, a]: [string, any[]]) => a)).toEqual([["scale", M.GLYPH], ["opacity", M.GLYPH]]);
});

test("every surface that moves uses motion.js and moves only what it names", () => {
  for (const path of ["sheet-side/agents.js", "sheet-pane/main.js", "pane/main.js", "toast/main.js", "confirm/main.js"]) {
    const text = readFileSync(join(root, "defaults/mods", path), "utf8");
    const moved = [...text.matchAll(/\.transition\("(\w+)"/g)].map(m => m[1]);
    expect(moved.length + [...text.matchAll(/\bgrown\(/g)].length, path).toBeGreaterThan(0);
    expect(moved.filter(p => !["opacity", "left", "top"].includes(p)), path).toEqual([]);
  }
});
