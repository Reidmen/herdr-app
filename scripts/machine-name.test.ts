// A machine's name where there is little room: what tells it from another stays.
import { expect, test } from "bun:test";
import { loadMod } from "./mods.ts";

const { tellApart } = loadMod("shared/machine.js", "{ tellApart }", { shared: () => null });
const cut = (names: string[]) => names.map((name) => tellApart(name, names).join("|"));

test("the end that differs is kept beside a name that starts alike", () => {
  expect(cut(["build-server-eu-west-1", "build-server-eu-west-2"])).toEqual(["build-server-eu-west|-1", "build-server-eu-west|-2"]);
  expect(cut(["db-eu-west-1-a", "db-eu-west-1-b", "db-eu-west-2-a"])).toEqual(["db-eu-west|-1-a", "db-eu-west|-1-b", "db-eu-west|-2-a"]);
  // One word: its number, whole.
  expect(cut(["buildserver09", "buildserver10"])).toEqual(["buildserver|09", "buildserver|10"]);
});

test("a name that is alone is cut at its end, as every other text", () => {
  expect(cut(["studio", "laptop", "a-very-long-machine-name-of-one"])).toEqual(["studio|", "laptop|", "a-very-long-machine-name-of-one|"]);
  // The start of another name loses nothing: the other one says its own end.
  expect(cut(["build-server", "build-server-2"])).toEqual(["build-server|", "build-server|-2"]);
});
