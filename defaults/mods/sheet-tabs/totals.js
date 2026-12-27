// The changes of the folder on screen, as three numbers for the breadcrumb.

import { exec } from "herdr";

// Reads write nothing under .git, so no watcher takes a look for an edit.
const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "diff.autoRefreshIndex=false"];

// `status`: `git status --porcelain=v1 -z`; `numstat`: `git diff HEAD --numstat -z`.
// New files git doesn't track yet count as files, with no lines.
export function totals(status, numstat) {
  const sum = { files: status.split("\0").filter(Boolean).length, add: 0, del: 0 };
  for (const entry of numstat.split("\0")) {
    const [add, del, path] = entry.split("\t");
    if (path === undefined) continue;
    sum.add += Number(add) || 0;
    sum.del += Number(del) || 0;
  }
  return sum;
}

// Null outside a repository.
export async function readTotals(cwd, on) {
  const git = args => exec("git", [...READ, ...args], { cwd, on });
  const status = await git(["status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"]);
  if (status.code !== 0) return null;
  if (!status.stdout) return totals("", "");
  // A repository without a commit yet has no HEAD to compare with.
  const numstat = await git(["diff", "HEAD", "--numstat", "-z", "--no-renames"]);
  return totals(status.stdout, numstat.code === 0 ? numstat.stdout : "");
}
