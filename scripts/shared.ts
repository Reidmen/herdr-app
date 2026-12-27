// Writes the copies of the files several mods carry. A mod can't import another
// mod's file, so each keeps a copy beside it; the one to edit is in shared/.
//
//   bun scripts/shared.ts            write every copy that differs
//   bun scripts/shared.ts --check    only say which differ, and fail if any does
//   bun scripts/shared.ts button.js mods/my-mod    give a mod its first copy
//
// Each shared file names itself in its first comment ("carry copies of
// shared/button.js"), and so does every copy. A file of the same name that
// doesn't is a mod's own: nothing is written over it, or over anything else,
// until one of the two has another name.
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const here = join(import.meta.dir, "..");
export const names = (root = here) => readdirSync(join(root, "shared")).filter((name) => name.endsWith(".js")).sort();
// A copy is any file of that name in a mod's or a screen's folder.
export const copies = (name: string, root = here) => [...new Bun.Glob(`{mods,frame}/*/${name}`).scanSync(join(root, "defaults"))].sort().map((path) => `defaults/${path}`);

// Whether a file is a copy, current or not: it says of what.
export const isCopy = (name: string, text: string) => text.includes(`shared/${name}`);
// Files with a shared file's name that are a mod's own.
export const own = (root = here) => names(root).flatMap((name) => copies(name, root).filter((path) => !isCopy(name, readFileSync(join(root, path), "utf8"))));

export function stale(root = here): { name: string; path: string }[] {
  return names(root).flatMap((name) => {
    const text = readFileSync(join(root, "shared", name), "utf8");
    return copies(name, root).filter((path) => readFileSync(join(root, path), "utf8") !== text).map((path) => ({ name, path }));
  });
}

function refuse(paths: string[]) {
  if (paths.length) throw new Error(`not a copy, so nothing is written: ${paths.join(", ")}. Give it another name, or the file in shared/.`);
}

// Gives a mod its first copy.
export function give(name: string, mod: string, root = here) {
  const path = `defaults/${mod}/${name}`, at = join(root, path);
  refuse(existsSync(at) && !isCopy(name, readFileSync(at, "utf8")) ? [path] : []);
  writeFileSync(at, readFileSync(join(root, "shared", name)));
}

// Writes every copy that differs, and returns them.
export function write(root = here) {
  refuse(own(root));
  const found = stale(root);
  for (const { name, path } of found) writeFileSync(join(root, path), readFileSync(join(root, "shared", name)));
  return found;
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const check = args[0] === "--check";
  if (!check && args.length) {
    const [name, mod] = args;
    if (args.length !== 2 || !names().includes(name) || !existsSync(join(here, "defaults", mod))) {
      console.error(`usage: bun scripts/shared.ts [--check | <${names().join("|")}> mods/<name>]`);
      process.exit(2);
    }
  }
  let found: ReturnType<typeof stale>;
  try {
    refuse(own());
    if (!check && args.length) give(args[0], args[1]);
    found = check ? stale() : write();
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }
  for (const { name, path } of found) console.log(`${check ? "differs from" : "written from"} shared/${name}: ${path}`);
  if (check && found.length) {
    console.error("edit the file in shared/, then run: bun scripts/shared.ts");
    process.exit(1);
  }
}
