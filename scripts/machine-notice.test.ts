// The offline, reconnecting and key-refused notice: when it speaks and what it says.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL(`../defaults/mods/${path}`, import.meta.url), "utf8");
const strip = (source: string) => source.replace(/^import [\s\S]*?;\n/gm, "").replace(/^export /gm, "");
const N = new Function(`${strip(read("machine-notice/reason.js"))}\n${strip(read("machine-notice/notices.js"))}\nreturn { notices, words, clock, SETTLE, BACK };`)();

const gone = [{ name: null, layout: "ready" }, { name: "laptop", layout: "unavailable" }];
const up = [{ name: null, layout: "ready" }, { name: "laptop", layout: "ready" }];
const machine = (state: string, since_ms?: number) => [{ name: "laptop", state, since_ms }];
const NOW = new Date(2026, 0, 5, 9, 30).getTime();
const BROKE = new Date(2026, 0, 5, 9, 12).getTime();

test("says nothing until a machine has been away a while, then when it broke", () => {
  const seen = {};
  expect(N.notices(seen, machine("unreachable", BROKE), gone, NOW)).toEqual([]);
  const [n] = N.notices(seen, machine("unreachable", BROKE), gone, NOW + N.SETTLE);
  expect(N.words(n)).toEqual(["laptop is offline", "Since 09:12"]);
});

test("reconnecting and a refused key have their own words", () => {
  for (const [state, expected] of [["connecting", "Reconnecting"], ["needs_login", "Key refused"]]) {
    const seen = {};
    N.notices(seen, machine(state), gone, NOW);
    expect(N.words(N.notices(seen, machine(state), gone, NOW + N.SETTLE)[0])).toEqual([expected, "laptop"]);
  }
});

test("says it is connected once, briefly, only after having said it was gone", () => {
  const seen = {};
  N.notices(seen, machine("unreachable"), gone, NOW);
  N.notices(seen, machine("unreachable"), gone, NOW + N.SETTLE);
  const back = NOW + 10000;
  expect(N.words(N.notices(seen, machine("connected"), up, back)[0])).toEqual(["laptop is connected", null]);
  expect(N.notices(seen, machine("connected"), up, back + 1000)).toHaveLength(1);
  expect(N.notices(seen, machine("connected"), up, back + N.BACK)).toEqual([]);

  const blink = {};
  N.notices(blink, machine("connecting"), gone, NOW);
  expect(N.notices(blink, machine("connected"), up, NOW + 1000)).toEqual([]);
});

test("short-lived and removed machines get no notice", () => {
  const seen = {};
  N.notices(seen, [{ name: "tmp", state: "unreachable", temporary: true }], [], NOW);
  expect(N.notices(seen, [{ name: "tmp", state: "unreachable", temporary: true }], [], NOW + N.SETTLE)).toEqual([]);
  N.notices(seen, machine("unreachable"), gone, NOW);
  expect(N.notices(seen, [], gone, NOW + N.SETTLE)).toEqual([]);
  expect(seen).toEqual({});
});

test("the notice carries the same reason.js and button.js as the other surfaces", () => {
  expect(read("machine-notice/reason.js")).toBe(read("sheet-side/reason.js"));
  expect(read("machine-notice/button.js")).toBe(read("machine-add/button.js"));
});
