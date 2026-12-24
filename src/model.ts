import JSON5 from "json5";

/**
 * Time-based model over WaveJSON.
 *
 * A wave character is one slot of (timing.slot * lane.period) time units. What WaveDrom has no
 * place for lives in "timing" keys, which it ignores: an edge off its slot boundary keeps the
 * difference in lane.timing.dt, and so on. The block therefore still renders in plain WaveDrom,
 * with edges rounded down to slots.
 */

export type Json = Record<string, any>;
export interface Seg { id: number; t: number; state: string; label: unknown; late: number }
export interface Lane {
  id: number; raw: Json; wave: boolean; segs: Seg[]; gaps: number[]; len: number; period: number; phase: number;
  /** Time of one character when it is not a whole number of slots; `period` is then the nearest one. */
  exact: number | null;
  /** High share of a clock cycle, 0..1. */
  duty: number;
  /** Labels in the source which no value uses. */
  spare: unknown[];
}
/** Named point. Attached to a segment (plus half clock cycles), or free at slot idx. */
export interface Node { name: string; lane: number; seg: number | null; half: number; idx: number }
export type RelType = "delay" | "setup" | "hold";
/** A line of the timing table. min and max follow from the texts, which may be formulas. */
export interface Row { id: number; name: string; minText: string; maxText: string; min: number; max: number }
export interface Rel extends Row { type: RelType; from: string; to: string }
export type Var = Row;
/** How the source was written, so saving does not restyle it. */
export interface Style { keys: boolean; quote: '"' | "'" }
export interface Model {
  doc: Json; lanes: Lane[]; nodes: Node[]; rels: Rel[]; vars: Var[];
  unit: string; slot: number; snap: number; hadTiming: boolean; style: Style; nextId: number; issues: string[];
}
export interface Anchor { lane: number; seg: number; half: number }
export interface Group { list: any[]; name: unknown; first: number; last: number; depth: number }

export const EPS = 1e-6;
export const MAX_SLOTS = 10000;
/** Times are kept to 1e-6 of the unit, so a smaller slot would give wrong margins. */
export const MIN_SLOT = 0.001;
export function checkSlot(slot: number, unit: string): void {
  if (!(slot >= MIN_SLOT)) throw new Error(`A slot of ${slot} ${unit} is too short to calculate with; use a smaller unit, such as ns or ps`);
}
export const round = (n: number) => Math.round(n * 1e6) / 1e6 || 0;
export const isClock = (s: string) => /^[pnPN]$/.test(s);
export const isBus = (s: string) => /^[=2-9]$/.test(s);
const STATES = /^[01hlHLudzx=2-9pnPN.|]+$/;

/** Valid WaveJSON which this editor cannot show as a timing diagram; WaveDrom can still draw it. */
export class Unsupported extends Error {}

const num = (v: unknown, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);
const pos = (v: unknown, fallback: number) => (num(v, 0) > 0 ? (v as number) : fallback);

/* ---------- reading ---------- */

export function parseSource(src: string): Json {
  const doc = JSON5.parse(src);
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) throw new Error("WaveJSON must be an object: { signal: [ ... ] }");
  return doc;
}

const TOKENS = /"(?:[^"\\]|\\[^])*"|'(?:[^'\\]|\\[^])*'|\/\/[^\n]*|\/\*[^]*?\*\//g;
export const hasComments = (src: string) => (src.match(TOKENS) ?? []).some((t) => t[0] === "/");
function styleOf(src: string): Style {
  const strings = (src.match(TOKENS) ?? []).filter((t) => t[0] !== "/");
  return { keys: /["']signal["']\s*:/.test(src), quote: strings.filter((t) => t[0] === "'").length * 2 > strings.length ? "'" : '"' };
}

/** Visit lane objects in display order; arrays are groups whose first item may be a name. */
export function walk(items: any[], lane: (raw: Json, parent: any[]) => void, group?: (list: any[], depth: number, end: boolean) => void, depth = 0): void {
  items.forEach((it, i) => {
    if (Array.isArray(it)) {
      group?.(it, depth, false);
      walk(it, lane, group, depth + 1);
      group?.(it, depth, true);
    } else if (it && typeof it === "object") lane(it, items);
    else if (i > 0 || depth === 0) throw new Unsupported("The signal list may only hold lanes and groups");
  });
}

export function groups(m: Model): Group[] {
  const out: Group[] = [], open: Group[] = [];
  let n = 0;
  walk(m.doc.signal, () => n++, (list, depth, end) => {
    if (!end) open.push({ list, name: list[0] && typeof list[0] === "object" ? "" : list[0], first: n, last: n, depth });
    else { const g = open.pop()!; g.last = n - 1; if (g.last >= g.first) out.push(g); }
  });
  return out;
}

export function parse(src: string): Model {
  const doc = parseSource(src);
  if (!Array.isArray(doc.signal)) throw new Unsupported('Only "signal" diagrams can be edited with the mouse');
  const timing: Json = doc.timing && typeof doc.timing === "object" ? doc.timing : {};
  const slot = pos(timing.slot, 1);
  const m: Model = {
    doc, lanes: [], nodes: [], rels: [], vars: [], unit: typeof timing.unit === "string" && timing.unit ? timing.unit : "T", slot,
    snap: pos(timing.snap, round(slot / 10)), hadTiming: !!doc.timing, style: styleOf(src), nextId: 1, issues: [],
  };
  checkSlot(m.slot, m.unit);
  walk(doc.signal, (raw) => m.lanes.push(readLane(m, raw)));
  checkLength(m);
  const names = new Set(m.nodes.map((n) => n.name));
  for (const r of Array.isArray(timing.vars) ? timing.vars : []) {
    if (!r || typeof r.name !== "string") throw new Error(`Timing variable without a name: ${JSON.stringify(r)}`);
    m.vars.push(readRow(m, r));
  }
  for (const r of Array.isArray(timing.relations) ? timing.relations : []) {
    if (!r || !["delay", "setup", "hold"].includes(r.type)) throw new Error(`Unknown timing relation: ${JSON.stringify(r)}`);
    for (const end of [r.from, r.to]) if (!names.has(end)) throw new Error(`Timing relation "${r.name ?? r.type}" refers to node "${end}", which no lane has`);
    m.rels.push({ ...readRow(m, r), type: r.type, from: r.from, to: r.to });
  }
  return m;
}
function readRow(m: Model, r: Json): Row {
  const cell = (v: unknown, fallback: string) => (typeof v === "number" && Number.isFinite(v) ? String(v) : typeof v === "string" && v.trim() ? v.trim() : fallback);
  const minText = cell(r.min, "0");
  return { id: m.nextId++, name: String(r.name ?? ""), minText, maxText: cell(r.max, minText), min: 0, max: 0 };
}

export function readLane(m: Model, raw: Json): Lane {
  const wave = typeof raw.wave === "string" && raw.wave.length > 0, extra: Json = raw.timing && typeof raw.timing === "object" ? raw.timing : {};
  const l: Lane = {
    id: m.nextId++, raw, wave, segs: [], gaps: [], len: 0, period: pos(raw.period, 1), phase: num(raw.phase, 0),
    exact: pos(extra.period, 0) || null, duty: num(extra.duty, 0) > 0 && extra.duty < 100 ? extra.duty / 100 : 0.5, spare: [],
  };
  const at = new Map<number, Seg>();
  const read = (s: unknown, half: number) => {
    if (typeof s !== "string") return;
    let cur: { seg: Seg; i: number } | null = null;
    [...s].forEach((name, i) => {
      const start = at.get(i);
      if (start) cur = { seg: start, i };
      if (name === "." || name === " ") return;
      const on = cur && i < l.len && (cur.i === i || isClock(cur.seg.state)) ? cur : null;
      m.nodes = m.nodes.filter((n) => n.name !== name);
      m.nodes.push({ name, lane: l.id, seg: on?.seg.id ?? null, half: on ? 2 * (i - on.i) + (isClock(on.seg.state) ? half : 0) : 0, idx: i });
    });
  };
  // A lane without a wave may still carry nodes, for dimension arrows.
  if (!wave) { read(raw.node, 0); return l; }
  if (!STATES.test(raw.wave)) throw new Unsupported(`Lane "${text(raw.name)}" uses wave characters the timing editor does not know: ${raw.wave}`);
  if (raw.wave.length > MAX_SLOTS) throw new Unsupported(`Lane "${text(raw.name)}" is longer than ${MAX_SLOTS} characters`);
  const labels: unknown[] = Array.isArray(raw.data) ? [...raw.data] : typeof raw.data === "string" ? raw.data.trim().split(/\s+/) : [];
  const dt: Json = extra.dt && typeof extra.dt === "object" ? extra.dt : {};
  [...(raw.wave as string)].forEach((c, i) => {
    if (i > 0 && c === ".") return;
    if (i > 0 && c === "|") { l.gaps.push(i); return; }
    const state = c === "." || c === "|" ? "x" : c;
    if (c === "|") l.gaps.push(0);
    const t = round(base(m, l) + i * cycle(m, l) + (i > 0 ? num(dt[i], 0) : 0));
    const seg = { id: m.nextId++, t, state, label: isBus(state) ? labels.shift() ?? "" : "", late: t };
    l.segs.push(seg); at.set(i, seg);
  });
  l.len = raw.wave.length;
  l.spare = labels;
  read(raw.node, 0);
  read(extra.half, 1);
  return l;
}

/* ---------- geometry in time ---------- */

export const cycle = (m: Model, l: Lane) => l.exact ?? round(m.slot * l.period);
export const base = (m: Model, l: Lane) => round(-l.phase * m.slot);
export const laneEnd = (m: Model, l: Lane) => round(base(m, l) + l.len * cycle(m, l));
export const duration = (m: Model) => Math.max(m.slot, ...m.lanes.filter((l) => l.wave).map((l) => laneEnd(m, l)));
export function checkLength(m: Model): void {
  if (duration(m) / m.slot > 2 * MAX_SLOTS) throw new Unsupported(`The diagram would be too long: ${duration(m)} ${m.unit} in cells of ${m.slot} ${m.unit}`);
}
export const laneOf = (m: Model, id: number) => m.lanes.find((l) => l.id === id)!;
export const hasClock = (l: Lane) => l.segs.some((s) => isClock(s.state));
export const segAt = (l: Lane, t: number) => { let hit = l.segs[0]; for (const s of l.segs) if (s.t <= t + EPS) hit = s; return hit; };
export const segEnd = (m: Model, l: Lane, s: Seg) => l.segs[l.segs.indexOf(s) + 1]?.t ?? laneEnd(m, l);
export const segOf = (m: Model, lane: number, id: number | null) => (id === null ? undefined : laneOf(m, lane)?.segs.find((s) => s.id === id));
export const nodeOf = (m: Model, name: string) => m.nodes.find((n) => n.name === name)!;

/** Time from the start of a clock segment to its nth half cycle; the duty cycle moves the odd ones. */
export function halfTime(m: Model, l: Lane, state: string, half: number): number {
  const P = cycle(m, l), first = state === "p" || state === "P" ? l.duty : 1 - l.duty;
  return Math.floor(half / 2) * P + (half % 2 ? first * P : 0);
}
export function anchorTime(m: Model, a: Anchor): number {
  const s = segOf(m, a.lane, a.seg)!;
  return round(s.t + (a.half ? halfTime(m, laneOf(m, a.lane), s.state, a.half) : 0));
}
export function nodeTime(m: Model, n: Node): number {
  if (n.seg !== null) return anchorTime(m, n as Anchor);
  const l = laneOf(m, n.lane);
  return round(base(m, l) + n.idx * cycle(m, l));
}
/** All edges of a lane which can be picked, including every edge of a clock. */
export function edges(m: Model, l: Lane): { a: Anchor; t: number }[] {
  const out: { a: Anchor; t: number }[] = [];
  l.segs.forEach((s, i) => {
    out.push({ a: { lane: l.id, seg: s.id, half: 0 }, t: s.t });
    if (!isClock(s.state)) return;
    const end = l.segs[i + 1]?.t ?? laneEnd(m, l);
    for (let half = 1; ; half++) {
      const t = round(s.t + halfTime(m, l, s.state, half));
      if (t >= end - EPS) break;
      out.push({ a: { lane: l.id, seg: s.id, half }, t });
    }
  });
  return out;
}
/** Slot number and time off the slot of every segment, as they are stored. */
export function slots(m: Model, l: Lane): { seg: Seg; i: number; dt: number }[] {
  const P = cycle(m, l), b = base(m, l);
  let last = -1;
  return l.segs.map((seg) => {
    const i = Math.max(last + 1, Math.floor((seg.t - b) / P + EPS));
    last = i;
    return { seg, i, dt: round(seg.t - b - i * P) };
  });
}

/* ---------- writing ---------- */

const edgeList = (doc: Json): unknown[] => (Array.isArray(doc.edge) ? doc.edge : []);
export const ends = (e: string): [string, string] => { const w = [...e.trim().split(/\s+/)[0]]; return [w[0] ?? "", w[w.length - 1] ?? ""]; };
export const usedByEdge = (m: Model, name: string) => edgeList(m.doc).some((e) => typeof e === "string" && ends(e).includes(name));
export function dropEdges(doc: Json, match: (from: string, to: string) => boolean): void {
  if (!Array.isArray(doc.edge)) return;
  const kept = doc.edge.filter((e: unknown) => typeof e !== "string" || !match(...ends(e)));
  if (kept.length || !doc.edge.length) doc.edge = kept; else delete doc.edge;
}

export function toDoc(model: Model): Json {
  const m = structuredClone(model);
  let own = false;
  for (const l of m.lanes) if (!l.wave && typeof l.raw.node === "string") {
    const a: string[] = [];
    for (const n of m.nodes) if (n.lane === l.id) a[n.idx] = n.name;
    l.raw.node = Array.from(a, (c) => c ?? ".").join("");
  }
  for (const l of m.lanes) if (l.wave) {
    const at = slots(m, l), dt: Json = {}, idx = new Map(at.map((s) => [s.seg.id, s.i]));
    for (const s of at) if (s.dt) dt[s.i] = s.dt;
    const chars: string[] = Array(Math.max(l.len, at[at.length - 1].i + 1)).fill(".");
    for (const g of l.gaps) if (g < chars.length) chars[g] = "|";
    for (const s of at) if (s.i > 0 || !(l.gaps.includes(0) && s.seg.state === "x")) chars[s.i] = s.seg.state;
    l.raw.wave = chars.join("");
    const labels = [...l.segs.filter((s) => isBus(s.state)).map((s) => s.label), ...l.spare];
    while (labels.length && labels[labels.length - 1] === "") labels.pop();
    if (!labels.length) { if (l.raw.data !== undefined && l.raw.data?.length !== 0) delete l.raw.data; }
    else l.raw.data = typeof l.raw.data === "string" && labels.every((x) => typeof x === "string" && /^\S+$/.test(x)) ? labels.join(" ") : labels;
    keep(l.raw, "period", l.period, 1);
    keep(l.raw, "phase", l.phase, 0);
    const full: string[] = [], half: string[] = [];
    for (const n of m.nodes) if (n.lane === l.id) {
      const i = n.seg === null ? n.idx : idx.get(n.seg)! + Math.floor(n.half / 2);
      (n.half % 2 ? half : full)[i] = n.name;
    }
    const str = (a: string[]) => Array.from(a, (c) => c ?? ".").join("");
    if (full.length) l.raw.node = str(full); else if (/[^. ]/.test(l.raw.node ?? "")) delete l.raw.node;
    const extra: Json = { ...l.raw.timing };
    put(extra, "dt", Object.keys(dt).length ? dt : null);
    put(extra, "half", half.length ? str(half) : null);
    put(extra, "period", l.exact);
    put(extra, "duty", l.duty === 0.5 ? null : round(l.duty * 100));
    put(l.raw, "timing", Object.keys(extra).length ? extra : null);
    own ||= !!l.raw.timing;
  }
  const pairs = new Map<string, Rel[]>();
  for (const r of m.rels) pairs.set(r.from + "\0" + r.to, [...(pairs.get(r.from + "\0" + r.to) ?? []), r]);
  if (pairs.size) {
    // Mirror the relations as WaveDrom arrows, for viewers without this plugin.
    dropEdges(m.doc, (f, t) => pairs.has(f + "\0" + t));
    m.doc.edge = [...edgeList(m.doc), ...[...pairs.values()].map((rs) =>
      `${rs[0].from}${rs[0].type === "delay" ? "~>" : "<->"}${rs[0].to} ${rs.map((r) => r.name).join(", ")}`.trim())];
  }
  if (m.hadTiming || m.rels.length || m.vars.length || own || m.slot !== 1 || m.unit !== "T") {
    const cell = (s: string) => (/^-?\d+(\.\d+)?$/.test(s) ? Number(s) : s);
    const range = (r: Row) => ({ min: cell(r.minText), max: cell(r.maxText) });
    const t: Json = { ...m.doc.timing, unit: m.unit, slot: m.slot, snap: m.snap };
    put(t, "vars", m.vars.length ? m.vars.map((r) => ({ name: r.name, ...range(r) })) : null);
    put(t, "relations", m.rels.length ? m.rels.map((r) => ({ type: r.type, name: r.name, from: r.from, to: r.to, ...(r.type === "delay" ? range(r) : { min: cell(r.minText) }) })) : null);
    m.doc.timing = t;
  }
  return m.doc;
}
/** Write a value which has a default: leave a default out, unless the source spelled it out. */
function keep(o: Json, key: string, v: number, dflt: number): void {
  if (v !== dflt || o[key] === dflt) o[key] = v; else delete o[key];
}
function put(o: Json, key: string, v: unknown): void {
  if (v === null) delete o[key]; else o[key] = v;
}

export const serialize = (m: Model) => format(toDoc(m), 0, m.style);

/** Lanes, relations and variables take one line each. */
function format(v: any, depth: number, q: Style): string {
  const flat = inline(v, q);
  if (typeof v !== "object" || v === null || (depth > 1 && !(Array.isArray(v) && v.some((x) => x && typeof x === "object"))) || (depth > 0 && flat.length < 60)) return flat;
  const pad = "  ".repeat(depth + 1), list = Array.isArray(v), [o, c] = list ? "[]" : "{}";
  const items = list ? v.map((x: any) => pad + format(x, depth + 1, q)) : Object.entries(v).map(([k, x]) => `${pad}${keyText(k, q)}: ${format(x, depth + 1, q)}`);
  return items.length ? `${o}\n${items.join(",\n")}\n${"  ".repeat(depth)}${c}` : o + c;
}
const keyText = (k: string, q: Style) => (q.keys || !/^[A-Za-z_$][\w$]*$/.test(k) ? quoted(k, q) : k);
const quoted = (s: string, q: Style) => (q.quote === '"' ? JSON.stringify(s) : `'${JSON.stringify(s).slice(1, -1).replace(/\\"/g, '"').replace(/'/g, "\\'")}'`);
function inline(v: any, q: Style): string {
  if (Array.isArray(v)) return `[${v.map((x) => inline(x, q)).join(", ")}]`;
  if (v && typeof v === "object") return Object.keys(v).length ? `{ ${Object.entries(v).map(([k, x]) => `${keyText(k, q)}: ${inline(x, q)}`).join(", ")} }` : "{}";
  return typeof v === "string" ? quoted(v, q) : JSON.stringify(v) ?? "null";
}

/** Plain text of a WaveDrom label, which may be a string or a JsonML tree. */
export function text(v: unknown): string {
  if (Array.isArray(v)) return v.slice(1).map((x) => (x && typeof x === "object" && !Array.isArray(x) ? "" : text(x))).join("");
  return v === undefined || v === null || typeof v === "object" ? "" : String(v);
}
