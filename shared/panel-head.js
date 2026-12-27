// The head of the panel beside the terminals: which view it shows and of what,
// on the breadcrumb's line. Flat's bar draws it there, over the panel; else the
// panel draws it itself. Both carry copies of shared/panel-head.js.
import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { layout, layoutOptions, run, setShared, settings, shared } from "herdr";
import { segmented } from "./controls.js";

const VIEWS = [["changes", "Changes", "mods/changes/changes.svg"], ["files", "Files", "folder"]];
const NOTES = { changes: "working tree" };

// Whether the bar above has the head already.
export const inBar = () => layoutOptions()?.style === "flat";

// Whether a panel's mod is on screen, for one whose timers run on while it is
// closed or behind the other: it reads nothing then. One the layout doesn't hold
// (a tab of its own) is.
export function inSight(mod, root = layout?.()) {
  const held = [];
  const walk = (node, shown) => {
    if (!node) return;
    const here = shown && !node.hidden;
    if (node.content?.mod === mod) held.push(here);
    for (const child of node.children ?? []) walk(child, here && (node.type !== "stack" || !node.active || node.active === child.id));
  };
  walk(root, true);
  return !held.length || held.includes(true);
}

// How wide the panel is drawn, which its layout node says only once it was
// dragged: the panel tells it, so the head over it is as wide, also while dragging.
const WIDTH = "panel.width";
export const panelWidth = () => shared(WIDTH) ?? 306;
export function tellWidth({ width }) {
  const px = Math.round(width / (settings()?.zoom ?? 1));
  if (px > 0 && px !== shared(WIDTH)) setShared(WIDTH, px);
}

// view: the one showing. One view that can be shown is only named. end: the
// window's own buttons, where they lie on this corner; they take the note's room.
export function panelHead(t, view, note = NOTES[view], end = null) {
  const offered = shared("workspace.panels") ?? ["files", "changes"];
  const views = VIEWS.filter(([id]) => id === view || offered.includes(id));
  const [, name, icon] = VIEWS.find(([id]) => id === view) ?? VIEWS[0];
  return h_flex().id("panel-head").w_full().flex_none().h(46).px(14).gap(8).items_center()
    .when(views.length > 1, (el) => el.child(segmented(t, "panel-view", views, view, (child) => run("layout.select", { stack: "panel-body", child }))))
    .when(views.length === 1, (el) => el
      .child(svg(icon.includes("/") ? icon : `mods/workspace-chrome/${icon}.svg`).size(16).flex_none().text_color(t.foreground))
      .child(div().flex_none().text_size(14).font_medium().text_color(t.foreground).child(name)))
    .when(Boolean(note) && !end, (el) => el.child(div().flex_1().min_w(0).truncate().text_size(13).text_color(t.dim).when(views.length > 1, (n) => n.text_right()).child(note)))
    .when(Boolean(end), (el) => el.child(div().flex_1()).child(end));
}
