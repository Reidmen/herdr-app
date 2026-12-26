// What a terminal is called, one rule for every surface. The sidebar, the pane
// header, the breadcrumb, the peek and the jump list carry identical copies of this file (a mod
// can't import another's).

// Drops the status mark programs put before a title. Stops at a bracket or
// quote, so a title that starts with one keeps it, and at an emoji.
export const clean = s => (s ?? "").replace(/^(?:\[ [!.] \] |[✋⏳]\uFE0F?(?=\s)|(?!(?:\p{Emoji}\uFE0F|[#*]\u20E3))[^\p{L}\p{N}\p{Ps}\p{Pi}\p{Emoji_Presentation}])+/u, "").trim();

// What the title says the program is doing, when that is more than its own
// name, a folder or a shell prompt. t: an entry of panes(), agents() or terminals().
export function telling(t) {
  const live = clean(t?.title);
  const path = /^[~/]|^[A-Za-z]:\\/.test((t?.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  return live && !path && !live.includes("@") && live !== (t.terminal ?? t.address)
    && live !== t.program?.name && live.toLowerCase() !== t.program?.key ? live : "";
}

// An agent's name: the one a person gave its pane, else what it says it is
// doing, else its tab's name (a number is none), else its program.
export const agentName = (t, given, tab) =>
  given || telling(t) || (tab && !/^\d+$/.test(tab) ? tab : "") || t?.program?.name || "";
