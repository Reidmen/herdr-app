// First-run welcome over the live app; records finished/skipped in frame.welcomed.

import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { spaces, run, theme, props, closeOverlay, setShared, shared, hc, appHome, readTextFile, writeTextFile, settings, layout, keys, window, checking, nextCommand } from "herdr";
import { pill } from "./button.js";
import { segmented, stepper, toggle } from "./controls.js";
import { Copied } from "./copied.js";
import { keycap } from "./menu-panel.js";
import { linkOf, stateMark } from "./reason.js";
import { formatShortcut } from "./shortcut.js";
import { windowActions, windowBody, windowTitle } from "./window-frame.js";

// The agent mark, the shell and the Changes drawing sit with their owners; the rest is in the shared folder.
const OWN = { agent: "icons/agent.svg", shell: "icons/shell.svg", changes: "mods/changes/changes.svg" };
const W = (name) => OWN[name] ?? `mods/workspace-chrome/${name}.svg`;
const PAGES = 4;
const ASK = "Read ~/.config/herdr-app/AGENTS.md, then tell me what you can change in Herdr.";
const MIGRATE = "Read `herdr-app --skill`, then migrate my keybinds and settings from ~/.config/herdr/config.toml";
const APPEARANCES = [
  [null, "System", "monitor"],
  ["light", "Light", "sun"],
  ["dark", "Dark", "moon"],
];
// The panels the layout offers (its "panel-body" stack), as the tab bar's buttons.
const PANELS = [
  { id: "files", icon: "files", title: "Files", about: "The folder you're in as a tree. Open a file to read it, highlighted." },
  { id: "changes", icon: "changes", title: "Changes", about: "What your agents changed: every file with its diff, and a commit box." },
];

function bound(action) {
  const k = keys().find((b) => b.section === "global" && b.action === action);
  return formatShortcut(k?.keys, window()?.platform === "macos");
}

function find(node, id) {
  if (!node) return null;
  if (node.id === id) return node;
  for (const c of node.children ?? []) {
    const f = find(c, id);
    if (f) return f;
  }
  return null;
}

export default class Welcome extends View {
  init(_props, cx) {
    this.page = 1;
    this.machines = [];
    this.copied = new Copied(cx.timer);
    this.appearance = null;
    this.handle = cx.focus_handle();
    this.handle.focus();
    // It opens while the window is still starting, which takes the keyboard
    // back for its first pane: take it again once that's done.
    cx.timer.after(600, () => this.handle.focus());
    // Asked for again while it is open: Herdr brings it to the front, and it takes the keyboard.
    if (!checking()) cx.spawn(async () => { for (;;) if (await nextCommand() === "focus") this.handle.focus(); });
    cx.spawn(async (cx) => {
      try {
        this.appearance = JSON.parse((await readTextFile(`${appHome()}/settings.json`)) ?? "{}").appearance ?? null;
      } catch {}
      await this.loadMachines();
      cx.notify();
    });
    // Machines added meanwhile (Connect a machine) appear.
    cx.timer.every(3000, (cx) => {
      if (this.page !== 2) return;
      cx.spawn(async (cx) => {
        await this.loadMachines();
        cx.notify();
      });
    });
  }

  async loadMachines() {
    const r = await hc(["machine", "ls", "--json"]).catch(() => null);
    try {
      this.machines = r?.code === 0 ? (JSON.parse(r.stdout).machines ?? []).filter((m) => !m.temporary) : [];
    } catch {
      this.machines = [];
    }
  }

  done(outcome) {
    setShared("frame.welcomed", outcome);
    closeOverlay(props().overlay);
  }

  start() {
    this.done("finished");
    if (spaces().length === 0) run("space.new");
  }

  setAppearance(value, cx) {
    this.appearance = value;
    cx.spawn(async (cx) => {
      const file = `${appHome()}/settings.json`;
      for (let i = 0; i < 3; i++) {
        const raw = await readTextFile(file);
        let p = {};
        try {
          p = raw ? JSON.parse(raw) : {};
        } catch {
          return;
        }
        if (value === null) delete p.appearance;
        else p.appearance = value;
        try {
          await writeTextFile(file, JSON.stringify(p, null, 2) + "\n", raw);
          break;
        } catch {}
      }
      cx.notify();
    });
    cx.notify();
  }

  // The panels picked: the tab bar shows a button for each.
  panels() {
    return shared("workspace.panels") ?? PANELS.map((p) => p.id);
  }

  togglePanel(id) {
    const on = this.panels().includes(id);
    const next = on ? this.panels().filter((x) => x !== id) : [...this.panels(), id];
    setShared("workspace.panels", next);
    const L = layout();
    if (!find(L, "panel")) return;
    if (on) {
      if (find(L, "panel-body")?.active === id || next.length === 0) run("layout.hide", { id: "panel" });
    } else {
      run("layout.select", { stack: "panel-body", child: id });
      run("layout.show", { id: "panel" });
    }
  }

  // Pieces: the app's own list rows, on the window's ground without boxes ---

  para(t, text) {
    return div().w_full().text_size(13).line_height("19px").text_color(t.muted).child(text);
  }

  title(t, text, sub) {
    return v_flex().w_full().gap(4)
      .child(div().text_size(16).line_height("22px").font_semibold().text_color(t.foreground).child(text))
      .when(Boolean(sub), (el) => el.child(this.para(t, sub)));
  }

  // One thing to know: its drawing, its name (end: what stands beside it), what it does, and what to do with it.
  feature(t, icon, title, body, { end = null, more = null } = {}) {
    return h_flex().w_full().gap(12).items_start()
      .child(svg(W(icon)).size(20).flex_none().text_color(t.muted))
      .child(v_flex().flex_1().min_w(0).gap(2)
        .child(h_flex().gap(8).items_center().child(div().text_size(14).line_height("20px").font_medium().text_color(t.foreground).child(title))
          .when(Boolean(end), (el) => el.child(end)))
        .child(this.para(t, body))
        .when(Boolean(more), (el) => el.child(div().w_full().pt(8).child(more))));
  }

  // A setting: its name and its control, as on the pages of Settings.
  setting(t, name, control) {
    return h_flex().w_full().h(36).gap(12).items_center()
      .child(div().flex_1().min_w(0).text_size(14).text_color(t.foreground).child(name)).child(control);
  }

  copyLine(t, text, id = "w-copy") {
    return h_flex().w_full().gap(12).items_center().pl(14).pr(10).py(10).rounded(14).bg(t.raised)
      .child(div().flex_1().min_w(0).text_size(13).line_height("19px").text_color(t.foreground).child(text))
      .child(this.copied.pill(t, id, text, "Copy", { small: true }));
  }

  // Pages ---------------------------------------------------------------

  pageOne(t) {
    return v_flex().w_full().gap(20)
      .child(this.title(t, "Herdr runs your terminals in the background", "The terminals and agents you open here don't live in this window. They run in herdr-core, a small background program on your computer. Close Herdr, update it, or let it crash, and your agents keep working. Open it again and everything is where you left it, as long as the computer is on."))
      .child(this.feature(t, "agent", "Agents tell you when they need you", "A ring while one works, the reason when it asks (Permission, Question, Sign in), a check when it is done."))
      .child(this.feature(t, "list-tree", "Agents can start helpers", "They show up under the agent that started them. Click one to watch it."))
      .child(this.feature(t, "server", "Your other machines, in the same window", "A server or a Mac mini runs its own herdr-core, so its agents keep going even while this laptop sleeps."))
      .child(v_flex().w_full().gap(4).pt(12).border_t(1).border_color(t.border)
        .child(this.setting(t, "Color mode", segmented(t, "w-seg", APPEARANCES, this.appearance, (v, cx) => this.setAppearance(v, cx))))
        .child(this.setting(t, "Zoom", stepper(t, "w-zoom", `${Math.round((settings().zoom ?? 1) * 100)}%`, () => run("app.zoom_out"), () => run("app.zoom_in")))));
  }

  // A machine as the Machines page has it: its name, and its state as a glyph and a word.
  machineRow(t, name, about, state) {
    return h_flex().w_full().h(about ? 41 : 36).gap(12).items_center()
      .child(h_flex().w(20).flex_none().justify_center().child(svg(W("monitor")).size(16).text_color(t.muted)))
      .child(v_flex().flex_1().min_w(0)
        .child(div().truncate().text_size(14).line_height("19px").text_color(t.foreground).child(name))
        .when(Boolean(about), (el) => el.child(div().truncate().text_size(12.5).line_height("17px").text_color(t.dim).child(about))))
      .child(state ? stateMark(t, state) : h_flex().flex_none().gap(5).items_center().text_size(13).text_color(t.dim)
        .child(svg(W("plug")).size(16).flex_none().text_color(t.dim)).child("Connected"));
  }

  pageTwo(t) {
    const herd = Boolean(shared("herd.enabled"));
    const here = shared("machine.here");
    return v_flex().w_full().gap(20)
      .child(this.title(t, "Add your other machines", herd
        ? "Set up Your herd to link your computers and phone with end-to-end encryption, or pick a host from your ssh config."
        : "Pick a host from your ssh config. Herdr connects, installs herdr-core there if it's missing, and lists that machine in the sidebar with its own spaces."))
      .child(v_flex().w_full().gap(4)
        .child(this.machineRow(t, here || "This computer", here ? "This computer" : null, null))
        .children(this.machines.map((m) => v_flex().w_full().gap(4)
          .child(this.machineRow(t, m.name, null, linkOf(m.name, [], { [m.name]: m.state })))
          .when(m.state === "needs_login", (el) => el.child(this.copyLine(t, `hc machine login ${m.name}`, `w-login-copy-${m.name}`))))))
      .child(h_flex().child(pill(t, "w-add-machine", "plug", herd ? "Set up your herd or add a machine" : "Connect a machine", () => run("mod.open", { name: "machine-add" }))))
      .child(this.para(t, "Not now? It is in Settings too, under Machines."));
  }

  pageThree(t) {
    // The first look at this page asks: nothing is picked yet (skipping the
    // welcome leaves both on).
    if (shared("workspace.panels") === undefined || shared("workspace.panels") === null) setShared("workspace.panels", []);
    return v_flex().w_full().gap(20)
      .child(this.title(t, "Choose your panels", "Turn one on and it appears beside your terminals: move this window by its title to see it. Later, the button at the end of the tab bar opens and closes them."))
      .children(PANELS.map((p) => h_flex().id(`w-panel-${p.id}`).w_full().gap(16).items_center()
        .child(div().flex_1().min_w(0).child(this.feature(t, p.icon, p.title, p.about)))
        .child(toggle(t, `w-panel-switch-${p.id}`, p.title, this.panels().includes(p.id), (_e, cx) => {
          this.togglePanel(p.id);
          cx.notify();
        }))))
      .child(div().w_full().pt(20).border_t(1).border_color(t.border)
        .child(this.feature(t, "puzzle", "Your agent can make more", "Ask it for a board of your agents, your pull requests, a cost meter, or the sidebar on the right. Not sure what's possible? Ask it that too.")));
  }

  pageFour(t) {
    const all = bound("app.palette");
    return v_flex().w_full().gap(20)
      .child(this.title(t, "Make it yours", "Every part of this window is a layout or a mod: plain files your agent can change or add to. Give it this line, then ask for anything, like \u201cmove the sidebar to the right\u201d."))
      .child(this.copyLine(t, ASK))
      .when(Boolean(all), (el) => el.child(this.feature(t, "command", "One key opens everything", "Every action by its name and its key, the same in every layout.", { end: keycap(t, all) })))
      .child(this.feature(t, "shell", "Your terminals, outside this window too", "In any terminal, hc ls lists everything that runs and hc attach t3 opens one. Your agents can use hc to start and watch other agents."))
      .child(this.feature(t, "keyboard", "Coming from herdr?", "This is a new app on a new core: your old workspaces stay where they are. To bring your keys and settings, give your agent this line:",
        { more: this.copyLine(t, MIGRATE, "w-migrate-copy") }));
  }

  render() {
    const t = theme();
    const go = (page, cx) => {
      this.page = Math.max(1, Math.min(PAGES, page));
      cx.notify();
    };
    const dots = h_flex().flex_none().gap(6).accessibility_label(`Step ${this.page} of ${PAGES}`)
      .children([...Array(PAGES)].map((_, i) => div().size(6).rounded(3).bg(i + 1 === this.page ? t.foreground : t.float_border ?? t.border)));
    const next = this.page < PAGES
      ? pill(t, "w-next", "arrow-right", this.page === 2 && !this.machines.length ? "Not now" : "Next", (_e, cx) => go(this.page + 1, cx), { kind: "main" })
      : pill(t, "w-start", "arrow-right", spaces().length ? "Done" : "Open a space", () => this.start(), { kind: "main" });
    const back = pill(t, "w-back", "chevron-left", "Back", (_e, cx) => go(this.page - 1, cx));
    return v_flex()
      .id("welcome")
      .track_focus(this.handle)
      .size_full()
      .bg(t.popover)
      .on_key_down((e, cx) => {
        const k = e.key;
        const m = e.modifiers;
        if (k === "escape") return this.done("skipped");
        // On a control of its own a key is that control's.
        if (m.control || m.alt || m.platform || !this.handle.is_focused()) return;
        if (k === "enter" || k === "right") {
          if (this.page === PAGES) return k === "enter" ? this.start() : undefined;
          go(this.page + 1, cx);
        } else if (k === "left") go(this.page - 1, cx);
        else return;
        cx.stop_propagation();
      })
      .child(windowTitle(t, "w-close", "Welcome to Herdr", () => this.done("skipped"),
        { lead: image("frame/welcome/herdr.png").size(24).rounded(6).flex_none(), note: "Beta", leave: "Skip the welcome" }))
      .child(windowBody("w-body", [this.pageOne, this.pageTwo, this.pageThree, this.pageFour][this.page - 1].call(this, t)))
      .child(windowActions(t, this.page > 1 ? [back, next] : [next], dots));
  }
}
