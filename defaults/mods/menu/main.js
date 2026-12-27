// Context menus (Herdr's items). Opened as a popup with
// props { tab: "pane" | "tab" | "space" | "global", target }.
// ↑/↓ move, Enter runs, Esc closes. An item is [label, command, args];
// a command "worktree" opens the worktree dialog instead.

import { View } from "gpui-kit";
import { run, props, closeOverlay, openOverlay, theme, terminals, spaces, panes, exec, agents, machines, shared, wouldEnd } from "herdr";
import { sendEsc } from "./esc.js";
import { reader } from "./reason.js";
import { MenuKeys, menuPanel } from "./menu-panel.js";
import { shortcut } from "./shortcut.js";

// Where a space is now: its first terminal's live folder, else where it was made.
function place(s) {
  const tabs = new Set((s.tabs ?? []).map((c) => c.id));
  return panes().find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s.folder;
}

// A space's checkout: "main" (a repo's own), "linked" (a worktree), or null.
async function checkout(folder, on) {
  const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd: folder, on });
  const common = await exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: folder, on });
  if (top.code !== 0 || common.code !== 0) return null;
  return common.stdout.trim() === `${top.stdout.trim()}/.git` ? "main" : "linked";
}

// "Close pane, ends Codex": a row that ends something says so. ends: what the
// close question would name (wouldEnd), or null.
export function closing(label, ends, all = terminals()) {
  const running = (ends ?? []).filter((end) => end.runs);
  if (!running.length) return label;
  const agent = (end) => !end.job && Boolean(all.find((t) => t.address === end.terminal)?.program?.agent);
  if (running.length > 1) return `${label}, ends ${running.length} ${running.every(agent) ? "agents" : "programs"}`;
  // An agent without what it is on, a program without what it was given.
  const [end] = running;
  return `${label}, ends ${agent(end) ? end.name.replace(/ \(.*\)$/s, "") : end.name.split(" ")[0]}`;
}

// git: undefined while that is being read, null outside git. The rows about
// worktrees keep their place meanwhile, and stay off where there is no use for them.
export function worktreeRows(git, row) {
  if (git === null) return [];
  return [["New worktree", "new", Boolean(git)], ["Open worktree", "open", Boolean(git)], ...(git === "main" ? [] : [["Remove worktree", "remove", git === "linked"]])]
    .map(([label, action, on]) => row(label, action, !on));
}

function items(p, git, ends) {
  p = p ?? {};
  const tg = p.target ?? {};
  switch (p.tab) {
    case "pane": {
      // A kept sub-agent can go back under its parent, still running.
      const all = terminals();
      const term = all.find((t) => t.address === tg.terminal);
      const parent = term?.parent && all.find((t) => t.address === term.parent);
      // Once they go to the program, Shift+right-click still opens this menu.
      const toProgram = term?.labels?.["herdr.right-click"] === "program";
      // A terminal shown outside a tab (a layout terminal block, a window) has
      // no pane to split, zoom or close: its pane is the block's id.
      const inTab = panes().some((pane) => pane.pane === tg.pane);
      return [
        ...(inTab
          ? [
              ["Rename pane", "pane.rename", { pane: tg.pane }],
              ["Split right", "pane.split", { direction: "right", pane: tg.pane }],
              ["Split down", "pane.split", { direction: "down", pane: tg.pane }],
              ["Zoom", "pane.zoom", { pane: tg.pane }],
            ]
          : []),
        ...(term
          ? [
              toProgram
                ? ["Use Herdr right-click menu", "terminal.right_click", { terminal: term.address, to: "menu" }]
                : ["Send right-clicks to pane", "terminal.right_click", { terminal: term.address, to: "program" }],
            ]
          : []),
        ...(parent ? [[`Send back to ${parent.name || parent.address}`, "terminal.park", { terminal: term.address }]] : []),
        // The literal key, only while the agent works and can be reached.
        ...(term && reader(agents(), all, machines(), shared("machines.link"), Date.now())(term.address).state === "working" ? [["Send Esc", "terminal.send_key", { keys: "escape", terminal: term.address }]] : []),
        ...(inTab ? [[closing("Close pane", ends), "pane.close", { pane: tg.pane }]] : []),
      ];
    }
    case "tab":
      return [
        ["Rename", "tab.rename", { id: tg.id }],
        ["New tab", "tab.new", { space: tg.space }],
        [closing("Close", ends), "tab.close", { id: tg.id }],
      ];
    case "space":
      return [
        ["Rename", "space.rename", { id: tg.id }],
        ...worktreeRows(git, (label, action, off) => [label, "worktree", { space: tg.id, action }, off]),
        ["Close", "space.close", { id: tg.id }],
      ];
    default:
      return [
        ["New space", "space.new", {}],
        ["Keybinds", "app.help", {}],
        ["Theme: graphite", "app.theme", { name: "graphite" }],
        ["Theme: ink", "app.theme", { name: "ink" }],
        ["Theme: moss", "app.theme", { name: "moss" }],
        ["Theme: atom one dark", "app.theme", { name: "atom-one-dark" }],
      ];
  }
}

// A row's own name: what it runs, never its place.
function nameOf([, command, args]) {
  return [command, args?.direction ?? args?.to ?? args?.action ?? args?.name].filter(Boolean).join(":");
}

const ends = ([, command, args]) => command.endsWith(".close") || (command === "worktree" && args.action === "remove");

// One drawing per action. A row without an entry here is a bug: add its icon.
const ICONS = {
  "pane.rename": "pencil", "tab.rename": "pencil", "space.rename": "pencil",
  "pane.split:right": "mods/pane/split-right.svg", "pane.split:down": "mods/pane/split-down.svg",
  "pane.zoom": "mods/pane/zoom.svg",
  "terminal.right_click:program": "mouse", "terminal.right_click:menu": "mouse",
  "terminal.park": "corner-up-left",
  "terminal.send_key": "square",
  // The bin is for what deletes files.
  "pane.close": "x", "tab.close": "x", "space.close": "x",
  "tab.new": "app-window", "space.new": "folder",
  "worktree:new": "git-branch", "worktree:open": "git-branch", "worktree:remove": "trash",
  "app.help": "keyboard", "app.theme": "palette",
};

function menuIcon(command, args) {
  const variant = args?.direction ?? args?.to ?? args?.action;
  const name = ICONS[`${command}:${variant}`] ?? ICONS[command];
  return name.includes("/") ? name : `mods/workspace-chrome/${name}.svg`;
}

// Send Esc and Close stand apart from the rest; with both, one line over the pair.
function separated(command, before) {
  return command === "terminal.send_key" || (command.endsWith(".close") && before !== "terminal.send_key")
    || command === "app.help" || (command === "app.theme" && before !== "app.theme");
}

// The rows as the shared menu draws them. `pane.split:right` binds pane.split
// with { direction: "right" }.
export function rows(list) {
  return list.map((it, i) => ({
    key: nameOf(it), label: it[0], icon: menuIcon(it[1], it[2]), danger: ends(it), off: Boolean(it[3]),
    separated: i > 0 && separated(it[1], list[i - 1][1]),
    hint: it[1] === "terminal.send_key" ? "" : shortcut(`${it[1]}:${it[2] && Object.values(it[2])[0]}`, it[1]),
  }));
}

export default class Menu extends View {
  init(_props, cx) {
    this.keys = new MenuKeys(cx);
    const p = props(), { target } = p ?? {};
    const space = p?.tab === "space" && spaces().find((s) => s.id === target?.id);
    const folder = space && place(space);
    // What the list this was opened from knows is there at once.
    this.git = folder ? target.git : null;
    if (folder)
      cx.spawn(async (cx) => {
        const now = await checkout(folder, space.machine).catch(() => null);
        // Outside git after all: the rows that were drawn stay, off.
        this.git = now ?? (this.git === null ? null : false);
        cx.notify();
      });
    const closes = p?.tab === "pane" ? { pane: target?.pane } : p?.tab === "tab" ? { tab: target?.id } : null;
    if (Object.values(closes ?? {})[0]) {
      const name = async (cx) => { this.ends = await wouldEnd(closes).catch(() => null); cx.notify(); };
      cx.spawn(name);
      cx.timer.every(1000, (cx) => cx.spawn(name));
    }
  }

  // Runs the item that was drawn. One that is gone does nothing: what took its
  // place is not what was chosen.
  choose(drawn, cx) {
    const it = items(props(), this.git, this.ends).find((now) => nameOf(now) === drawn.key);
    if (!it || it[3]) return;
    const { overlay } = props() ?? {};
    if (it[1] === "terminal.send_key") return sendEsc(cx, it[2].terminal, () => closeOverlay(overlay));
    closeOverlay(overlay);
    if (it[1] === "worktree") openOverlay({ mod: "worktree", kind: "dialog", ...(it[2].action === "open" ? { width: 560, height: 480 } : { width: 380 }), props: it[2] });
    else run(it[1], it[2]);
  }

  render() {
    return menuPanel(theme(), "menu", this.keys, rows(items(props(), this.git, this.ends)), (item, cx) => this.choose(item, cx),
      () => closeOverlay(props().overlay));
  }
}
