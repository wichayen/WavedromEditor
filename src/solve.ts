import { Column, evaluate } from "./expr";
import { EPS, Model, MAX_SLOTS, Node, Rel, Row, Seg, base, checkLength, cycle, laneEnd, laneOf, nodeOf, nodeTime, round, segOf, text } from "./model";

/** Smallest distance between two edges of a lane. */
export const gap = (m: Model) => Math.min(m.snap, m.slot / 20);
/** Delays which end on a segment's edge. */
export const drivers = (m: Model, seg: number) => m.rels.filter((r) => r.type === "delay" && nodeOf(m, r.to).seg === seg);

/** The delay which places an edge, the latest of those ending on it, and the runner-up: the edge cannot come before that one. */
export function leader(m: Model, seg: number): { rel: Rel; at: number; next?: { rel: Rel; t: number } } | null {
  const all = drivers(m, seg).map((rel) => { const at = nodeTime(m, nodeOf(m, rel.from)); return { rel, at, t: round(at + rel.min) }; }).sort((a, b) => b.t - a.t);
  return all.length ? { rel: all[0].rel, at: all[0].at, next: all[1] } : null;
}

/** Work out every min and max of the timing table. Throws on the first formula which has no value. */
export function resolve(m: Model): void {
  const rows: Row[] = [...m.vars, ...m.rels], done = new Map<string, number>(), busy = new Set<string>();
  const value = (r: Row, c: Column): number => {
    const key = r.id + c, known = done.get(key);
    if (known !== undefined) return known;
    if (busy.has(key)) throw new Error(`${r.name || "Row"}: the formula depends on itself`);
    busy.add(key);
    let v: number;
    try {
      v = evaluate(c === "min" ? r.minText : r.maxText, c, m.unit, (name, col) => {
        const hits = rows.filter((x) => x.name === name);
        if (hits.length !== 1) throw new Error(hits.length ? `"${name}" is the name of ${hits.length} rows` : `unknown name "${name}"`);
        return value(hits[0], col);
      });
    } catch (e) {
      const why = (e as Error).message;
      throw why.startsWith("\u200b") ? e : new Error(`\u200b${r.name || "Row"} ${c}: ${why}`);
    }
    busy.delete(key); done.set(key, v);
    return v;
  };
  try {
    for (const r of rows) {
      r.min = value(r, "min");
      r.max = value(r, "max");
      if (r.max < r.min - EPS && (r as Rel).type !== "setup" && (r as Rel).type !== "hold") throw new Error(`${r.name || "Row"}: min ${r.min} is greater than max ${r.max}`);
    }
  } catch (e) { throw new Error((e as Error).message.replace("\u200b", "")); }
}

export const UNSETTLED = "The delays do not settle: an edge is pushed along by its own delay chain";

/**
 * Place delayed edges, then keep each lane in order. Several delays into one edge: the latest wins.
 * When the delays chase each other the edges stay where they were, with an issue saying so.
 */
export function solve(m: Model): void {
  resolve(m);
  const home = new Map<Seg, number>(), driven = new Map<number, Rel[]>(), min = gap(m);
  for (const l of m.lanes) for (const s of l.segs) { home.set(s, s.t); s.late = s.t; }
  for (const r of m.rels) if (r.type === "delay") {
    const id = nodeOf(m, r.to).seg!;
    driven.set(id, [...(driven.get(id) ?? []), r]);
  }
  for (let pass = 0; pass < 200; pass++) {
    let changed = false;
    m.issues = [];
    for (const l of m.lanes) l.segs.forEach((s, i) => {
      // Each pass starts from the drawn position, so a passing state of the iteration leaves no trace.
      const rels = driven.get(s.id), prev = l.segs[i - 1];
      let t = home.get(s)!, late = t;
      if (rels) {
        const from = rels.map((r) => { const n = nodeOf(m, r.from), at = nodeTime(m, n); return { r, at, late: at + spread(m, n) }; });
        t = round(Math.max(...from.map((f) => f.at + f.r.min)));
        late = round(Math.max(...from.map((f) => f.late + f.r.max)));
      }
      if (prev && t < prev.t + min - EPS) {
        if (rels) m.issues.push(`${text(l.raw.name)}: delay ${rels.map((r) => r.name).join(", ")} puts an edge at ${t} ${m.unit}, before the previous edge`);
        t = round(prev.t + min);
      }
      late = rels ? Math.max(t, late) : t;
      if (t !== s.t || late !== s.late) { s.t = t; s.late = late; changed = true; }
    });
    if (changed) continue;
    for (const l of m.lanes) for (const s of l.segs) if (s.t >= laneEnd(m, l) - EPS) {
      const need = Math.floor((s.t - base(m, l)) / cycle(m, l) + EPS) + 1;
      if (need > MAX_SLOTS) throw new Error(`${text(l.raw.name)}: an edge at ${s.t} ${m.unit} is too far out`);
      l.len = need;
    }
    checkLength(m);
    return;
  }
  for (const [s, t] of home) s.t = s.late = t;
  m.issues = [UNSETTLED];
}
const spread = (m: Model, n: Node) => {
  const s = segOf(m, n.lane, n.seg);
  return s ? s.late - s.t : 0;
};

/**
 * Guaranteed minimum of (to - from). Walking the delays removes the uncertainty both
 * edges share, so data and clock derived from one source are not judged pessimistically.
 */
export function minSeparation(m: Model, from: string, to: string): number {
  const memo = new Map<string, number>();
  const low = (f: Node, t: Node): number => {
    if (f.seg !== null && f.seg === t.seg) return nodeTime(m, t) - nodeTime(m, f);
    const key = `${f.name}\0${t.name}`, known = memo.get(key);
    if (known !== undefined) return known;
    let best = nodeTime(m, t) - (nodeTime(m, f) + spread(m, f));
    if (t.seg !== null) {
      const off = nodeTime(m, t) - segOf(m, t.lane, t.seg)!.t;
      for (const r of drivers(m, t.seg)) best = Math.max(best, low(f, nodeOf(m, r.from)) + r.min + off);
    }
    if (f.seg !== null) {
      const off = nodeTime(m, f) - segOf(m, f.lane, f.seg)!.t;
      const ds = drivers(m, f.seg);
      if (ds.length) best = Math.max(best, Math.min(...ds.map((r) => low(nodeOf(m, r.from), t) - r.max - off)));
    }
    memo.set(key, best);
    return best;
  };
  return round(low(nodeOf(m, from), nodeOf(m, to)));
}
export const margin = (m: Model, r: Rel) => round(minSeparation(m, r.from, r.to) - r.min);

/** Refuse a delay which cannot work: a fixed end, or a loop. */
export function checkDelay(m: Model, from: string, to: string): void {
  const n = nodeOf(m, to), l = laneOf(m, n.lane);
  if (n.seg === null || n.half !== 0) throw new Error("A delay must end on a signal edge, not on an edge of a running clock");
  if (l.segs[0].id === n.seg) throw new Error("The start of a lane cannot be moved by a delay");
  const seen = new Set<number>();
  const reach = (seg: number | null): boolean => {
    if (seg === null || seen.has(seg)) return false;
    if (seg === n.seg) return true;
    seen.add(seg);
    return drivers(m, seg).some((r) => reach(nodeOf(m, r.from).seg));
  };
  if (reach(nodeOf(m, from).seg)) throw new Error("This delay would make a loop");
}
