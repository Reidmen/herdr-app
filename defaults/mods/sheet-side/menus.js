import { svg } from "gpui-kit";
import { h_flex, ScrollHandle } from "gpui-base";
import { agents, closeOverlay, exec, hc, machines, openOverlay, panes, props, run, setShared, shared, spaces, terminals } from "herdr";
import { look } from "./agents.js";
import { sendEsc } from "./esc.js";
import { DEFAULT_COLOR, PALETTE, markFill, place } from "./spaces.js";
import { sidebarMode, toggleSidebar } from "./sidebar.js";
import { machineName } from "./here.js";
import { MenuKeys, keyOf, menuPanel } from "./menu-panel.js";
import { shortcut } from "./shortcut.js";

export function icon(name, size) {
  return svg(`mods/workspace-chrome/${name}.svg`).size(size).flex_none();
}

const herdEnabled = () => Boolean(shared("herd.enabled"));

export class SidebarMenu {
  constructor(options, cx) {
    this.options = options;
    this.colors = false;
    this.colorAt = -1;
    this.keys = new MenuKeys(cx);
    // A row's menu and More are short and wait for nobody.
    if (options.menu === "agent" || options.menu === "more") return;
    if (options.menu !== "space") {
      this.scroll = ScrollHandle.new();
      return;
    }
    const space = spaces().find(s => s.id === options.space);
    const cwd = space && place(space, panes());
    // "main", "linked", null outside git; undefined until that is read. The list
    // this was opened from mostly knows it.
    this.git = cwd ? options.git : null;
    if (!cwd) return;
    cx.spawn(async cx => {
      try {
        const on = space.machine;
        const [top, common] = await Promise.all([
          exec("git", ["rev-parse", "--path-format=absolute", "--show-toplevel"], { cwd, on }),
          exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd, on }),
        ]);
        const inside = top.code === 0 && common.code === 0;
        // Outside git after all: the rows that were drawn stay, off.
        if (inside) this.git = common.stdout.replace(/\n$/, "") === `${top.stdout.replace(/\n$/, "")}/.git` ? "main" : "linked";
        else if (this.git !== null) this.git = false;
      } catch { this.git ??= false; }
      cx.notify();
    });
  }

  machines() {
    const close = () => closeOverlay(props().overlay);
    const active = spaces().find(s => s.active)?.machine ?? null;
    const next = machinesFromSpaces();
    const names = new Set([...machines(), ...(shared("machines.listed") ?? [])].map(m => m.name).filter(Boolean));
    for (const remote of [...names].sort()) {
      if (!next.has(remote)) next.set(remote, null);
    }
    return [
      ...[...next].map(([name, space]) => ({
        key: `machine:${name ?? ""}`, label: machineName(name), icon: "monitor", checked: name === active,
        action: () => {
          close();
          if (space) run("space.select", { id: space.id });
          else run("space.new", { machine: name ?? "" });
        },
      })),
      ...(herdEnabled() ? [
        { label: "Connect a machine", icon: "plug", separated: true, action: () => {
          close();
          openOverlay({ mod: "machine-add", kind: "dialog", width: 620, modal: true, props: { tab: "herd" } });
        } },
        { label: "Your herd settings", icon: "settings", action: () => { close(); run("app.settings", { section: "machines" }); } },
      ] : [
        { ...connect(), separated: true },
        { label: "Manage machines", icon: "settings", action: () => { close(); run("app.settings", { section: "machines" }); } },
      ]),
    ];
  }

  // Flat's More: the app's two, then what has no other place there. Machines
  // are in Settings, and each row names its own.
  moreItems() {
    const close = () => closeOverlay(props().overlay);
    const fold = sidebarMode() === "hide" ? "Hide sidebar" : "Fold sidebar";
    return [
      { label: "Settings", icon: "settings", action: () => { close(); run("app.settings"); } },
      connect(),
      { label: "Keys", icon: "keyboard", separated: true, action: () => { close(); run("app.help"); } },
      { label: fold, icon: "sidebar", action: () => { close(); toggleSidebar(); } },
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
      ...(look()(address).state === "working" ? [{ label: "Send Esc", icon: "square", separated: true, action: cx => { const { overlay } = props(); sendEsc(cx, address, () => closeOverlay(overlay)); } }] : []),
    ];
  }

  spaceItems() {
    const { space: id } = this.options;
    const command = (label, icon, name) => ({ label, icon, hint: shortcut(`${name}:${id}`, name), action: () => {
      closeOverlay(props().overlay);
      run(name, { id });
    } });
    const worktree = (label, icon, action, off) => ({ label, icon, off, action: () => {
      closeOverlay(props().overlay);
      openOverlay({ mod: "worktree", kind: "dialog",
        ...(action === "open" ? { width: 560, height: 480 } : { width: 380 }),
        props: { space: id, action } });
    } });
    return [
      command("Rename", "pencil", "space.rename"),
      // They keep their place while git is asked, and stay off where they are no use.
      ...(this.git === null ? [] : [worktree("New worktree", "git-branch", "new", !this.git), worktree("Open worktree", "git-branch", "open", !this.git)]),
      ...(this.git === null || this.git === "main" ? [] : [{ ...worktree("Remove worktree", "trash", "remove", this.git !== "linked"), danger: true }]),
      { label: "Color", icon: "palette", action: () => { this.colors = !this.colors; this.colorAt = -1; } },
      // Red bins are for what deletes files; this ends programs, as a pane's Close.
      { ...command("Close", "x", "space.close"), separated: true, danger: true },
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
    const item = this.items().find(item => keyOf(item) === keyOf(drawn));
    if (item && !item.off) item.action(cx);
  }

  render(t) {
    const items = this.items().map(item => item.label === "Color" ? { ...item, more: this.colors ? "down" : "right" } : item);
    const close = () => {
      if (this.colors) { this.colors = false; this.colorAt = -1; }
      else closeOverlay(props().overlay);
    };
    // The open colors take left, right and Enter; any other key leaves them.
    const onKey = e => {
      if (!this.colors) return false;
      const count = PALETTE.length;
      if (e.key === "left" || e.key === "right") {
        this.colorAt = this.colorAt < 0 ? (e.key === "right" ? 0 : count - 1) : (this.colorAt + (e.key === "right" ? 1 : count - 1)) % count;
        return true;
      }
      if (e.key === "enter" && this.colorAt >= 0) { this.chooseColor(PALETTE[this.colorAt][0]); return true; }
      if (e.key !== "escape") this.colorAt = -1;
      return false;
    };
    return menuPanel(t, "sheet-side-menu", this.keys, items, (item, cx) => this.choose(item, cx), close,
      { onKey, scroll: this.scroll, after: item => (item.label === "Color" && this.colors ? [this.swatches(t)] : []) });
  }

  swatches(t) {
    const selected = shared("space.colors")?.[this.options.space] ?? DEFAULT_COLOR;
    return h_flex().h(33).px(6).gap(3).items_center().children(PALETTE.map(([token, name], i) =>
      h_flex().id(`swatch-${token}`).size(28).items_center().justify_center().rounded(5)
        .accessibility_label(name).tooltip(name).cursor_pointer().hover(s => s.bg(t.hover))
        .when(i === this.colorAt, el => el.bg(t.selected))
        .on_click(() => this.chooseColor(token))
        .child(h_flex().size(16).items_center().justify_center().rounded(4).bg(markFill(t, token))
          .when(token === selected, el => el.child(icon("check", 16).text_color(t.chrome))))));
  }
}

const connect = () => ({ label: "Connect a machine", icon: "plug", action: () => { closeOverlay(props().overlay); run("mod.open", { name: "machine-add" }); } });

function machinesFromSpaces() {
  const result = new Map([[null, null]]);
  for (const space of spaces()) {
    const name = space.machine ?? null;
    if (!result.get(name) || space.active) result.set(name, space);
  }
  return result;
}
