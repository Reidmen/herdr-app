import { div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, Popup, ScrollHandle } from "gpui-base";
import { alpha } from "../button.js";
import { mono } from "../ui.js";
import { STATES, elapsed, hue, linkOf, machineOf } from "../reason.js";
import { here } from "../here.js";
import { logIn } from "../login.js";
import { agents, hc, exec, run, updates, settings, shared, openOverlay, window } from "herdr";

async function herdCommand(args) {
  const r = await hc(["--json", ...args]);
  let value;
  try { value = JSON.parse(r.stdout || r.stderr); } catch {}
  if (r.code === 0 && value) return value;
  throw Object.assign(new Error(value?.error?.message ?? (r.stderr || r.stdout || "Herdr core didn't answer.").trim()),
    { kind: value?.error?.kind });
}

function accessLabel(member) {
  return member.outbound === "everyone" && !member.expires_at ? "Full access" : "Limited access";
}

function herdAddAction(status) {
  if (!status || status.error || status.equivocated || ["removed", "equivocated"].includes(status.sync_state)) return null;
  if (status.joined === false) return "setup";
  if (status.joined && status.admin && status.sync_state === "connected" && !["cut", "expired"].includes(status.relay_state)) return "invite";
  return null;
}

export const herdEnabled = () => Boolean(shared("herd.enabled"));

export const herdPage = {
  initHerd() {
    this.machineList = null;
    this.machineBusy = {};
    this.machineResults = {};
    this.wslDistros = [];
    this.renameInput = InputState.new();
    this.renameInput.on("focus", (_e, cx) => { this.renameFocused = true; cx.notify(); });
    this.renameInput.on("blur", (_e, cx) => { this.renameFocused = false; cx.notify(); });
    this.renameInput.on("change", (_e, cx) => {
      if (this.machineEdit?.action === "rename") this.machineEdit.name = this.renameInput.value();
      cx.notify();
    });
    this.renameInput.on("submit", (_e, cx) => {
      const edit = this.machineEdit;
      if (edit?.action === "rename") this.machineAction(edit.machine, "rename", cx, edit.name);
    });
  },

  enterHerd(cx) {
    cx.spawn(async (cx) => {
      await Promise.all([this.loadMachines(), window()?.platform === "windows" && this.loadWsl()]);
      cx.notify();
    });
    this.machinePoll = cx.timer.every(3000, (cx) => {
      if (this.section !== "machines" || !window()?.visible || this.herdBusy || Object.keys(this.machineBusy).length) return;
      cx.spawn(async (cx) => {
        await this.loadMachines();
        cx.notify();
      });
    });
  },

  leaveHerd() {
    this.machinePoll?.cancel();
    this.machinePoll = null;
  },

  cancelHerdEdit() {
    if (!this.machineEdit && !this.herdConfirm) return false;
    this.machineEdit = null;
    this.herdConfirm = null;
    return true;
  },

  // Its page takes this one's place, beside the sidebar; leaving it comes back here.
  openMachineAdd(tab, herdSsh) {
    openOverlay({ mod: "machine-add", kind: "page", over: "work", props: { from: "settings", tab, herdSsh } });
  },

  loadMachines() {
    if (!this.machineLoad) {
      this.machineLoad = this.readMachines().finally(() => { this.machineLoad = null; });
    }
    return this.machineLoad;
  },

  async readMachines() {
    const herd = herdEnabled() ? herdCommand(["network", "status"]).catch(error => ({ error })) : Promise.resolve(null);
    try {
      const r = await hc(["machine", "ls", "--json"]);
      if (r.code !== 0) throw new Error(r.stderr || r.stdout || "Couldn't read machines.");
      const list = JSON.parse(r.stdout).machines;
      if (!Array.isArray(list)) throw new Error("Couldn't read machines.");
      this.machineList = list;
      this.machineError = null;
    } catch (e) {
      this.machineError = String(e);
    } finally {
      this.herd = await herd;
    }
  },

  async refreshMachines() {
    await this.machineLoad;
    await this.loadMachines();
  },

  async loadWsl() {
    try {
      const w = await exec("wsl.exe", ["--list", "--quiet"]);
      if (w.code !== 0) throw new Error(w.stderr || w.stdout || `wsl.exe exited with ${w.code}`);
      this.wslListError = null;
      this.wslDistros = w.stdout
        .split(/\r?\n/)
        .map((s) => s.replace(/\0/g, "").trim())
        .filter((s, i, all) => s && !["docker-desktop", "docker-desktop-data"].includes(s.toLowerCase()) && all.findIndex((d) => d.toLowerCase() === s.toLowerCase()) === i);
    } catch (e) { this.wslListError = `Couldn't list WSL distros: ${String(e)}`; }
  },

  machineAction(machine, action, cx, name) {
    if (this.machineBusy[machine]) return;
    if (action === "rename" && (!name?.trim() || name.trim() === machine)) return;
    this.machineBusy[machine] = action;
    // How long it has taken is all that is known until hc has its answer.
    (this.machineSince ??= {})[machine] = Date.now();
    const clock = cx.timer?.every?.(1000, (cx) => cx.notify());
    delete this.machineResults[machine];
    this.machineEdit = null;
    this.handle.focus();
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const args = ["machine", action, machine];
        // Where the last login's end ends the programs, removing one can end them.
        const stays = this.machineList?.find((m) => m.name === machine)?.keeps_running_after_logout !== false;
        if (action === "rename") args.push(name.trim());
        // An update copies herdr-core over the network: minutes on a slow line.
        const r = action === "update" ? await exec("hc", args, { timeout: 600000 }) : await hc(args);
        let payload = null;
        try { payload = JSON.parse(r.stdout || r.stderr); } catch {}
        if (r.code !== 0) throw new Error(payload?.error?.message || (r.stderr || r.stdout || "It didn't work.").trim());
        const message = action === "update"
          ? `Updated ${machine}${payload?.version ? ` to hc ${payload.version}` : ""}; its terminals kept running.`
          : action === "rename" ? `Renamed ${machine} to ${name.trim()}.` : `Removed ${machine}${stays ? "; its terminals keep running there" : ""}.`;
        if (action === "update") this.machineResults[machine] = { message, ok: true };
        else this.machineNotice = message;
        const top = this.stack?.at(-1);
        if (top?.machine === machine) {
          if (action === "rename") Object.assign(top, { machine: name.trim(), name: name.trim() });
          if (action === "rm") this.popPage(cx);
        }
      } catch (e) {
        this.machineResults[machine] = { message: String(e), ok: false };
      } finally {
        await this.refreshMachines();
        delete this.machineBusy[machine];
        clock?.cancel?.();
        cx.notify();
      }
    });
  },

  // "Updating 0:12", from its third second on.
  busyWord(machine) {
    const word = { update: "Updating", rename: "Renaming", rm: "Removing" }[this.machineBusy[machine]];
    const ran = Date.now() - (this.machineSince?.[machine] ?? Date.now());
    return ran > 2000 ? `${word} ${elapsed(ran)}` : `${word}…`;
  },

  olderCore(remote, local) {
    const parse = (v) => /^(\d+)\.(\d+)\.(\d+)(?:-([^+]+))?(?:\+.*)?$/.exec(v ?? "");
    const a = parse(remote), b = parse(local);
    if (!a || !b) return false;
    for (let i = 1; i <= 3; i++) {
      if (+a[i] !== +b[i]) return +a[i] < +b[i];
    }
    if (!a[4] || !b[4]) return Boolean(a[4] && !b[4]);
    const x = a[4].split("."), y = b[4].split(".");
    for (let i = 0; i < Math.max(x.length, y.length); i++) {
      if (x[i] === y[i]) continue;
      if (x[i] === undefined || y[i] === undefined) return x[i] === undefined;
      const xn = /^\d+$/.test(x[i]), yn = /^\d+$/.test(y[i]);
      return xn && yn ? +x[i] < +y[i] : xn !== yn ? xn : x[i] < y[i];
    }
    return false;
  },

  // A machine's health as a glyph and a word, from the shared state words.
  machineHealth(t, state) {
    const key = linkOf("m", [], { m: state });
    if (!key) return { key, word: "Connected", icon: "mods/workspace-chrome/plug.svg", color: t.dim };
    const view = STATES[key];
    return { key, word: view.word, icon: view.icon, color: hue(t, view.color) };
  },

  healthMark(t, health) {
    return h_flex().flex_none().items_center().gap(5)
      .child(svg(health.icon).size(16).flex_none().text_color(health.color))
      .child(div().text_size(13).text_color(health.color).when(health.key === "refused", el => el.font_semibold()).child(health.word));
  },

  // "seen now" while it answers, else when the link broke (hc's since_ms).
  seenAt(m, connected, now = Date.now()) {
    if (connected) return "seen now";
    if (!m.since_ms) return null;
    const d = new Date(m.since_ms), two = (n) => String(n).padStart(2, "0");
    const day = new Date(now).toDateString() === d.toDateString() ? "" : `${d.getDate()}.${d.getMonth() + 1}. `;
    return `seen ${day}${two(d.getHours())}:${two(d.getMinutes())}`;
  },

  agentCount(machine) {
    const n = agents().filter((a) => machineOf(a.address) === machine).length;
    return n === 0 ? null : n === 1 ? "1 agent" : `${n} agents`;
  },

  openMachine(name, cx) {
    this.cancelHerdEdit();
    this.stack.push({ machine: name, name });
    this.detailScroll?.release();
    this.detailScroll = ScrollHandle.new();
    this.handle.focus();
    cx.notify();
  },

  // What sits under a machine's name when it is in two places at once.
  herdSwitch(t, m, members) {
    if (this.machineBusy[m.name]) return null;
    if (m.shadows_network && members.some(member => member.name === m.shadows_network)) {
      return this.herdBusy ? null : this.button(t, `st-switch-${m.name}`, "Switch to herd", (_e, cx) => {
        this.herdAction(["machine", "rm", "--ssh", m.name], cx, "ssh:" + m.name);
      }, "secondary", "refresh-cw");
    }
    if (herdEnabled() && this.herd?.admin && !members.some(member => member.name === m.name)) {
      return this.button(t, `st-add-herd-${m.name}`, "Add to herd", () => this.openMachineAdd("invite", {
        name: m.name, target: m.target, existing: true,
      }), "secondary", "plus");
    }
    return null;
  },

  machineRow(t, m) {
    const busy = this.machineBusy[m.name];
    const health = this.machineHealth(t, m.state);
    const members = herdEnabled() ? this.herd?.members ?? [] : [];
    const shadowed = m.shadows_network && members.some(member => member.name === m.shadows_network);
    const about = ["SSH", this.agentCount(m.name), this.seenAt(m, !health.key),
      m.keeps_running_after_logout === false ? "agents stop at logout" : null,
      shadowed ? "also in your herd" : null].filter(Boolean).join(", ");
    const move = this.herdSwitch(t, m, members);
    const row = v_flex().w_full()
      .child(this.line(t, "st-machine-" + m.name, {
        // Herdr can't tell what kind of machine it is: the plain computer.
        icon: "mods/workspace-chrome/monitor.svg",
        title: m.name,
        about: busy ? this.busyWord(m.name) : about,
        mark: this.healthMark(t, health),
        onClick: (_e, cx) => this.openMachine(m.name, cx),
      }));
    if (move) row.child(h_flex().pl(48).pb(6).child(move));
    const result = this.machineResults[m.name];
    if (result && !result.ok) row.child(div().pl(48).pb(6).text_size(12.5).text_color(t.danger).child(result.message));
    const error = this.herdErrors?.["ssh:" + m.name];
    if (error) row.child(div().pl(48).pb(6).child(this.notice(t, error)));
    return row;
  },

  machineDetail(t, name, localVersion) {
    const m = (this.machineList ?? []).find((x) => x.name === name);
    if (!m) return this.notice(t, this.machineList ? "This machine is no longer in the list." : "Reading machines…");
    const busy = this.machineBusy[m.name];
    const edit = this.machineEdit?.machine === m.name ? this.machineEdit : null;
    const members = herdEnabled() ? this.herd?.members ?? [] : [];
    const shadowed = m.shadows_network && members.some(member => member.name === m.shadows_network);
    const health = this.machineHealth(t, m.state);
    const rows = [
      this.row(t, "State", [this.seenAt(m, !health.key), this.agentCount(m.name)].filter(Boolean).join(", ") || null, this.healthMark(t, health)),
      this.row(t, "Address", health.key && m.why ? m.why : null, div().text_size(12.5).font_family(mono()).text_color(t.muted).child(m.target ?? "")),
      this.row(t, "herdr-core", m.version ? null : "The version is not known.",
        h_flex().gap(8).items_center()
          .when(Boolean(m.version), el => el.child(div().text_size(12.5).font_family(mono()).text_color(t.muted).child(`hc ${m.version}`)))
          .when(!busy && this.olderCore(m.version, localVersion), el => el.child(
            this.button(t, `st-m-update-${m.name}`, "Update", (_e, cx) => this.machineAction(m.name, "update", cx), "secondary", "download")))),
    ];
    if (m.state === "needs_login") {
      const command = `hc machine login ${m.name}`;
      rows.push(v_flex().w_full().px(20).py(9).gap(8)
        .child(div().text_size(13.5).text_color(t.foreground).child("Run this in a terminal to log in again:"))
        .child(div().text_size(12.5).font_family(mono()).text_color(t.muted).child(command))
        .child(h_flex().gap(8).flex_wrap()
          .child(this.button(t, `st-m-login-${m.name}`, "Log in", () => {
            this.closeWindow();
            logIn(m.name);
          }, "primary", "key-round"))
          .child(this.copied.pill(t, `st-m-login-copy-${m.name}`, command, "Copy command", { small: true }))));
    }
    if (m.keeps_running_after_logout === false) {
      const user = m.logout_linger_user;
      const linger = `sudo loginctl enable-linger -- ${user && /^[a-z0-9_@%+=:,./-]+$/i.test(user) ? user : user ? `'${user.replace(/'/g, "'\\''")}'` : "<user>"}`;
      rows.push(this.row(t, "Agents stop when you disconnect", `The server ends your programs when your last login closes. Run this on ${m.name} once:`));
      rows.push(h_flex().w_full().px(20).pb(6).gap(8).items_center()
        .child(div().flex_1().min_w(0).text_size(12.5).font_family(mono()).text_color(t.muted).child(linger))
        .child(this.copied.pill(t, `st-m-logout-copy-${m.name}`, linger, "Copy command", { small: true })));
    }
    const controls = h_flex().w_full().px(20).py(9).gap(8).flex_wrap().items_center();
    if (busy) controls.child(svg("mods/workspace-chrome/spinner.svg").size(16).text_color(t.working).spin(1600))
      .child(div().text_size(12.5).text_color(t.muted).child(busy === "update" ? `${this.busyWord(m.name)}: copying this computer's herdr-core. Its terminals keep running.` : this.busyWord(m.name)));
    else {
      const move = this.herdSwitch(t, m, members);
      if (move) controls.child(move);
      for (const [action, label, icon] of [["rename", "Rename", "pencil"], ["rm", "Remove", "trash"]]) {
        if (action === "rm" && (shadowed || edit?.action === "rm")) continue;
        controls.child(this.button(t, `st-m-${action}-${m.name}`, label, (_e, cx) => {
          this.machineEdit = { machine: m.name, action, name: m.name };
          if (action === "rename") {
            this.renameInput.set_value(m.name);
            this.renameInput.set_selected_range({ start: 0, end: encodeURIComponent(m.name).replace(/%[0-9A-F]{2}/g, "_").length });
            this.renameFocused = true;
            this.renameInput.focus();
          }
          cx.notify();
        }, action === "rm" ? "danger" : "secondary", icon));
      }
    }
    rows.push(controls);
    const page = v_flex().w_full().gap(14).child(this.rows(t, rows));
    if (edit && !busy) {
      const cancelEdit = (_e, cx) => { this.machineEdit = null; this.handle.focus(); cx.notify(); };
      if (edit.action === "rm") page.child(this.confirmStrip(t, `st-m-rm-${m.name}-strip`,
        m.keeps_running_after_logout === false
          ? `Remove ${m.name}? That server ends your programs when your last login closes, so what runs there can end${this.agentCount(m.name) ? `: ${this.agentCount(m.name)}` : ""}.`
          : `Remove ${m.name}? Its terminals keep running there.`, cancelEdit,
        (_e, cx) => this.machineAction(m.name, "rm", cx)));
      else page.child(v_flex().gap(6)
        .child(div().text_size(12.5).text_color(t.dim).child("New name (addresses using the old name stop working)"))
        .child(h_flex().gap(6).items_center()
          .child(div().flex_1().min_w(0).on_mouse_down("left", (_e, cx) => cx.stop_propagation())
            .child(Input.new(this.renameInput).w_full().h(32).px(10).rounded(9).border_2()
              .border_color(this.renameFocused ? t.ring : "#00000000").bg(t.raised).text_size(13.5).text_color(t.foreground)))
          .child(this.button(t, `st-m-cancel-${m.name}`, "Cancel", cancelEdit, "secondary", "x"))
          .child(this.button(t, `st-m-save-${m.name}`, "Save", (_e, cx) => this.machineAction(m.name, "rename", cx, edit.name), "secondary", "check"))));
    }
    const result = this.machineResults[m.name];
    if (result) page.child(div().text_size(12.5).text_color(result.ok ? t.muted : t.danger).child(result.message));
    const error = this.herdErrors?.["ssh:" + m.name];
    if (error) page.child(this.notice(t, error));
    return page;
  },

  // Look, Input and Notifications, each with what it is set to now.
  otherSettings(t) {
    const go = (id) => (_e, cx) => this.selectSection(id, cx);
    const s = settings() ?? {};
    const person = this.person ?? {};
    const theme = (s.dark ? s.theme_dark : s.theme_light) ?? "";
    const mode = { light: "Light", dark: "Dark" }[person.appearance] ?? "System";
    const sounds = person.sounds?.enabled !== false ? "sounds on" : "sounds off";
    return v_flex().w_full().mt(14).pt(18).gap(4).border_t(1).border_color(t.hairline)
      .child(this.line(t, "st-go-look", { icon: "mods/workspace-chrome/palette.svg", title: "Look", onClick: go("look"),
        value: [mode, theme.replace(/[-_]+/g, " ").replace(/(^|\s)\p{L}/gu, (c) => c.toUpperCase()), `font ${Math.round(person.font_size ?? 14)}`].filter(Boolean).join(", ") }))
      .child(this.line(t, "st-go-keyboard", { icon: "mods/workspace-chrome/keyboard.svg", title: "Input", value: "Keys", onClick: go("keyboard") }))
      .child(this.line(t, "st-go-alerts", { icon: "mods/workspace-chrome/bell.svg", title: "Notifications", onClick: go("alerts"),
        value: `${person.notifications === "system" ? "System" : "In-app"}, ${sounds}` }));
  },

  selectWsl(value, cx) {
    const now = this.person.wsl ?? null;
    this.picking = null;
    this.handle.focus();
    if (now === value) {
      cx.notify();
      return;
    }
    // Saved at once: the next start applies it, and Setup installs hc or offers a retry there.
    this.change((p) => {
      if (value === null) delete p.wsl;
      else p.wsl = value;
    }, cx, "wsl");
  },

  wslButton(t) {
    const open = this.picking === "wsl";
    const label = this.person.wsl ? `${this.person.wsl} (WSL)` : "Windows";
    const trigger = h_flex()
      .id("st-wsl-button")
      .min_w(140)
      .px(12)
      .py(5)
      .gap(8)
      .items_center()
      .justify_between()
      .rounded(7)
      .border_1()
      .border_color(open ? t.accent : t.border)
      .bg(t.control)
      .role("button").accessibility_label(label).tab_index(0).focus_ring(t.ring)
      .cursor_pointer()
      .hover((s) => s.bg(t.control_hover))
      .child(div().text_size(13.5).text_color(t.foreground).child(label))
      .child(svg("mods/workspace-chrome/chevron-down.svg").size(16).text_color(t.muted));
    trigger.on_click((_e, cx) => {
      this.picking = open ? null : "wsl";
      if (open) this.handle.focus();
      cx.notify();
    });
    return Popup.new("st-wsl-popover", trigger)
      .when(open, (el) => el.content(this.wslList(t)));
  },

  wslList(t) {
    const now = this.person.wsl ?? null;
    const distros = [...this.wslDistros];
    if (now && !distros.includes(now)) distros.unshift(now);
    const choices = [[null, "Windows"], ...distros.map((d) => [d, `${d} (WSL)`])];
    return v_flex()
      .id("st-wsl-list")
      .on_mouse_down_out((_e, cx) => { this.picking = null; cx.notify(); })
      .min_w(140)
      .mt(4)
      .p(4)
      .rounded(8)
      .border_1()
      .border_color(t.border)
      .bg(t.popover)
      .shadow_md()
      .children(
        choices.map(([value, label]) => {
          const on = now === value;
          return h_flex()
            .id(`st-wsl-${value ?? "windows"}`)
            .px(10)
            .py(6)
            .gap(12)
            .items_center()
            .justify_between()
            .rounded(6)
            .role("list_box_option").accessibility_label(label).tab_index(0).focus_ring(t.ring, -2)
            .cursor_pointer()
            .hover((s) => s.bg(t.raised))
            .on_click((_e, cx) => this.selectWsl(value, cx))
            .child(div().text_size(13.5).text_color(on ? t.foreground : t.muted).child(label))
            .when(on, (el) => el.child(svg("mods/workspace-chrome/check.svg").size(16).text_color(t.accent)));
        }),
      );
  },

  machineHeaderAction(t) {
    if (!herdEnabled()) return null; // the list ends with "Connect a machine"
    const action = herdAddAction(this.herd);
    if (action === "setup") return this.primaryButton(t, "st-herd-setup", "Set up", () => this.openMachineAdd(), "arrow-right");
    return this.primaryButton(t, "st-herd-invite", "Add a machine", () => this.openMachineAdd(action === "invite" ? undefined : "ssh"), "plug");
  },

  herdStatus(t) {
    const status = this.herd;
    let title = "Reading herd status…";
    let subtitle = "";
    let color = t.dim;
    let cloud = false;
    let paused = false;
    if (status?.error) {
      const unsupported = ["usage", "unknown_method", "method_not_found"].includes(status.error.kind);
      title = unsupported ? "Update herdr-core" : "Herd status unavailable";
      subtitle = unsupported ? "Install the latest herdr-core to use Your herd." : status.error.message;
    } else if (status?.sync_state === "removed") {
      title = "Removed";
      subtitle = "This computer was removed from the herd and needs a new invite to rejoin.";
      color = t.error ?? t.blocked;
    } else if (status?.equivocated || status?.sync_state === "equivocated") {
      title = "Quarantined";
      subtitle = "Network conflict detected";
      color = t.error ?? t.blocked;
    } else if (status?.joined) {
      if (status.relay_state === "cut" || status.relay_state === "expired") {
        paused = true;
        title = "Relay access paused";
        color = t.blocked;
        cloud = true;
        subtitle = "Check your account to restore relay access.";
      } else if (status.sync_state === "kx_mismatch") {
        title = "Update needed";
        color = t.blocked;
        subtitle = "Update herdr-core to sync.";
      } else if (status.sync_state === "connected") {
        title = "Connected";
        color = t.ansi2;
        cloud = status.mode === "hosted";
        const relay = status.relays?.[0]?.replace(/^https?:\/\//, "").replace(/\/$/, "");
        subtitle = cloud ? "Herdr Cloud" : ["Self-hosted", relay].filter(Boolean).join(" · ");
      } else {
        title = "Offline";
        subtitle = "Reconnecting to herd…";
      }
    } else if (status?.joined === false) {
      title = "Set up your herd";
      subtitle = "Connect another computer or your phone.";
    }

    const subRow = h_flex().gap(6).items_center().flex_wrap()
      .when(Boolean(subtitle), el => el.child(div().text_size(12.5).text_color(t.muted).child(subtitle)))
      .when(cloud, el => el
        .when(Boolean(subtitle), r => r.child(div().text_size(12.5).text_color(t.dim).child("·")))
        .child(div().id("st-herd-cloud").text_size(12.5).text_color(t.accent).cursor_pointer()
          .hover(s => s.opacity(0.8)).on_click((_e, cx) => cx.open_url("https://cloud.herdr.dev"))
          .child("cloud.herdr.dev ↗")));
    return v_flex().mx(20).gap(5).rounded(16).border_1().border_color(paused ? alpha(t.blocked, 0.376) : t.border)
      .bg(t.popover)
      .child(h_flex().w_full().px(16).py(14).gap(12).items_center().justify_between()
        .child(h_flex().gap(10).items_center().flex_1().min_w(0)
          .child(div().size(8).flex_none().rounded_full().bg(color))
          .child(v_flex().gap(3).flex_1().min_w(0)
            .child(div().text_size(13.5).font_semibold().text_color(t.foreground).child(title))
            .child(subRow))))
      .when(status?.joined && !status.admin, el => el.child(div().px(16).pb(12).text_size(12.5).text_color(t.muted).child("Limited access · only herd admins can invite devices and manage access.")));
  },

  herdAction(args, cx, key) {
    if (this.herdBusy) return;
    const errors = this.herdErrors ??= {};
    delete errors[key];
    this.herdBusy = true;
    cx.notify();
    cx.spawn(async cx => {
      try {
        await herdCommand(args);
        await this.refreshMachines();
        if (args[1] === "rm" && !args.includes("--ssh") && this.stack?.at(-1)?.key === args[2]) this.popPage(cx);
      } catch (error) {
        errors[key] = error.message;
      } finally {
        this.herdBusy = false;
        cx.notify();
      }
    });
  },

  memberRow(t, member, machines, device = false) {
    const machine = machines.find(m => m.key === member.key || m.shadows_network === member.name);
    const online = ["connected", "online"].includes(machine?.state) || Boolean(device && member.core_id);
    const limited = member.outbound !== "everyone" || Boolean(member.expires_at);
    const status = member.blocked ? "Blocked" : online ? "Online" : "Offline";
    return h_flex().id("st-device-" + member.key).w_full().h(41).px(20).gap(10).items_center().rounded(10)
      .role("button").accessibility_label(member.name).tab_index(0).focus_ring(t.ring, -3).cursor_pointer().hover(s => s.bg(t.raised))
      .on_click((_e, cx) => {
        this.pushDevice(member, cx);
      })
      .child(this.iconBox(t, device ? "smartphone" : "monitor"))
      .child(v_flex().flex_1().min_w(0).gap(2)
        .child(h_flex().gap(6).items_center()
          .child(div().min_w(0).truncate().text_size(13.5).text_color(t.foreground).child(member.name))
          .when(limited, el => el.child(this.pill(t, "Limited", "warn"))))
        .child(h_flex().gap(6).items_center().flex_wrap().text_size(12.5).text_color(t.muted)
          .child(device ? accessLabel(member) : "Your herd")
          .when(Boolean(machine?.version), el => el.child(div().font_family(mono()).child("· hc " + machine.version)))))
      .child(h_flex().flex_none().items_center().gap(8)
        .child(div().size(7).rounded_full().bg(member.blocked ? t.error ?? t.blocked : online ? t.ansi2 : t.dim))
        .child(div().text_size(12.5).text_color(t.dim).child(status))
        .child(svg("mods/workspace-chrome/chevron-right.svg").size(16).text_color(t.dim)));
  },

  deviceDetail(t, member) {
    const machines = (this.herd.members ?? []).filter(m => !m.blocked && m.inbound !== "nobody");
    const all = member.outbound === "everyone";
    const limited = !all || Boolean(member.expires_at);
    const scope = new Set((member.outbound ?? "").split(","));
    const selected = machine => all || scope.has(machine.name) || scope.has(machine.key);
    const canChange = this.herd.admin && !this.herdBusy;
    const lastAdmin = member.admin && this.herd.members.filter(m => m.admin && !m.expires_at).length <= 1;
    const key = member.fingerprint ?? member.key;
    const adminKey = "admin:" + member.key;
    const scopeKey = "scope:" + member.key;
    const expiryKey = "expiry:" + member.key;
    const access = (key, args, cx) => this.herdAction(["machine", "access", member.key, ...args], cx, key);
    const error = key => this.herdErrors?.[key];
    const admin = this.toggle(t, "st-device-admin", member.admin, canChange && !lastAdmin && !limited
      ? (_e, cx) => access(adminKey, ["--admin", member.admin ? "off" : "on"], cx) : undefined);
    const accessRows = [
      this.row(t, limited ? "Limited access" : "Full access",
        limited ? "Access can be limited by machine or expiry." : "Every machine, no end", div()),
      this.row(t, "Manage the herd", lastAdmin ? "At least one admin is required." : limited ? "Admins need full access with no expiry." : "", admin),
    ];
    if (error(adminKey)) accessRows.push(div().px(20).py(8).child(this.notice(t, error(adminKey))));
    if (machines.length) {
      const editable = this.herd.admin && !member.admin;
      accessRows.push(v_flex().gap(6).px(20).py(9)
        .child(div().text_size(12.5).font_medium().text_color(t.muted).child("Can reach these machines"))
        .when(!editable, el => el.child(div().text_size(12.5).text_color(t.dim)
          .child(machines.filter(selected).map(machine => machine.name).join(", ") || "None")))
        .when(editable, el => el.child(v_flex().children(machines.map(machine => {
          const on = selected(machine);
          return h_flex().id("st-device-scope-" + machine.key).gap(9).items_center()
            .px(8).py(5).rounded(6).text_size(12.5).text_color(t.foreground)
            .when(canChange, row => row.role("check_box").accessibility_label(machine.name).tab_index(0).focus_ring(t.ring, -2).cursor_pointer().hover(s => s.bg(t.raised)).on_click((_e, cx) => {
              const keys = machines.filter(other => other.key === machine.key ? !on : selected(other)).map(other => other.key);
              const outbound = keys.length === machines.length ? "everyone" : keys.join(",") || "off";
              access(scopeKey, ["--outbound", outbound], cx);
            }))
            .child(div().size(16).flex_none().rounded(4).flex().justify_center().items_center()
              .bg(on ? t.accent : t.control).border_1().border_color(on ? t.accent : t.border)
              .when(on, box => box.child(svg("mods/workspace-chrome/check.svg").size(16).text_color(t.accent_foreground))))
            .child(machine.name);
        }))))
        .when(Boolean(error(scopeKey)), el => el.child(this.notice(t, error(scopeKey)))));
    }
    if (member.expires_at) {
      const days = Math.max(0, Math.ceil((member.expires_at - Date.now() / 1000) / 86400));
      const expiry = this.herd.admin ? h_flex().gap(6).flex_wrap()
        .child(this.button(t, "st-device-extend", "Extend +7d", canChange ? (_e, cx) => {
          const seconds = Math.max(0, Math.ceil(member.expires_at - Date.now() / 1000)) + 604800;
          access(expiryKey, ["--extend", seconds + "s"], cx);
        } : undefined, "secondary", "plus"))
        .child(this.button(t, "st-device-no-expiry", "Remove expiry", canChange
          ? (_e, cx) => access(expiryKey, ["--no-expiry"], cx) : undefined, "secondary", "x")) : div();
      accessRows.push(this.row(t, days ? "Access ends in " + days + (days === 1 ? " day" : " days") : "Access expired", "", expiry));
      if (error(expiryKey)) accessRows.push(div().px(20).py(8).child(this.notice(t, error(expiryKey))));
    }
    return v_flex().gap(20)
      .child(this.group(t, "Access", accessRows))
      .child(this.group(t, "Key", [this.row(t, "Fingerprint", null, h_flex().gap(8).flex_wrap().items_center()
        .child(div().text_size(12.5).max_w_full().min_w(0).font_family(mono()).text_color(t.muted).child(key))
        .child(this.copied.pill(t, "st-device-copy", key, "Copy", { small: true })))]))
      .when(this.herd.admin, el => el.child(this.herdDanger(t, "Remove from herd",
        "Remove " + member.name + "? This device will need a new invite to rejoin.",
        ["machine", "rm", member.key])));
  },

  herdDanger(t, title, about, args) {
    const key = "danger:" + args.join(":");
    const confirming = this.herdConfirm === key;
    const error = this.herdErrors?.[key];
    const controls = confirming
      ? this.confirmStrip(t, "st-herd-confirm", null,
          (_e, cx) => { this.herdConfirm = null; cx.notify(); },
          (_e, cx) => {
            if (this.herdConfirm !== key) return;
            this.herdConfirm = null;
            this.herdAction(args, cx, key);
          })
      : this.button(t, "st-herd-danger", title, this.herdBusy
          ? undefined : (_e, cx) => { this.herdConfirm = key; cx.notify(); }, "danger", "trash");
    return this.rows(t, [
      this.row(t, title, about, controls),
      ...(error ? [div().px(20).py(8).child(this.notice(t, error))] : []),
    ]);
  },

  machines(t) {
    const version = updates().core.version;
    const activeWsl = settings()?.wsl ?? null;
    const selectedWsl = this.person.wsl ?? null;
    const hasWsl = window()?.platform === "windows" && (this.wslDistros.length > 0 || Boolean(selectedWsl) || Boolean(activeWsl));
    const connected = Boolean(version);
    const pendingRestart = hasWsl && selectedWsl !== activeWsl;
    const restartBtn = this.button(t, "st-wsl-restart", "Restart", () => run("app.restart"), "secondary", "refresh-cw");
    const allMachines = this.machineList ?? [];
    const remote = allMachines.filter(m => !m.temporary && (herdEnabled() || !m.network));
    const count = this.agentCount(null);
    // This computer by its own name, as every other machine is.
    const localRow = this.line(t, "st-local-machine", {
      icon: "mods/workspace-chrome/monitor.svg", title: (herdEnabled() && this.herd?.own_name) || here(),
      about: [
        activeWsl ? `WSL (${activeWsl})` : here() === "This computer" ? null : "This computer", count, version ? `hc ${version}` : "hc version unknown",
        pendingRestart ? `Restart to switch to ${selectedWsl ?? "Windows"}` : null,
      ].filter(Boolean).join(", "),
      mark: h_flex().gap(6).items_center()
        .when(hasWsl, el => el.child(this.wslButton(t)))
        .when(pendingRestart, el => el.child(restartBtn))
        .when(connected || !hasWsl, el => el.child(this.healthMark(t, this.machineHealth(t, "connected"))))
        // It has no page of its own: the words still line up with the others'.
        .child(div().w(16).flex_none()),
    });
    const wslRow = (hasWsl && this.wslListError) || this.settingsErrors?.wsl ? [this.row(t, "WSL", this.wslListError, div(), "wsl")] : [];
    const footer = v_flex().w_full().px(20).gap(4)
      .when(this.machineList === null && !this.machineError, (el) => el.child(h_flex().h(32).gap(11).items_center().child(svg("mods/workspace-chrome/spinner.svg").size(16).text_color(t.working).spin(1600)).child(div().text_size(12.5).text_color(t.muted).child("Reading machines…"))))
      .when(Boolean(this.machineError), (el) => el.child(div().text_size(12.5).text_color(t.danger).child(this.machineError)))
      .when(Boolean(this.machineNotice), (el) => el.child(div().text_size(12.5).text_color(t.muted).child(this.machineNotice)));
    if (!herdEnabled()) {
      return v_flex().w_full().gap(4)
        .child(localRow).children(wslRow)
        .children(remote.map(m => this.machineRow(t, m)))
        .when(this.machineList === null || Boolean(this.machineError || this.machineNotice), el => el.child(footer))
        .child(this.line(t, "st-m-add", { icon: "mods/workspace-chrome/plug.svg", title: "Connect a machine", onClick: () => this.openMachineAdd("ssh") }))
        .child(this.otherSettings(t));
    }
    const members = this.herd?.members ?? [];
    const hidden = new Set(allMachines.filter(m => m.temporary).map(m => m.key));
    const ssh = remote.filter(m => !m.network);
    const rows = [
      localRow,
      ...wslRow,
      ...remote.filter(m => m.network && !members.some(member => member.key === m.key)).map(m => this.row(t, m.name, "Your herd", div())),
      ...members.filter(m => !m.is_self && m.inbound !== "nobody" && !m.blocked && !hidden.has(m.key)
        && !ssh.some(s => s.shadows_network === m.name)).map(m => this.memberRow(t, m, remote)),
      ...ssh.map(m => this.machineRow(t, m)),
    ];
    const showFooter = (this.machineList === null && !this.machineError) || Boolean(this.machineError) || Boolean(this.machineNotice);
    const devices = members.filter(m => !m.is_self && m.inbound === "nobody");
    return v_flex().gap(20).child(this.herdStatus(t))
      .child(this.group(t, "Machines", showFooter ? [...rows, footer] : rows, null, "Shown in your sidebar"))
      .when(devices.length > 0, el => el.child(this.group(t, "Other devices",
        devices.map(m => this.memberRow(t, m, allMachines, true)), null, "Not shown in sidebar")))
      .when(this.herd?.joined, el => el.child(this.herdDanger(t, "Leave this herd",
        "This computer will lose access to your herd and need a new invite to rejoin.", ["network", "leave"])))
      .child(this.otherSettings(t));
  },
};
