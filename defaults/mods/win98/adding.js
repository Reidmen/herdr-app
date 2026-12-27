// Adding a machine. hc can't be stopped once it is at it, and only its answer
// says which machine it added: a name alone could be one the person added since.
// A page's tasks end with the page, so the bar a layout always draws runs hc and
// hears the answer (keeper.js), and the page that asked (machine-add) reads it here.
// Where a layout has no such bar the page runs it itself. Both carry
// copies of shared/adding.js.
//   shared "machines.adding": target -> { at, taken?, off?, answer?, added?, leaving? }
//     at: when it was asked for, which tells one ask from the next. off: called off.
//     added: the machine that wasn't there before, by hc's answer.
import { hc, setShared, shared } from "herdr";

const KEY = "machines.adding";
// The app stops hc at 30 s: whoever ran it is gone when there is no answer by then.
const LATE = 40000;
// How often the page looks, and how long it leaves the asking to the bar.
const STEP = 100, TAKE = 1500;
const unanswered = (message) => ({ code: 1, stdout: "", stderr: JSON.stringify({ error: { kind: "unreachable", message } }) });

export const adding = () => Object.entries(shared(KEY) ?? {});
const entry = (target) => shared(KEY)?.[target] ?? null;
export function put(target, change) {
  const { [target]: now, ...others } = shared(KEY) ?? {};
  if (change || now) setShared(KEY, change ? { ...others, [target]: { ...now, ...change } } : others);
}

const machinesOf = (r) => { try { return r?.code === 0 ? JSON.parse(r.stdout).machines ?? [] : null; } catch { return null; } };

// Runs hc for `target` and leaves its answer there.
export async function addFor(target) {
  const { at, taken } = entry(target) ?? { taken: true };
  if (taken) return;
  put(target, { taken: true });
  const known = machinesOf(await hc(["machine", "ls", "--json"]).catch(() => null));
  // An answer that never came is a machine that didn't answer.
  const answer = await hc(["machine", "add", target, "--json"])
    .catch((e) => (/took longer than/.test(String(e)) ? unanswered(String(e)) : { code: 1, stdout: "", stderr: String(e) }));
  if (entry(target)?.at !== at) return;
  let name = null;
  try { name = answer.code === 0 ? JSON.parse(answer.stdout).name : null; } catch {}
  // One that was there before, or may have been, was not added now.
  put(target, { answer, added: known && !known.some((m) => m.name === name) ? name : null });
  if (entry(target).off) await takeOut(target);
}

// It was called off, and hc has answered: what it added goes again.
export async function takeOut(target) {
  const { at, added } = entry(target);
  put(target, { leaving: true });
  if (added) await hc(["machine", "rm", added]).catch(() => null);
  if (entry(target)?.at === at) put(target, null);
}

// The person calls `target` off, or wants it after all.
export function callOff(target, off) {
  if (entry(target)) put(target, { off });
}

// The page's side: hc's answer for `target`, or null when it was called off.
// attempt.at becomes the ask it waits for: one still going, on a page closed
// since too, or else a new one. attempt.again: it was called off and wanted again.
export async function answerTo(target, attempt, cx) {
  const going = () => { const now = entry(target); return now && !now.answer && Date.now() - now.at < LATE ? now : null; };
  // One that is being taken out again is asked for anew after that.
  while (entry(target)?.leaving && Date.now() - entry(target).at < LATE) await cx.sleep(STEP);
  if (attempt.off) return null;
  attempt.again = false;
  const at = attempt.at = going()?.at ?? Math.max(Date.now(), (entry(target)?.at ?? 0) + 1);
  if (going()) callOff(target, false);
  else { put(target, null); put(target, { at }); }
  for (let waited = 0; ; waited += STEP) {
    const now = entry(target);
    if (now?.at === at && now.answer && !now.leaving) {
      if (now.off) { await takeOut(target); continue; }
      put(target, null);
      return now.answer;
    }
    const late = Date.now() - at >= LATE;
    if (now?.at !== at || late || (now.off && !now.taken)) {
      if (now?.at === at) put(target, null);
      if (attempt.off) return null;
      return attempt.again ? answerTo(target, attempt, cx) : unanswered(late ? "no answer" : "nobody heard hc's answer");
    }
    if (!now.taken && waited >= TAKE) cx.spawn(() => addFor(target));
    await cx.sleep(STEP);
  }
}
