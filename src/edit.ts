import {
  Anchor, EPS, Json, Lane, MAX_SLOTS, Model, Rel, RelType, Row, Seg, anchorTime, base, checkSlot, cycle, dropEdges, duration, edges, groups, hasClock,
  isBus, isClock, laneEnd, laneOf, nodeTime, readLane, round, segAt, segEnd, segOf, usedByEdge, walk,
} from "./model";
import { evaluatePlain } from "./expr";
import { checkDelay, drivers, gap, leader } from "./solve";

/** Every change the editor can make. Call solve() afterwards; an edit which cannot be done throws. */

/* ---------- timing table ---------- */

const NAMES = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"];

function ensureNode(m: Model, a: Anchor): string {
  const have = m.nodes.find((n) => n.lane === a.lane && n.seg === a.seg && n.half === a.half);
  if (have) return have.name;
  const name = NAMES.find((c) => !m.nodes.some((n) => n.name === c));
  if (!name) throw new Error("No free node names left: WaveDrom allows one character, so 62 in all");
  m.nodes.push({ name, ...a, idx: 0 });
  return name;
}

const rows = (m: Model): Row[] => [...m.vars, ...m.rels];
function newName(m: Model, stem: string): string {
  let n = 1;
  while (rows(m).some((r) => r.name === stem + n)) n++;
  return stem + n;
}

export function addRel(m: Model, type: RelType, a: Anchor, b: Anchor): Rel {
  const clock = (x: Anchor) => isClock(segOf(m, x.lane, x.seg)!.state);
  // Setup runs data -> clock and hold runs clock -> data, whichever was clicked first.
  if (clock(a) !== clock(b) && ((type === "setup" && clock(a)) || (type === "hold" && clock(b)))) [a, b] = [b, a];
  if (a.lane === b.lane && a.seg === b.seg && a.half === b.half) throw new Error("Pick two different edges");
  const nodes = m.nodes.length, from = ensureNode(m, a), to = ensureNode(m, b);
  let min = 0;
  if (type === "delay") {
    try { checkDelay(m, from, to); } catch (e) { m.nodes.length = nodes; throw e; }
    min = Math.max(0, round(anchorTime(m, b) - anchorTime(m, a)));
  }
  const rel: Rel = { id: m.nextId++, type, name: newName(m, { delay: "tD", setup: "tSU", hold: "tH" }[type]), from, to, minText: String(min), maxText: String(min), min, max: min };
  m.rels.push(rel);
  return rel;
}
export function addVar(m: Model): Row {
  const row: Row = { id: m.nextId++, name: newName(m, "t"), minText: "0", maxText: "0", min: 0, max: 0 };
  m.vars.push(row);
  return row;
}

const word = (name: string) => new RegExp(`(?<![\\p{L}\\p{M}\\p{N}_])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{M}\\p{N}_])`, "gu");
/** Rows whose formulas use a name. */
export const usersOf = (m: Model, name: string) => (name ? rows(m).filter((r) => word(name).test(r.minText) || word(name).test(r.maxText)) : []);

/** Rename a row, in the formulas which use it as well. */
export function renameRow(m: Model, id: number, name: string): void {
  const row = rows(m).find((r) => r.id === id)!;
  if (row.name === name) return;
  if (row.name && rows(m).filter((r) => r.name === row.name).length === 1) for (const r of usersOf(m, row.name)) {
    r.minText = r.minText.replace(word(row.name), name);
    r.maxText = r.maxText.replace(word(row.name), name);
  }
  row.name = name;
}
export function setCell(m: Model, id: number, column: "min" | "max", value: string): void {
  const row = rows(m).find((r) => r.id === id)!, plain = /^-?\d+(\.\d+)?$/;
  value = value.trim();
  if (column === "max") { row.maxText = value || row.minText; return; }
  // One number for both, or a min raised above a plain max, moves the max along.
  if (row.maxText === row.minText || (plain.test(value) && plain.test(row.maxText) && Number(row.maxText) < Number(value))) row.maxText = value;
  row.minText = value;
}
export function removeRow(m: Model, id: number): void {
  const row = rows(m).find((r) => r.id === id);
  if (!row) return;
  const users = usersOf(m, row.name).filter((r) => r.id !== id);
  if (users.length && rows(m).filter((r) => r.name === row.name).length === 1) throw new Error(`${row.name} is used by ${users.map((r) => r.name).join(", ")}`);
  m.vars = m.vars.filter((r) => r.id !== id);
  const r = m.rels.find((x) => x.id === id);
  if (!r) return;
  m.rels = m.rels.filter((x) => x !== r);
  if (!m.rels.some((x) => x.from === r.from && x.to === r.to)) dropEdges(m.doc, (f, t) => f === r.from && t === r.to);
  for (const name of [r.from, r.to]) {
    // Capital letters are the ones this editor gives out; WaveDrom shows small ones, so those stay.
    if (/[A-Z]/.test(name) && !usedByEdge(m, name) && !m.rels.some((x) => x.from === name || x.to === name)) m.nodes = m.nodes.filter((n) => n.name !== name);
  }
}

/** Remember where a lane's nodes are; the returned function puts them back on the edges which are still there. */
function holdNodes(m: Model, l: Lane): () => void {
  const was = m.nodes.filter((n) => n.lane === l.id && n.seg !== null).map((n) => ({ n, t: nodeTime(m, n) }));
  return () => {
    if (!was.length) return;
    const now = edges(m, l);
    for (const { n, t } of was) {
      const s = segOf(m, l.id, n.seg);
      if (s && Math.abs(nodeTime(m, n) - t) < EPS && (n.half === 0 || (isClock(s.state) && t < segEnd(m, l, s) - EPS))) continue;
      const hit = now.find((e) => Math.abs(e.t - t) < EPS);
      // A delay can only end on an edge which is free to move.
      if (hit && (hit.a.half === 0 || !m.rels.some((r) => r.type === "delay" && r.to === n.name))) { n.seg = hit.a.seg; n.half = hit.a.half; }
      else n.seg = -1;
    }
  };
}

/** Drop nodes whose edge is gone, with everything that referred to them. */
function prune(m: Model, gone = new Set<string>()): void {
  m.nodes = m.nodes.filter((n) => {
    const l = laneOf(m, n.lane), s = segOf(m, n.lane, n.seg);
    const ok = !gone.has(n.name) && l && (n.seg === null || (s && (n.half === 0 || (isClock(s.state) && nodeTime(m, n) < segEnd(m, l, s) - EPS))));
    if (!ok) gone.add(n.name);
    return ok;
  });
  if (!gone.size) return;
  for (const r of m.rels.filter((x) => gone.has(x.from) || gone.has(x.to))) {
    const users = usersOf(m, r.name).filter((x) => x.id !== r.id && !(gone.has((x as Rel).from) || gone.has((x as Rel).to)));
    if (users.length) throw new Error(`This would remove ${r.name}, which ${users.map((x) => x.name).join(", ")} uses in a formula`);
  }
  m.rels = m.rels.filter((r) => !gone.has(r.from) && !gone.has(r.to));
  dropEdges(m.doc, (f, t) => gone.has(f) || gone.has(t));
}

/* ---------- edges and values ---------- */

/** A time field `by` later. A number stays a number; a formula keeps its names and gets a constant at its end. */
export function shiftText(source: string, by: number, unit: string): string {
  try { return String(round(evaluatePlain(source, unit) + by)); } catch { /* uses names */ }
  // The constant of an earlier shift, but not the end of "2 * -3" or "1e-3".
  const m = /^(.*[\p{L}\p{M}\p{N}_).])\s*([+-])\s*(\d+(?:\.\d+)?)$/su.exec(source.trim()), own = m && !/(^|[^\p{L}\p{M}\p{N}_])[\d.]+e$/iu.test(m[1]);
  const add = round((own ? Number(m[2] + m[3]) : 0) + by), head = own ? m[1] : source.trim();
  return add ? `${head} ${add < 0 ? "-" : "+"} ${Math.abs(add)}` : head;
}

/**
 * Move an edge between its neighbours; with `ripple` everything after it in the lane moves along.
 * An edge placed by a delay takes that delay along: min and max change by the same amount.
 */
export function moveEdge(m: Model, a: Anchor, t: number, ripple = false): void {
  const l = laneOf(m, a.lane), i = l.segs.findIndex((s) => s.id === a.seg);
  if (a.half) throw new Error("This edge belongs to a running clock; change the clock's period instead");
  if (i <= 0) throw new Error("The start of a lane cannot be moved");
  const min = gap(m), next = l.segs[i + 1], old = l.segs[i].t;
  // A delayed neighbour may be carried along by this very edge, so it does not hold it back.
  const limit = ripple || (next && drivers(m, next.id).length) ? Infinity : (next?.t ?? laneEnd(m, l)) - min;
  const lead = leader(m, a.seg);
  // Dragging does not put an effect before its cause; a negative delay has to be typed.
  const first = Math.max(lead?.next?.t ?? -Infinity, lead && lead.rel.min >= 0 ? lead.at : -Infinity);
  const to = round(Math.max(Math.min(Math.max(t, l.segs[i - 1].t + min), limit), first));
  if (lead) {
    const by = round(to - lead.at - lead.rel.min), r = lead.rel;
    if (by) { r.minText = shiftText(r.minText, by, m.unit); r.maxText = shiftText(r.maxText, by, m.unit); }
  }
  l.segs.forEach((s, k) => { if (k === i || (ripple && k > i)) s.t = round(s.t + to - old); });
  if (!ripple && !next) l.len = Math.max(l.len, 1);
}

export function removeEdge(m: Model, a: Anchor): void {
  const l = laneOf(m, a.lane), i = l.segs.findIndex((s) => s.id === a.seg);
  if (a.half) throw new Error("This edge belongs to a running clock; draw over it instead");
  if (i <= 0) throw new Error("The start of a lane cannot be deleted");
  l.segs.splice(i, 1);
  prune(m);
}

/** Set [t1, t2) of a lane to a state. The state that covered t2 carries on after it. Returns the drawn segment. */
export function paint(m: Model, laneId: number, t1: number, t2: number, state: string, label: unknown = ""): Seg | null {
  const l = laneOf(m, laneId), end = laneEnd(m, l);
  t1 = round(Math.max(t1, l.segs[0].t)); t2 = round(Math.min(t2, end));
  if (t2 - t1 < gap(m) - EPS) return null;
  const restore = holdNodes(m, l);
  const tail = segAt(l, t2);
  const make = (t: number, s: string, text: unknown): Seg => ({ id: m.nextId++, t, state: s, label: text, late: t });
  // A clock which resumes must resume in phase: on the next edge its own cycle starts at.
  let resume = t2;
  if (isClock(tail.state)) { const P = cycle(m, l); resume = round(tail.t + Math.ceil((t2 - tail.t) / P - EPS) * P); }
  if (resume < end - EPS && resume < segEnd(m, l, tail) - EPS && tail.t < resume - EPS) l.segs.splice(l.segs.indexOf(tail) + 1, 0, make(resume, tail.state, tail.label));
  let head = l.segs.find((s) => Math.abs(s.t - t1) < EPS);
  if (head) { head.label = isBus(state) ? (label !== "" || !isBus(head.state) ? label : head.label) : ""; head.state = state; }
  else { head = make(t1, state, label); l.segs.splice(l.segs.indexOf(segAt(l, t1)) + 1, 0, head); }
  l.segs = l.segs.filter((s) => s === head || s.t < t1 - EPS || s.t >= t2 - EPS);
  // Neighbours in the same plain state are one stretch; two bus values stay separate.
  l.segs = l.segs.filter((s, i, all) => i === 0 || isBus(s.state) || s.state !== all[i - 1].state || (s !== head && all[i - 1] !== head));
  l.gaps = l.gaps.filter((g) => !l.segs.some((s) => Math.abs(base(m, l) + g * cycle(m, l) - s.t) < EPS));
  restore();
  prune(m);
  return segAt(l, t1);
}

/** Change one value where it stands. */
export function setState(m: Model, laneId: number, segId: number, state: string): void {
  const l = laneOf(m, laneId), s = l.segs.find((x) => x.id === segId)!;
  if (s.state === state) return;
  const restore = holdNodes(m, l);
  if (!isBus(state)) s.label = "";
  s.state = state;
  restore();
  prune(m);
}
export function setLabel(m: Model, laneId: number, segId: number, label: string): void {
  const s = laneOf(m, laneId).segs.find((x) => x.id === segId);
  if (s && isBus(s.state)) s.label = label;
}

/* ---------- lane timing ---------- */

/** Where a lane should end: with the others, unless it runs on for a whole cell or more by itself. */
function horizon(m: Model, l: Lane): number {
  const own = laneEnd(m, l), rest = Math.max(0, ...m.lanes.filter((x) => x.wave && x !== l).map((x) => laneEnd(m, x)));
  return rest && own - rest < cycle(m, l) - EPS ? Math.min(own, rest) : own;
}

/** Give a lane a new time per character, keeping the end of the diagram. Edges stay where they are in time. */
export function setPeriod(m: Model, laneId: number, time: number): void {
  if (!(time > 0)) throw new Error("The period must be greater than 0");
  const l = laneOf(m, laneId), end = horizon(m, l), n = time / m.slot;
  if (Math.abs(n - Math.round(n)) < 1e-6) { l.period = Math.round(n); l.exact = null; }
  else {
    // A shared finer slot keeps both exact in plain WaveDrom too, if it does not get too fine.
    const k = [2, 3, 4, 5].find((q) => Math.abs((time * q) / m.slot - Math.round((time * q) / m.slot)) < 1e-6) ?? (n < 1 ? Math.ceil(1 / n) : 1);
    checkSlot(m.slot / k, m.unit);
    if (k > 100) throw new Error(`A period of ${time} ${m.unit} is too short for slots of ${m.slot} ${m.unit}; make the slot shorter first`);
    refine(m, k);
    const q = time / m.slot;
    l.period = Math.max(1, Math.round(q));
    l.exact = Math.abs(q - l.period) < 1e-6 ? null : round(time);
  }
  fit(m, l, end);
}
/** Cut every slot into k: nothing moves, lanes just take k slots per character. */
function refine(m: Model, k: number): void {
  if (k <= 1) return;
  m.slot = round(m.slot / k);
  for (const l of m.lanes) { l.period *= k; l.phase = round(l.phase * k); }
  m.snap = Math.min(m.snap, m.slot);
}
export function setOffset(m: Model, laneId: number, time: number): void {
  const l = laneOf(m, laneId), end = horizon(m, l), old = base(m, l);
  l.phase = round(-time / m.slot);
  const by = base(m, l) - old;
  for (const s of l.segs) s.t = round(s.t + by);
  fit(m, l, end);
}
export function setDuty(m: Model, laneId: number, percent: number): void {
  if (!(percent > 0 && percent < 100)) throw new Error("The duty cycle must be between 0 and 100 %");
  laneOf(m, laneId).duty = percent / 100;
}
/** Make a lane end at a time, dropping what lies beyond. */
function fit(m: Model, l: Lane, end: number): void {
  l.len = Math.min(MAX_SLOTS, Math.max(1, Math.ceil((end - base(m, l)) / cycle(m, l) - EPS)));
  cut(m, l);
  prune(m);
}
function cut(m: Model, l: Lane): void {
  l.segs = l.segs.filter((s, i) => i === 0 || s.t < laneEnd(m, l) - EPS);
  l.gaps = l.gaps.filter((g) => g < l.len);
}

export function setLength(m: Model, end: number): void {
  if (!(end >= m.slot - EPS)) throw new Error(`The length must be at least one slot (${m.slot} ${m.unit})`);
  if (end / m.slot > MAX_SLOTS) throw new Error(`The length may be at most ${round(MAX_SLOTS * m.slot)} ${m.unit}`);
  const gone = new Set<string>();
  for (const l of m.lanes) if (l.wave) {
    const old = l.len;
    l.len = Math.max(1, Math.ceil((end - base(m, l)) / cycle(m, l) - EPS));
    cut(m, l);
    for (const n of m.nodes) if (n.lane === l.id && n.seg === null && n.idx < old && n.idx >= l.len) gone.add(n.name);
  }
  prune(m, gone);
}

/** Change the slot time. The whole diagram stretches with it; delays do not. */
export function setSlot(m: Model, slot: number): void {
  if (!(slot > 0)) throw new Error("The time per slot must be greater than 0");
  checkSlot(slot, m.unit);
  const k = slot / m.slot;
  if (Math.abs(m.snap - m.slot / 10) < EPS || m.snap > slot) m.snap = round(slot / 10);
  m.slot = round(slot);
  for (const l of m.lanes) {
    if (l.exact) l.exact = round(l.exact * k);
    for (const s of l.segs) s.t = round(s.t * k);
  }
}

/* ---------- time: whole diagram ---------- */

/** Smallest time which keeps every clock in phase and every lane on its slots when added or removed everywhere. */
export function cycleStep(m: Model): number {
  const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
  const lcm = (lanes: Lane[]) => lanes.reduce((n, l) => (Number.isInteger(l.period) ? (n * l.period) / gcd(n, l.period) : Infinity), 1);
  const waves = m.lanes.filter((l) => l.wave), longest = Math.max(1, ...waves.map((l) => l.period));
  // Odd mixtures of periods would give a huge common multiple; then only the clocks count, or the longest lane.
  const steps = [lcm(waves), lcm(waves.filter(hasClock)), longest];
  return round(steps.find((n) => n <= 4 * longest)! * m.slot);
}

/** Insert time before everything at or after `at`, in every lane. Running clocks simply run longer. */
export function insertTime(m: Model, at: number, by: number): void {
  for (const n of m.nodes) {
    const l = laneOf(m, n.lane), P = cycle(m, l), s = l.segs.find((x) => x.id === n.seg);
    if (nodeTime(m, n) < at - EPS) continue;
    if (!s) n.idx += Math.round(by / P);
    else if (n.half && (s === l.segs[0] || s.t < at - EPS)) n.half += 2 * Math.round(by / P);
  }
  for (const l of m.lanes) if (l.wave) {
    const P = cycle(m, l), b = base(m, l), end = laneEnd(m, l);
    l.gaps = l.gaps.map((g) => (b + g * P >= at - EPS ? g + Math.round(by / P) : g));
    l.segs.forEach((s, i) => { if (i && s.t >= at - EPS) s.t = round(s.t + by); });
    if (end >= at - EPS) l.len = Math.ceil((end + by - b) / P - EPS);
  }
}

/** Cut [t1, t2) out of every lane. What was at t2 follows directly after what was before t1. */
export function deleteTime(m: Model, t1: number, t2: number): void {
  const by = round(t2 - t1);
  if (by <= EPS) return;
  if (duration(m) - by < m.slot - EPS) throw new Error("This would delete the whole diagram");
  const drop = new Set<string>();
  for (const n of m.nodes) {
    const l = laneOf(m, n.lane), P = cycle(m, l), s = l.segs.find((x) => x.id === n.seg), t = nodeTime(m, n);
    if (t < t1 - EPS || (s && !n.half)) continue;
    if (t < t2 - EPS) drop.add(n.name);
    else if (!s) n.idx -= Math.round(by / P);
    else if (s.t < t1 - EPS || s === l.segs[0]) n.half -= 2 * Math.round(by / P);
    else if (s.t < t2 - EPS) n.half -= 2 * Math.round((t2 - s.t) / P);
  }
  for (const l of m.lanes) if (l.wave && l.segs[0].t >= t1 - EPS) {
    // The value at t2 becomes the start of the lane: its own edge is no longer there.
    const first = segAt(l, t2);
    if (first !== l.segs[0]) for (const n of m.nodes) if (n.seg === first.id && !n.half) drop.add(n.name);
  }
  for (const l of m.lanes) if (l.wave) {
    const P = cycle(m, l), b = base(m, l), old = laneEnd(m, l), end = old <= t1 ? old : Math.max(t1, old - by), tail = segAt(l, t2);
    l.gaps = l.gaps.filter((g) => b + g * P < t1 - EPS || b + g * P >= t2 - EPS).map((g) => (b + g * P >= t2 - EPS ? g - Math.round(by / P) : g));
    const keep = l.segs.filter((s, i) => (i === 0 && s.t < t1 - EPS) || s === tail || s.t < t1 - EPS || s.t >= t2 - EPS);
    for (const s of keep) {
      if (s === tail && s.t >= t1 - EPS && s.t < t2 - EPS) s.t = round(Math.max(t1, b));
      else if (s.t >= t2 - EPS) s.t = round(s.t - by);
    }
    // Where the cut closes, equal plain states on both sides become one stretch.
    l.segs = keep.filter((s, i, all) => keep.length === l.segs.length || i === 0 || isBus(s.state) || Math.abs(s.t - t1) > EPS || s.state !== all[i - 1].state);
    l.segs[0].t = round(b);
    l.len = Math.max(1, Math.ceil((end - b) / P - EPS));
    l.segs = l.segs.filter((s, i) => i === 0 || s.t < laneEnd(m, l) - EPS);
  }
  prune(m, drop);
}

/* ---------- lanes and groups ---------- */

export function parentOf(m: Model, l: Lane): any[] {
  let found: any[] = m.doc.signal;
  walk(m.doc.signal, (raw, parent) => { if (raw === l.raw) found = parent; });
  return found;
}
/** Bring m.lanes back in line with the WaveJSON tree. */
function reorder(m: Model): void {
  // A group which lost its last lane would only be a stray bracket.
  const clean = (list: any[]) => {
    for (let i = list.length - 1; i >= 0; i--) if (Array.isArray(list[i])) {
      clean(list[i]);
      if (!list[i].some((x: unknown) => x && typeof x === "object")) list.splice(i, 1);
    }
  };
  clean(m.doc.signal);
  const order = new Map<Json, number>();
  walk(m.doc.signal, (raw) => order.set(raw, order.size));
  m.lanes.sort((a, b) => order.get(a.raw)! - order.get(b.raw)!);
}

export function freeName(m: Model, wish: string): string {
  const used = new Set(m.lanes.map((l) => l.raw.name));
  if (!used.has(wish)) return wish;
  const stem = wish.replace(/\d+$/, "");
  let i = Number(/\d+$/.exec(wish)?.[0] ?? 0) + 1;
  while (used.has(stem + i)) i++;
  return stem + i;
}

export type LaneKind = "clock" | "signal" | "bus" | "spacer";
/** Add a lane after another one, or at the end. A new clock takes the period of the first one there is. */
export function addLane(m: Model, kind: LaneKind, after?: number): Lane {
  const like = kind === "clock" ? m.lanes.find(hasClock) : undefined;
  const raw: Json = kind === "spacer" ? {} : { name: freeName(m, { clock: "CLK", signal: "SIG", bus: "BUS" }[kind]), wave: { clock: "p", signal: "0", bus: "x" }[kind] };
  if (like && like.period !== 1) raw.period = like.period;
  if (like?.exact) raw.timing = { period: like.exact };
  const end = duration(m), l = readLane(m, raw);
  if (l.wave) l.len = Math.max(1, Math.ceil(end / cycle(m, l) - EPS));
  const near = m.lanes.find((x) => x.id === after), list = near ? parentOf(m, near) : m.doc.signal;
  if (near) list.splice(list.indexOf(near.raw) + 1, 0, raw); else list.push(raw);
  m.lanes.push(l);
  reorder(m);
  return l;
}
export function removeLane(m: Model, id: number): void {
  const l = laneOf(m, id), list = parentOf(m, l);
  list.splice(list.indexOf(l.raw), 1);
  m.lanes = m.lanes.filter((x) => x !== l);
  reorder(m);
  prune(m);
}
/** Put a lane before or after another one, inside that one's group. */
export function moveLane(m: Model, id: number, target: number, after: boolean): void {
  if (id === target) return;
  const l = laneOf(m, id), from = parentOf(m, l);
  from.splice(from.indexOf(l.raw), 1);
  const to = laneOf(m, target), list = parentOf(m, to);
  list.splice(list.indexOf(to.raw) + (after ? 1 : 0), 0, l.raw);
  reorder(m);
}
/** Copy a lane below itself. Relations stay with the original. */
export function duplicateLane(m: Model, id: number): Lane {
  const l = laneOf(m, id), raw = structuredClone(l.raw) as Json;
  delete raw.node;
  if (raw.timing) delete raw.timing.half;
  if (typeof raw.name === "string") raw.name = freeName(m, raw.name);
  const copy: Lane = { ...structuredClone(l), id: m.nextId++, raw, segs: l.segs.map((s) => ({ ...s, id: m.nextId++ })) };
  const list = parentOf(m, l);
  list.splice(list.indexOf(l.raw) + 1, 0, raw);
  m.lanes.push(copy);
  reorder(m);
  return copy;
}

export function groupLane(m: Model, id: number, name: string): void {
  const l = laneOf(m, id), list = parentOf(m, l);
  list.splice(list.indexOf(l.raw), 1, [name, l.raw]);
}
export function renameGroup(m: Model, index: number, name: string): void {
  const { list } = groups(m)[index];
  if (list[0] && typeof list[0] === "object") list.unshift(name); else list[0] = name;
}
/** Take a group apart; its lanes stay where they are. */
export function ungroup(m: Model, index: number): void {
  const { list } = groups(m)[index];
  const visit = (items: any[]): boolean => {
    const i = items.indexOf(list);
    if (i >= 0) { items.splice(i, 1, ...list.filter((x) => x && typeof x === "object")); return true; }
    return items.some((x) => Array.isArray(x) && visit(x));
  };
  visit(m.doc.signal);
}

/* ---------- bus values ---------- */

/** "D7..D0" or "0x0F..0x12" stands for one value per step. Null for a plain label. */
export function sequence(label: string): string[] | null {
  const t = label.trim();
  const run = (from: number, to: number, show: (n: number) => string) => {
    const by = from <= to ? 1 : -1, out: string[] = [];
    for (let n = from; by > 0 ? n <= to : n >= to; n += by) { out.push(show(n)); if (out.length >= 4096) break; }
    return out.length > 1 ? out : null;
  };
  // "D9..D10" counts in decimal; hexadecimal needs a prefix, or digits which cannot be decimal.
  const dec = /^(.*?)(\d+)\s*\.\.\s*(.*?)(\d+)$/.exec(t), hex = /^((?:0x|x"|h)?)([0-9a-f]+)("?)\s*\.\.\s*\1([0-9a-f]+)\3$/i.exec(t);
  if (dec && !hex?.[1] && dec[1] === dec[3] && !/[[(]/.test(dec[1])) {
    const w = /^0\d/.test(dec[2]) ? dec[2].length : 0;
    return run(Number(dec[2]), Number(dec[4]), (n) => dec[1] + String(n).padStart(w, "0"));
  }
  // Bare hexadecimal must look like it: as many digits on both sides, and not only letters.
  if (hex && (hex[1] || (hex[2].length === hex[4].length && /\d/.test(hex[2] + hex[4]) && /[a-f]/i.test(hex[2] + hex[4])))) {
    const upper = /[A-F]/.test(hex[2] + hex[4]), w = hex[2].length;
    return run(parseInt(hex[2], 16), parseInt(hex[4], 16), (n) => { const d = n.toString(16).padStart(w, "0"); return hex[1] + (upper ? d.toUpperCase() : d) + hex[3]; });
  }
  return null;
}

/** Give every step of a bus value its own label, as far as the labels go. */
export function fillSequence(m: Model, laneId: number, t1: number, t2: number, step: number, labels: string[]): void {
  labels.forEach((label, i) => {
    const a = round(t1 + i * step), b = i === labels.length - 1 ? t2 : Math.min(t2, round(a + step));
    if (a >= t2 - EPS) return;
    paint(m, laneId, a, b, "=", label);
  });
}

/** Start and end of a value. */
export const spanOf = (m: Model, l: Lane, seg: number): [number, number] => {
  const s = l.segs.find((x) => x.id === seg)!;
  return [s.t, segEnd(m, l, s)];
};
