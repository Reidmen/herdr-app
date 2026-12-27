// Go to a tab, space or agent. The rows are the sidebar's: the program's mark,
// its name, its state as a glyph and a word, then the machine and project.
// They stand in the sidebar's order: those that call you first. Type to filter, pick a
// chip (click, or Tab to it and Enter), ↑/↓ and Enter to go, Esc to leave.
// Last rows: new work (a tab here, a space on this computer or on each
// connected machine).

import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex, InputState } from "gpui-base";
import { agents, spaces, panes, terminals, machines, run, hc, theme, settings, props, closeOverlay, layout, shared, window } from "herdr";
import { age, elapsed, linkOf, stateMark } from "./reason.js";
import { FILTERS, listRows } from "./list.js";
import { pill } from "./button.js";
import { finder, nothing, segmented } from "./controls.js";
import { machineLabel } from "./machine.js";

const icons = "mods/workspace-chrome/";
// A row is the sidebar's: 57.5 high, a helper's 34. The app's own actions stand under a line.
const HEIGHTS = { term: 57.5, helper: 34, empty: 196, new: 43, space: 32 };
// The most of the list that shows at once, the share of the window the whole
// may take (mod.json's height), and what stands around the list.
const LIST = 460, MOST = 0.85, AROUND = 112;
const heightOf = (r) => HEIGHTS[r.kind];
// Whether the sidebar's list is on screen: only then is its order kept up.
const hasSidebar = (node = layout()) => Boolean(node) && !node.hidden
  && ((node.content?.mod?.startsWith("sheet-side") && node.content.props?.part === "agents") || (node.children ?? []).some((child) => hasSidebar(child)));

// A row's own name: the list sorts itself again as agents change, so a place
// can hold another row a moment later.
const keyOf = (r) => [r.kind, r.ctx?.id, r.address, r.machine].map((part) => part ?? "").join("/");
const pickableOf = (rows) => rows.filter((r) => r.kind !== "empty");

export default class Picker extends View {
  init(_props, cx) {
    this.filter = "";
    this.chip = "all";
    this.input = InputState.new({ placeholder: "Go to a tab, space or agent…" });
    this.input.on("change", (_e, cx) => {
      this.filter = this.input.value();
      this.to(null);
      cx.notify();
    });
    this.input.on("submit", (_e, cx) => this.go(this.chosen(), cx));
    this.input.focus();
    cx.timer.after(600, () => this.input.focus());
    this.to(null);
    this.scroll = 0;
    this.machines = [];
    this.handle = cx.focus_handle();
    // A working row counts its turn to the second.
    cx.timer.every(1000, (cx) => { if (this.counting && window()?.visible) cx.notify(); });
    cx.spawn(async (cx) => {
      try {
        const r = await hc(["machine", "ls", "--json"]);
        if (r.code === 0) this.machines = (JSON.parse(r.stdout).machines ?? []).filter((m) => m.state === "connected" && !m.temporary).map((m) => m.name);
      } catch {}
      cx.notify();
    });
  }

  // Selects a row; null: the first of what is drawn next.
  to(row) {
    this.at = 0;
    this.key = row ? keyOf(row) : null;
  }

  // The row Enter goes to: the one that was highlighted, or nothing once it is gone.
  chosen() {
    const rows = pickableOf(this.rows());
    return this.key === null ? rows[0] : rows.find((r) => keyOf(r) === this.key);
  }

  close() {
    closeOverlay(props().overlay);
  }

  rows() {
    const found = listRows({
      spaces: spaces(), panes: panes(), agents: agents(), terminals: terminals(), slots: machines(),
      links: shared("machines.link"), filter: this.chip, query: this.filter, now: Date.now(), sidebar: hasSidebar() ? shared("agents.order") ?? [] : [],
    });
    // Nothing to show is said, with the way out, unless there is nothing at all.
    const narrowed = Boolean(this.filter.trim()) || this.chip !== "all";
    const out = !found.length && narrowed ? [{ kind: "empty" }] : found;
    if (narrowed) return out;
    out.push({ kind: "new" });
    out.push({ kind: "space", machine: null });
    // One that went away while this is open has no room for a space.
    for (const m of this.machines) if (!linkOf(m, machines(), shared("machines.link"))) out.push({ kind: "space", machine: m });
    return out;
  }

  go(r) {
    if (!r) return;
    this.close();
    if (r.kind === "new") run("tab.new");
    else if (r.kind === "space") run("space.new", { machine: r.machine ?? "" });
    else if (!r.address) run("tab.select", { id: r.ctx.id });
    else if (r.program?.agent || r.kind === "helper") run("agent.focus", { terminal: r.address });
    else {
      run("tab.select", { id: r.ctx.id });
      run("pane.focus", { terminal: r.address });
    }
  }

  show(chip, cx) {
    this.chip = chip;
    this.to(null);
    this.scroll = 0;
    this.input.focus();
    cx.notify();
  }

  clear(cx) {
    this.filter = "";
    this.input.set_value("");
    this.show("all", cx);
  }

  chips(t) {
    return segmented(t, "pk-chip", FILTERS, this.chip, (id, cx) => this.show(id, cx), { wide: true });
  }

  mark(t, program, size) {
    if (!program?.icon) return svg("icons/shell.svg").size(size).flex_none().text_color(t.foreground);
    return program.tint
      ? svg(program.icon).size(size).flex_none().text_color(t.foreground)
      : image(program.icon).size(size).flex_none();
  }

  // The state at a row's end: a working one shows its time, a seen one and a shell their age.
  state(t, r, now) {
    const since = r.since ? now - r.since : null;
    if (r.state === "seen" || (!r.state && r.kind === "term")) return since === null ? null : div().flex_none().text_size(13).text_color(t.dim).child(age(since));
    if (!r.state) return null;
    if (r.state !== "working" || r.kind === "helper" || since === null) return stateMark(t, r.state);
    this.counting = true;
    return stateMark(t, r.state, { word: elapsed(since) });
  }

  render() {
    const t = theme();
    const now = Date.now();
    this.counting = false;
    const rows = this.rows();
    const pickable = pickableOf(rows);
    // The highlight stays on its row wherever that moved; once it is gone, its place has it.
    const kept = this.key === null ? -1 : pickable.findIndex((r) => keyOf(r) === this.key);
    this.at = kept >= 0 ? kept : Math.max(0, Math.min(this.at, pickable.length - 1));
    const sel = pickable[this.at];
    this.key = sel ? keyOf(sel) : null;
    const select = (i) => { this.at = i; this.key = pickable[i] ? keyOf(pickable[i]) : null; };
    // One continuous strip: each row at a fixed y. Scrolling moves the strip
    // only as far as it takes to keep the selected row in view, so the arrows
    // can't run the selection off the list.
    const tops = [];
    let y = 0;
    rows.forEach((r) => { tops.push(y); y += heightOf(r); });
    const total = y;
    // As tall as whole rows: none is cut in half at the end.
    const window = globalThis.window?.viewport_size?.().height / settings().zoom;
    const room = Math.min(LIST, Math.max(HEIGHTS.term, (window || Infinity) * MOST - AROUND));
    const shown = total <= room ? total : tops.findLast((top) => top > 0 && top <= room) ?? room;
    const height = Math.min(shown, this.listHeight ?? shown);
    const fixed = total > height;
    const maxScroll = Math.max(0, total - height);
    this.scroll = Math.max(0, Math.min(this.scroll, maxScroll));
    const si = rows.indexOf(sel);
    if (si >= 0) {
      if (tops[si] < this.scroll) this.scroll = tops[si];
      if (tops[si] + heightOf(sel) > this.scroll + height) this.scroll = tops[si] + heightOf(sel) - height;
    }
    const place = (el, i) =>
      fixed
        ? el.absolute().left(0).right(0).top(tops[i] - this.scroll).bottom(height - (tops[i] + heightOf(rows[i]) - this.scroll))
        : el;
    const visible = (i) => !fixed || (tops[i] + heightOf(rows[i]) > this.scroll && tops[i] < this.scroll + height);
    const pick = (el, r) => el.cursor_pointer().when(r === sel, (e) => e.bg(t.raised)).on_click(() => this.go(r));

    const row = (r, i) => {
      if (r.kind === "empty") {
        const query = this.filter.trim();
        const [, label, icon] = FILTERS.find(([id]) => id === this.chip);
        const [title, text] = query ? ["No results", `Nothing matches "${query}".`] : {
          needs: ["Nobody needs you", "Agents that wait for you show here."],
          working: ["Nothing is working", "Agents at work show here."],
          shells: ["No shells", "Terminals without an agent show here."],
        }[this.chip] ?? [label, ""];
        return nothing(t, "pk-empty", { icon: query ? "search" : icon, title, text,
          action: pill(t, "pk-clear", "x", query ? "Clear search" : "Show all", (_e, cx) => this.clear(cx)) });
      }
      if (r.kind === "new" || r.kind === "space") {
        const label = r.kind === "new" ? "New tab" : r.machine ? `New space on ${r.machine}` : "New space";
        const line = pick(h_flex()
          .id(r.kind === "new" ? "pk-new" : `pk-space-${r.machine ?? "here"}`)
          .h(32).px(12).gap(10).items_center().rounded(9).text_size(13.5).text_color(t.foreground)
          .child(h_flex().w(20).flex_none().justify_center().child(svg(`${icons}${r.kind === "new" ? "app-window" : "folder"}.svg`).size(16).flex_none().text_color(t.muted)))
          .child(label), r);
        // The app's own actions, apart from what is open.
        return r.kind === "space" ? line : v_flex().id("pk-actions").h(HEIGHTS.new)
          .child(div().h(1).mx(12).my(5).flex_none().bg(i > 0 ? t.border : "#00000000")).child(line);
      }
      // A tab's only row is called by the tab's id; a split tab's rows add the terminal.
      const id = r.kind === "helper" || r.many ? `pk-${r.ctx.id}-${r.address}` : `pk-${r.ctx.id}`;
      if (r.kind === "helper") {
        return pick(h_flex().id(id).h(HEIGHTS.helper).pl(40).pr(12).gap(10).items_center().rounded(10)
          .child(h_flex().w(20).flex_none().justify_center().child(this.mark(t, r.program, 16)))
          .child(div().flex_1().min_w(0).truncate().text_size(13.5).text_color(t.muted).child(r.name))
          .when(Boolean(r.state), (el) => el.child(this.state(t, r, now))), r);
      }
      const state = this.state(t, r, now);
      // One that was looked at, and a shell, stand back in grey.
      const quiet = r.state === "seen" || !r.state;
      return pick(v_flex().id(id).h(HEIGHTS.term).px(12).py(9).gap(2).rounded(10)
        .child(h_flex().h(20).flex_none().gap(10).items_center()
          .child(h_flex().w(20).flex_none().justify_center().when(quiet, (el) => el.opacity(0.55)).child(this.mark(t, r.program, 20)))
          .child(div().flex_1().min_w(0).truncate().text_size(14).when(!quiet, (el) => el.font_medium()).text_color(quiet ? t.dim : t.foreground).child(r.name))
          .when(Boolean(state), (el) => el.child(state)))
        .child(h_flex().h(17.5).flex_none().pl(30).gap(5).items_center().text_size(13).text_color(t.dim)
          .child(svg(`${icons}monitor.svg`).size(16).flex_none().text_color(t.dim))
          .child(machineLabel(r.machine).flex_none().max_w(260).mr(9))
          .child(div().min_w(0).truncate().child(r.w.name))), r);
    };

    return v_flex()
      .id("picker")
      .track_focus(this.handle)
      .w_full()
      .min_h(0)
      .p(12)
      .text_size(13)
      .on_key_down((e, cx) => {
        const k = e.key;
        const step = pickable.length || 1;
        if (k === "escape") return this.close();
        if (k === "down") select((this.at + 1) % step);
        else if (k === "up") select((this.at + step - 1) % step);
        else return;
        cx.stop_propagation();
        cx.notify();
      })
      .child(finder(t, this.input))
      .child(div().flex_none().pt(10).pb(6).child(this.chips(t)))
      .child(
        v_flex()
          .id("pk-list")
          .on_size_change((size, cx) => {
            this.listHeight = size.height / settings().zoom;
            cx.notify();
          })
          .h(shown)
          .min_h(0)
          .when(fixed, (el) =>
            el.overflow_hidden().on_scroll_wheel((e, cx) => {
              this.scroll = Math.max(0, Math.min(this.scroll - e.delta.y, maxScroll));
              // The selection follows the wheel, so the next frame doesn't scroll back to it.
              while (this.at < pickable.length - 1 && tops[rows.indexOf(pickable[this.at])] < this.scroll) this.at++;
              while (this.at > 0 && tops[rows.indexOf(pickable[this.at])] + heightOf(pickable[this.at]) > this.scroll + height) this.at--;
              select(this.at);
              cx.notify();
            }))
          .children(rows.map((r, i) => (visible(i) ? place(row(r, i), i) : null)).filter(Boolean)),
      );
  }
}
