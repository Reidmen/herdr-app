// Context menus (Herdr's items). Opened as a popup with
// props { tab: "pane" | "tab" | "space" | "global", target }.
// ↑/↓ move, Enter runs, Esc closes. An item is [label, command, args];
// a command "worktree" opens the worktree dialog instead.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { run, props, closeOverlay, openOverlay, theme, keys, window, terminals, spaces, panes, exec, agents, machines, shared } from "herdr";
import { sendEsc } from "./esc.js";
import { reader } from "./reason.js";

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

// The agents a close would interrupt, counted as the close question counts them:
// working or asking, and the helpers that end with what closes.
function interrupted(all, addresses) {
  const doomed = [...addresses];
  for (let i = 0; i < doomed.length; i++) {
    for (const t of all) if (t.die_with_parent && t.parent === doomed[i] && !doomed.includes(t.address)) doomed.push(t.address);
  }
  return all.filter((t) => doomed.includes(t.address)
    && [t.status, ...Object.values(t.records ?? {}).map((r) => r.state)].some((s) => s === "working" || s === "blocked"));
}

// "Close pane, ends Codex": a row that ends a running agent says so.
function closing(label, addresses) {
  const hit = interrupted(terminals(), addresses);
  if (!hit.length) return label;
  return `${label}, ends ${hit.length > 1 ? `${hit.length} agents` : hit[0].program?.name ?? "the agent"}`;
}

function items(p, git) {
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
              ["Rename", "pane.rename", { pane: tg.pane }],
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
        ...(inTab ? [[closing("Close pane", [tg.terminal]), "pane.close", { pane: tg.pane }]] : []),
      ];
    }
    case "tab":
      return [
        ["Rename", "tab.rename", { id: tg.id }],
        ["New tab", "tab.new", { space: tg.space }],
        [closing("Close", panes().filter((p) => p.tab === tg.id).map((p) => p.terminal)), "tab.close", { id: tg.id }],
      ];
    case "space":
      return [
        ["Rename", "space.rename", { id: tg.id }],
        ...(git ? [["New worktree", "worktree", { space: tg.id, action: "new" }], ["Open worktree", "worktree", { space: tg.id, action: "open" }]] : []),
        ...(git === "linked" ? [["Remove worktree", "worktree", { space: tg.id, action: "remove" }]] : []),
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

// An item's own name: what it runs, never its place. The list is built again as
// agents start and finish, so a place can hold another item a moment later.
function keyOf([, command, args]) {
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
  "pane.close": "x", "tab.close": "x",
  // Ending a space ends what runs in it, so it isn't the x that closes a menu.
  "space.close": "trash",
  "tab.new": "app-window", "space.new": "folder",
  "worktree:new": "git-branch", "worktree:open": "git-branch", "worktree:remove": "trash",
  "app.help": "keyboard", "app.theme": "palette",
};

function menuIcon(command, args) {
  const variant = args?.direction ?? args?.to ?? args?.action;
  const name = ICONS[`${command}:${variant}`] ?? ICONS[command];
  return name.includes("/") ? name : `mods/workspace-chrome/${name}.svg`;
}

function formatShortcut(keys, mac) {
  const labels = mac
    ? { control: "⌃", alt: "⌥", shift: "⇧", platform: "⌘", function: "Fn" }
    : { control: "Ctrl", alt: "Alt", shift: "⇧", platform: "Super", function: "Fn" };
  const modifier = new Map([
    ["ctrl", "control"], ["alt", "alt"], ["shift", "shift"], ["fn", "function"],
    ["cmd", "platform"], ["super", "platform"], ["win", "platform"],
    ["secondary", mac ? "platform" : "control"],
  ]);
  const keyLabels = new Map([...Object.entries(labels), ["escape", "Esc"], ["pageup", "Page Up"], ["pagedown", "Page Down"]]);
  const lowerAscii = text => text.replace(/[A-Z]/g, letter => letter.toLowerCase());

  return (keys ?? "").split(/\p{White_Space}+/u).filter(Boolean).map(stroke => {
    const parts = stroke.split("-");
    const held = new Set();
    let key;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      const lower = lowerAscii(part);
      const mod = modifier.get(lower);
      if (mod) {
        held.add(mod);
      } else if (i === parts.length - 1) {
        if (/^[A-Z]$/.test(part)) held.add("shift");
        key = lower;
      } else if (parts[i + 1] === "" && stroke.endsWith("-")) {
        key = "-";
        break;
      } else if (parts[i + 1].length > 1 && parts[i + 1].startsWith(">")) {
        key = part;
        i++;
      } else {
        return stroke;
      }
    }
    // A modifier-only stroke presses the first held key in GPUI's priority order.
    if (key === undefined) {
      key = ["shift", "control", "alt", "platform", "function"].find(mod => held.has(mod));
      if (key === undefined) return stroke;
      held.delete(key);
    }
    const first = [...key][0] ?? "";
    const label = keyLabels.get(key) ?? first.toUpperCase() + key.slice(first.length);
    return [...Object.keys(labels).filter(mod => held.has(mod)).map(mod => labels[mod]), label].join(mac ? "" : " ");
  }).join(", ");
}

// The key bound to a command, for the hint on the right.
function shortcut(name, args) {
  // `pane.split:right` binds pane.split with { direction: "right" }.
  const value = args && Object.values(args)[0];
  const k = keys().find((b) => b.section === "global" && (b.action === name || b.action === `${name}:${value}`));
  return formatShortcut(k?.keys, window()?.platform === "macos");
}

export default class Menu extends View {
  init(_props, cx) {
    this.at = null; // the highlighted item's key; null until the first draw
    this.git = null;
    this.handle = cx.focus_handle();
    this.handle.focus();
    const p = props();
    const space = p?.tab === "space" && spaces().find((s) => s.id === p.target?.id);
    const folder = space && place(space);
    if (folder)
      cx.spawn(async (cx) => {
        this.git = await checkout(folder, space.machine).catch(() => null);
        cx.notify();
      });
  }

  // Runs the item that was drawn. One that is gone does nothing: what took its
  // place is not what was chosen.
  choose(drawn, cx) {
    const it = drawn && items(props(), this.git).find((now) => keyOf(now) === keyOf(drawn));
    if (!it) return cx.notify();
    closeOverlay(props()?.overlay);
    if (it[1] === "terminal.send_key") sendEsc(it[2].terminal);
    else if (it[1] === "worktree") openOverlay({ mod: "worktree", kind: "dialog", ...(it[2].action === "open" ? { width: 560, height: 480 } : { width: 440, height: 260 }), props: it[2] });
    else run(it[1], it[2]);
  }

  render(cx) {
    const t = theme();
    const list = items(props(), this.git);
    this.at ??= list.length ? keyOf(list[0]) : null;
    // -1: the highlighted item is gone, so nothing is highlighted until a key moves.
    const at = () => list.findIndex((it) => keyOf(it) === this.at);
    const move = (to) => { this.at = list.length ? keyOf(list[to]) : null; };
    return v_flex()
      .id("menu")
      .track_focus(this.handle)
      .w_full()
      .min_h(0)
      .p(5)
      .bg(t.popover)
      .text_size(12.8)
      .on_key_down((e, cx) => {
        if (e.key === "down") move((at() + 1) % list.length);
        else if (e.key === "up") move((Math.max(at(), 0) + list.length - 1) % list.length);
        else if (e.key === "enter") this.choose(list[at()], cx);
        else if (e.key === "escape") closeOverlay(props().overlay);
        else return;
        cx.notify();
      })
      .children(
        list.map((it, i) =>
          v_flex()
            // Send Esc and Close stand apart from the rest; with both, one line over the pair.
            .when(i > 0 && (it[1] === "terminal.send_key" || (it[1].endsWith(".close") && list[i - 1][1] !== "terminal.send_key") || it[1] === "app.help" || (it[1] === "app.theme" && list[i - 1][1] !== "app.theme")), el => el.child(div().mx(7).my(4).h(1).bg(t.border)))
            .child(h_flex()
            .id(`mi-${keyOf(it)}`)
            .h(31)
            .px(8)
            .gap(9)
            .rounded(7)
            .items_center()
            .justify_between()
            // Red for what ends something.
            .text_color(ends(it) ? t.error ?? t.blocked : t.foreground)
            .when(keyOf(it) === this.at, (el) => el.bg(t.selected))
            .hover((s) => s.bg(t.hover))
            .on_click((_e, cx) => this.choose(it, cx))
            .child(svg(menuIcon(it[1], it[2])).size(16).flex_none().text_color(ends(it) ? t.error ?? t.blocked : t.muted))
            .child(div().flex_1().min_w(0).truncate().child(it[0]))
            .child(div().text_size(11).text_color(t.dim).child(shortcut(it[1], it[2])))),
        ),
      );
  }
}
