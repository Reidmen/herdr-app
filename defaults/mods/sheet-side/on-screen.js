// What the layout has on screen, and where a block of it is: a personal copy may
// have any of its blocks elsewhere, hidden, or not at all.
import { layout } from "herdr";

// The nodes drawn in `node`: nothing hidden, a stack's open child alone, and what floats.
function drawn(node) {
  const shown = (node.children ?? []).filter((child) => !child.hidden);
  const inside = node.type === "stack" ? [shown.find((child) => child.id === node.active) ?? shown[0]].filter(Boolean) : shown;
  return [...inside, ...(node.floating ?? []).filter((child) => !child.hidden)];
}

// The way to the first drawn node that `wanted` is, from the root down to it; null without one.
export function wayTo(wanted, node = layout()) {
  if (!node || node.hidden) return null;
  if (wanted(node)) return [node];
  for (const child of drawn(node)) {
    const rest = wayTo(wanted, child);
    if (rest) return [node, ...rest];
  }
  return null;
}

const holds = (node, mod) => Boolean(node.content?.mod?.startsWith(mod));
// The parts of this mod, by the name a layout gives them.
const isPart = (part) => (node) => holds(node, "sheet-side") && (node.content.props?.part ?? "spaces") === part;
export const partShown = (part, root = layout()) => Boolean(wayTo(isPart(part), root));

// Whether the layout says itself that a machine is away. One that isn't read yet may.
export const noticeShown = (root = layout()) => !root || Boolean(wayTo((node) => holds(node, "machine-notice"), root));

// Where a part's block begins, from the window's edge, in the layout's own px. What
// has a size of its own before it tells that, or else what has one after it and how
// large the block (`own`) and the window (`total`) are. axis: "x" or "y". null: not known.
export function partStart(part, axis, total, own, root = layout()) {
  const way = wayTo(isPart(part), root);
  if (!way || way.some((node, i) => i > 0 && way[i - 1].floating?.includes(node))) return null;
  const along = axis === "x" ? "row" : "column";
  let start = 0, end = total > 0 ? total : null;
  way.slice(0, -1).forEach((node, i) => {
    const [y, x] = Array.isArray(node.padding) ? node.padding : [node.padding ?? 0, node.padding ?? 0];
    const edge = axis === "x" ? x : y;
    start = start === null ? null : start + edge;
    end = end === null ? null : end - edge;
    if (node.type !== along) return;
    const beside = drawn({ ...node, floating: [] }), at = beside.indexOf(way[i + 1]);
    const between = (node.gap ?? 0) + (node.divider?.width ?? 0);
    const take = (nodes) => nodes.reduce((sum, { size }) => (sum === null || typeof size?.px !== "number" ? null : sum + size.px + between), 0);
    const [before, after] = [take(beside.slice(0, at)), take(beside.slice(at + 1))];
    start = start === null || before === null ? null : start + before;
    end = end === null || after === null ? null : end - after;
  });
  return start ?? (end === null || !(own > 0) ? null : Math.max(0, end - own));
}
