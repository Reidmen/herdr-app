import { div, svg } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle } from "gpui-base";
import { agents, closeOverlay, exec, hc, keys, machines, openOverlay, panes, props, run, setShared, shared, spaces, terminals, window } from "herdr";
import { look } from "./agents.js";
import { sendEsc } from "./esc.js";
import { coreMachines, DEFAULT_COLOR, PALETTE, markFill, place } from "./spaces.js";
import { sidebarMode, toggleSidebar } from "./sidebar.js";

export function formatShortcut(keys, mac) {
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

export function icon(name, size) {
  return svg(`mods/workspace-chrome/${name}.svg`).size(size).flex_none();
}

// An item's own name, never its place: the list is built again as agents,
// machines and git answer, and a place can hold another item a moment later.
const keyOf = item => item.key ?? item.label;

const herdEnabled = () => Boolean(shared("herd.enabled"));

export class SidebarMenu {
  constructor(options, cx) {
    this.options = options;
    this.at = null; // the highlighted item's key; null until the first draw
    this.colors = false;
    this.focus = cx.focus_handle();
    this.focus.focus();
    if (options.menu === "agent") return;
    if (options.menu !== "space") {
      this.scroll = ScrollHandle.new();
      cx.spawn(async cx => {
        await coreMachines().then(list => { this.coreMachines = list; }).catch(() => null);
        cx.notify();
      });
      return;
    }
    const space = spaces().find(s => s.id === options.space);
    const cwd = space && place(space, panes());
    if (!cwd) return;
    cx.spawn(async cx => {
      try {
        const on = space.machine;
        const [top, common] = await Promise.all([
          exec("git", ["rev-parse", "--path-format=absolute", "--show-toplevel"], { cwd, on }),
          exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd, on }),
        ]);
        if (top.code === 0 && common.code === 0) {
          this.git = common.stdout.replace(/\n$/, "") === `${top.stdout.replace(/\n$/, "")}/.git` ? "main" : "linked";
          cx.notify();
        }
      } catch {}
    });
  }

  machines() {
    const close = () => closeOverlay(props().overlay);
    const active = spaces().find(s => s.active)?.machine ?? null;
    const next = machinesFromSpaces();
    const names = new Set([...machines(), ...(this.coreMachines ?? [])].map(m => m.name).filter(Boolean));
    for (const remote of [...names].sort()) {
      if (!next.has(remote)) next.set(remote, null);
    }
    return [
      ...[...next].map(([name, space]) => ({
        key: `machine:${name ?? ""}`, label: name ?? "This computer", icon: "monitor", checked: name === active,
        action: () => {
          close();
          if (space) run("space.select", { id: space.id });
          else run("space.new", { machine: name ?? "" });
        },
      })),
      ...(herdEnabled() ? [
        { label: "Add a machine…", icon: "plug", separated: true, action: () => {
          close();
          openOverlay({ mod: "machine-add", kind: "dialog", width: 620, modal: true, props: { tab: "herd" } });
        } },
        { label: "Your herd settings", icon: "settings", action: () => { close(); run("app.settings", { section: "machines" }); } },
      ] : [
        { label: "Add a machine", icon: "plug", separated: true, action: () => { close(); run("mod.open", { name: "machine-add" }); } },
        { label: "Manage machines", icon: "settings", action: () => { close(); run("app.settings", { section: "machines" }); } },
      ]),
    ];
  }

  // Flat's More: what Card keeps in its footer and beside its search field.
  moreItems() {
    const close = () => closeOverlay(props().overlay);
    const [first, ...rest] = this.machines();
    const fold = sidebarMode() === "hide" ? "Hide sidebar" : "Fold sidebar";
    return [
      { label: "Settings", icon: "settings", action: () => { close(); run("app.settings"); } },
      { label: "Keys", icon: "keyboard", action: () => { close(); run("app.help"); } },
      { label: fold, icon: "sidebar", action: () => { close(); toggleSidebar(); } },
      { ...first, separated: true }, ...rest,
    ];
  }

  // The menu closes once core has the label. A write that failed says so on its
  // own row, and pressing it again tries again.
  markRead(address, turn, cx) {
    if (this.marking) return;
    this.marking = true;
    const { overlay } = props();
    cx.spawn(async cx => {
      const saved = await hc(["label", address, `herdr.seen=${turn}`]).then(r => r.code === 0, () => false);
      this.marking = false;
      this.unmarked = !saved;
      if (saved) closeOverlay(overlay);
      else cx.notify();
    });
  }

  // A row's menu: pin it, mark its finished turn as looked at, stop its turn.
  agentItems() {
    const address = this.options.agent;
    const agent = agents().find(a => a.address === address);
    const turn = terminals().find(k => k.address === address)?.turn ?? 0;
    const close = () => closeOverlay(props().overlay);
    if (!agent) return [];
    return [
      { label: agent.pinned ? "Unpin" : "Pin", icon: agent.pinned ? "pin-off" : "pin",
        action: () => { close(); run("terminal.pin", { terminal: address, pinned: !agent.pinned }); } },
      // The label every Herdr client reads (docs/labels.md).
      { key: "Mark read", label: this.unmarked ? "Not marked. Try again" : "Mark read", icon: "mail-open", danger: this.unmarked,
        action: cx => this.markRead(address, turn, cx) },
      // Only a working row that can be reached, and it sends that one key. The row then says what became of it.
      ...(look()(address).state === "working" ? [{ label: "Send Esc", icon: "square", action: () => { close(); sendEsc(address); } }] : []),
    ];
  }

  spaceItems() {
    const { space: id } = this.options;
    const command = (label, icon, name) => ({ label, icon, hint: formatShortcut(keys().find(b => b.section === "global"
      && (b.action === name || b.action === `${name}:${id}`))?.keys, window()?.platform === "macos"), action: () => {
      closeOverlay(props().overlay);
      run(name, { id });
    } });
    const worktree = (label, icon, action) => ({ label, icon, action: () => {
      closeOverlay(props().overlay);
      openOverlay({ mod: "worktree", kind: "dialog",
        ...(action === "open" ? { width: 560, height: 480 } : { width: 440, height: 260 }),
        props: { space: id, action } });
    } });
    return [
      command("Rename", "pencil", "space.rename"),
      ...(this.git ? [worktree("New worktree", "git-branch", "new"), worktree("Open worktree", "git-branch", "open")] : []),
      ...(this.git === "linked" ? [{ ...worktree("Remove worktree", "trash", "remove"), danger: true }] : []),
      { label: "Color", icon: "palette", action: () => { this.colors = !this.colors; this.colorAt = -1; } },
      { ...command("Close", "trash", "space.close"), separated: true, danger: true },
    ];
  }

  chooseColor(token) {
    const id = this.options.space;
    if (spaces().some(s => s.id === id)) setShared("space.colors", { ...(shared("space.colors") ?? {}), [id]: token });
    closeOverlay(props().overlay);
  }

  items() {
    return this.options.menu === "space" ? this.spaceItems()
      : this.options.menu === "agent" ? this.agentItems()
      : this.options.menu === "more" ? this.moreItems() : this.machines();
  }

  // Runs the item that was drawn; one that is gone does nothing.
  choose(drawn, cx) {
    if (drawn) this.items().find(item => keyOf(item) === keyOf(drawn))?.action(cx);
  }

  render(t) {
    const menu = this.items();
    this.at ??= menu.length ? keyOf(menu[0]) : null;
    // -1: the highlighted item is gone, so nothing is highlighted until a key moves.
    const at = () => menu.findIndex(item => keyOf(item) === this.at);
    const selected = shared("space.colors")?.[this.options.space] ?? DEFAULT_COLOR;
    return v_flex().id("sheet-side-menu").track_focus(this.focus).w_full().min_h(0).p(5).bg(t.popover).text_size(12.8)
      .when(Boolean(this.scroll) && menu.length > 9, el => el.h(300).overflow_y_scrollbar().mode("hover").track_scroll(this.scroll))
      .on_key_down((e, cx) => {
        if (e.key === "escape") {
          if (this.colors) { this.colors = false; this.colorAt = -1; }
          else closeOverlay(props().overlay);
        } else if ((e.key === "up" || e.key === "down") && menu.length) {
          this.colorAt = -1;
          const to = e.key === "down" ? (at() + 1) % menu.length : (Math.max(at(), 0) + menu.length - 1) % menu.length;
          this.at = keyOf(menu[to]);
          this.scroll?.scroll_to_item(to);
        } else if (this.colors && (e.key === "left" || e.key === "right")) {
          const count = PALETTE.length;
          this.colorAt = this.colorAt < 0 ? (e.key === "right" ? 0 : count - 1)
            : (this.colorAt + (e.key === "right" ? 1 : count - 1)) % count;
        } else if (e.key === "enter") {
          if (this.colors && this.colorAt >= 0) this.chooseColor(PALETTE[this.colorAt][0]);
          else this.choose(menu[at()], cx);
        } else return;
        cx.stop_propagation();
        cx.notify();
      })
      .children(menu.flatMap(item => {
        const color = item.label === "Color";
        const row = h_flex().id(`menu-item-${keyOf(item)}`).h(31).px(8).gap(9).rounded(7).items_center().flex_none()
          .text_color(item.danger ? t.error ?? t.blocked : t.foreground).when(keyOf(item) === this.at, el => el.bg(t.selected)).hover(s => s.bg(t.hover)).cursor_pointer()
          .on_click((_e, cx) => {
            this.at = keyOf(item);
            this.choose(item, cx);
            cx.notify();
          })
          .child(icon(item.icon, 16).text_color(item.danger ? t.error ?? t.blocked : t.muted))
          .child(div().flex_1().truncate().child(item.label))
          .when(Boolean(item.hint), el => el.child(div().flex_none().text_size(11).text_color(t.dim).child(item.hint)))
          .when(item.checked, el => el.child(icon("check", 16)))
          .when(color, el => el.child(icon(`chevron-${this.colors ? "down" : "right"}`, 16).text_color(t.dim)));
        if (item.separated) return [v_flex().flex_none().child(div().mx(7).my(4).h(1).bg(t.border)).child(row)];
        if (!color || !this.colors) return [row];
        return [row, h_flex().h(33).px(6).gap(3).items_center().children(PALETTE.map(([token, name], j) =>
          h_flex().id(`swatch-${token}`).size(28).items_center().justify_center().rounded(5)
            .accessibility_label(name).tooltip(name).cursor_pointer().hover(s => s.bg(t.hover))
            .when(j === this.colorAt, el => el.bg(t.selected))
            .on_click(() => this.chooseColor(token))
            .child(h_flex().size(16).items_center().justify_center().rounded(4).bg(markFill(t, token))
              .when(token === selected, el => el.child(icon("check", 16).text_color(t.chrome))))))];
      }));
  }
}

function machinesFromSpaces() {
  const result = new Map([[null, null]]);
  for (const space of spaces()) {
    const name = space.machine ?? null;
    if (!result.get(name) || space.active) result.set(name, space);
  }
  return result;
}
