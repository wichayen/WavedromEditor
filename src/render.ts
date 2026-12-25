import {
  Anchor, EPS, Lane, Model, Rel, Seg, anchorTime, base, cycle, duration, ends, groups, halfTime, isBus, isClock, laneEnd, laneOf,
  nodeOf, nodeTime, segEnd, segOf, text,
} from "./model";
import { margin, minSeparation } from "./solve";
import { SVG_CSS } from "./svg-style";

/** Draws a model as an SVG tree. No DOM is used, so the output can be tested as a string. */
export interface VNode { tag: string; attrs: Record<string, string | number>; kids: (VNode | string)[] }
const v = (tag: string, attrs: VNode["attrs"], ...kids: (VNode | string)[]): VNode => ({ tag, attrs, kids });

export type Selection =
  | { type: "edge"; a: Anchor } | { type: "seg"; lane: number; seg: number }
  | { type: "range"; lane: number | null; t1: number; t2: number }
  | { type: "lane"; lane: number } | { type: "group"; index: number } | { type: "rel"; id: number } | null;
/**
 * Time between grid lines and between their labels. In the editor (fine) the lines are the snap steps,
 * thinned out to steps which still meet every slot when they would be too close; elsewhere they are slots.
 */
export function gridSteps(m: Model, px: number, dur: number, fine: boolean): { line: number; label: number } {
  const whole = (a: number, b: number) => Math.abs(a / b - Math.round(a / b)) < 1e-6;
  const steps = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000].map((k) => k * m.slot);
  if (fine && m.snap < m.slot - EPS) steps.unshift(...[1, 2, 4, 5, 10, 20, 40, 50, 100, 200, 400, 500, 1000].map((k) => k * m.snap)
    .filter((t, i) => t < m.slot - EPS && (!i || whole(m.slot, t))));
  const last = steps[steps.length - 1];
  const line = steps.find((t) => t * px >= (t < m.slot - EPS ? 8 : 6)) ?? last;
  const label = steps.find((t) => t >= line && whole(t, line) && t * px >= 20 + Math.max(textWidth(tick(dur), 10), textWidth(tick(Math.max(0, dur - t)), 10)))
    ?? steps.find((t) => t >= line && t * px >= 20 + textWidth(tick(dur), 10)) ?? last;
  return { line, label };
}

export interface Options { px: number; id: string; /** Grid lines inside a slot when there is room (editor only). */ fine?: boolean; selection?: Selection; pick?: Anchor | null; range?: { lane: number; t1: number; t2: number } | null; hover?: Anchor | null; /** Where a dragged lane would land: before this row. */ drop?: number | null }
export interface Layout { left: number; top: number; row: number; px: number; width: number; height: number; indent: number }

export const ROW = 38;
const SLOPE = 5, NAME_MAX = 240;
/** Room left of time 0, so an arrow there is not cut in half. */
export const PAD = 6;
const f = (n: number) => Math.round(n * 100) / 100;

/** Rough width of a string in the interface font. Marks above or below a letter take no room. */
export function textWidth(s: string, size = 12): number {
  let w = 0;
  for (const c of s) w += /\p{M}/u.test(c) ? 0 : /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\uff00-\uff60]/.test(c) ? 1 : /[A-Z0-9_@#%&MWmw]/.test(c) ? 0.62 : 0.52;
  return w * size;
}
function shorten(s: string, room: number, size = 12): string {
  if (textWidth(s, size) <= room) return s;
  let out = "";
  for (const c of s) { if (textWidth(out + c + "…", size) > room) break; out += c; }
  return out.trimEnd() + "…";
}

export function layout(m: Model, px: number): Layout {
  const longest = Math.max(28, ...m.lanes.map((l) => textWidth(text(l.raw.name))));
  const indent = Math.max(0, ...groups(m).map((g) => g.depth + 1)) * 20;
  const left = Math.ceil(Math.min(NAME_MAX, longest) + 24 + indent);
  const top = (m.doc.head?.text ? 26 : 0) + 24;
  return { left, top, row: ROW, px, indent, width: Math.ceil(left + duration(m) * px + 24), height: top + m.lanes.length * ROW + 8 + (m.doc.foot?.text ? 26 : 0) };
}

interface Drawing { L: Layout; defs: VNode; ruler: VNode[]; names: VNode[]; body: VNode[] }

function drawing(m: Model, o: Options): Drawing {
  const L = layout(m, o.px), X = (t: number) => f(L.left + t * o.px), Y = (i: number) => L.top + i * ROW;
  const dur = duration(m), sel = o.selection ?? null, bottom = Y(m.lanes.length), middle = f(L.left + (dur * o.px) / 2);
  const index = new Map(m.lanes.map((l, i) => [l.id, i]));
  const ruler: VNode[] = [], names: VNode[] = [], body: VNode[] = [];
  const defs = v("defs", {},
    v("pattern", { id: `${o.id}-x`, width: 6, height: 6, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" }, v("line", { x1: 0, y1: 0, x2: 0, y2: 6, class: "wte-hatch" })),
    v("clipPath", { id: `${o.id}-c` }, v("rect", { x: L.left - PAD, y: 0, width: f(dur * o.px + PAD + 1), height: L.height })));
  if (m.doc.head?.text) ruler.push(v("text", { x: middle, y: 17, class: "wte-title" }, text(m.doc.head.text)));
  if (m.doc.foot?.text) body.push(v("text", { x: middle, y: L.height - 8, class: "wte-title" }, text(m.doc.foot.text)));

  const { line, label } = gridSteps(m, o.px, dur, !!o.fine);
  let grid = "";
  for (let i = 0; i * line <= dur + EPS; i++) grid += `M${X(i * line)},${L.top - 4}V${bottom}`;
  for (let i = 0; i * label <= dur + EPS; i++) ruler.push(v("text", { x: X(i * label), y: L.top - 8, class: "wte-tick" }, tick(i * label)));
  body.push(v("path", { d: grid, class: "wte-grid" }));

  groups(m).forEach((g, i) => {
    const x = 6 + g.depth * 20, y1 = Y(g.first) + 4, y2 = Y(g.last + 1) - 4, mid = (y1 + y2) / 2;
    const on = sel?.type === "group" && sel.index === i ? " wte-on" : "";
    names.push(v("g", { "data-group": i, class: `wte-bracket${on}` },
      v("rect", { x: x - 6, y: y1, width: 20, height: y2 - y1, class: "wte-hit-box" }),
      v("path", { d: `M${x + 14},${y1}h-4V${y2}h4`, class: "wte-group" }),
      v("text", { x: x + 4, y: mid, transform: `rotate(-90 ${x + 4} ${mid})`, class: "wte-group-name" }, v("title", {}, text(g.name)), shorten(text(g.name), y2 - y1, 11))));
  });

  const box = (t1: number, t2: number, i: number, cls: string, rows = 1) =>
    v("rect", { x: X(Math.max(0, t1)), y: Y(i) + 2, width: f(Math.max(0, t2 - Math.max(0, t1)) * o.px), height: ROW * rows - 4, class: cls });
  if (sel?.type === "range" && sel.lane === null) body.push(box(sel.t1, sel.t2, 0, "wte-range", Math.max(1, m.lanes.length)));
  m.lanes.forEach((l, i) => {
    if (sel?.type === "lane" && sel.lane === l.id) {
      names.push(v("rect", { x: 0, y: Y(i), width: L.left, height: ROW, class: "wte-lane-sel" }));
      body.push(v("rect", { x: L.left, y: Y(i), width: L.width - L.left, height: ROW, class: "wte-lane-sel" }));
    }
    const name = text(l.raw.name), short = shorten(name, NAME_MAX);
    if (name) names.push(v("text", { x: L.left - 10, y: Y(i) + ROW / 2 + 4, class: "wte-name" }, ...(short === name ? [] : [v("title", {}, name)]), short));
    if (!l.wave) return;
    if (sel?.type === "seg" && sel.lane === l.id) {
      const s = l.segs.find((q) => q.id === sel.seg);
      if (s) body.push(box(s.t, segEnd(m, l, s), i, "wte-seg-sel"));
    }
    if (sel?.type === "range" && sel.lane === l.id) body.push(box(sel.t1, sel.t2, i, "wte-range"));
    body.push(v("g", { "clip-path": `url(#${o.id}-c)` }, ...wave(m, l, X, Y(i), o)));
    if (o.range?.lane === l.id) body.push(box(o.range.t1, o.range.t2, i, "wte-range"));
  });

  const point = (name: string, late = false) => {
    const n = nodeOf(m, name), s = late && n ? segOf(m, n.lane, n.seg) : undefined;
    return n && { x: X(nodeTime(m, n) + (s ? s.late - s.t : 0)), y: Y(index.get(n.lane)!) + ROW / 2 };
  };
  const place = labelPlacer(m.lanes.map((_, i) => Y(i + 1)), L.left - PAD), chips: VNode[] = [];
  const arrow = (a: Point, b: Point, label: string, title: string, cls: string, attrs: VNode["attrs"], tail: boolean, head: boolean) => {
    const tip = title ? [v("title", {}, title)] : [];
    body.push(v("g", { ...attrs, class: cls }, ...tip, ...curve(a, b, tail, head)));
    if (!label) return;
    const w = textWidth(label, 10) + 10, p = place((a.x + b.x) / 2, (a.y + b.y) / 2, w);
    // Labels go on top of all the lines.
    chips.push(v("g", { ...attrs, class: cls }, ...tip, v("rect", { x: f(p.x - w / 2), y: p.y - 7, width: f(w), height: 14, rx: 3, class: "wte-chip" }), v("text", { x: p.x, y: p.y + 3.5, class: "wte-label" }, label)));
  };
  for (const r of m.rels) {
    const bad = r.type !== "delay" && margin(m, r) < 0;
    const cls = `wte-rel wte-${r.type}${bad ? " wte-bad" : ""}${sel?.type === "rel" && sel.id === r.id ? " wte-on" : ""}`;
    // A check is about the worst case: the latest moment of the first edge.
    arrow(point(r.from, r.type !== "delay"), point(r.to), relLabel(m, r), relTitle(m, r), cls, { "data-rel": r.id }, r.type !== "delay", true);
  }
  for (const e of Array.isArray(m.doc.edge) ? m.doc.edge : []) {
    if (typeof e !== "string") continue;
    const [from, to] = ends(e), a = point(from), b = point(to), [shape, ...words] = e.trim().split(/\s+/);
    if (!a || !b || m.rels.some((r) => r.from === from && r.to === to)) continue;
    arrow(a, b, words.join(" "), "", "wte-rel wte-note", {}, shape.includes("<"), shape.includes(">"));
  }
  for (const n of m.nodes) if (/[a-z]/.test(n.name) && !m.rels.some((r) => r.from === n.name || r.to === n.name)) {
    const p = point(n.name);
    body.push(v("text", { x: p.x + 3, y: p.y - 6, class: "wte-node" }, n.name));
  }
  body.push(...chips);
  const mark = (a: Anchor, cls: string) => {
    const i = index.get(a.lane)!, x = X(anchorTime(m, a));
    body.push(v("line", { x1: x, x2: x, y1: Y(i) + 1, y2: Y(i) + ROW - 1, class: cls }));
  };
  if (sel?.type === "edge") mark(sel.a, "wte-edge-sel");
  if (o.hover) mark(o.hover, "wte-edge-hover");
  if (o.pick) mark(o.pick, "wte-edge-pick");
  if (o.drop !== null && o.drop !== undefined) names.push(v("line", { x1: 0, x2: L.left, y1: Y(o.drop), y2: Y(o.drop), class: "wte-drop" }));
  return { L, defs, ruler, names, body };
}

const tick = (t: number) => String(Math.round(t * 100) / 100);
const unit = (m: Model, L: Layout) => v("text", { x: L.left - 10, y: L.top - 8, class: "wte-unit" }, m.unit);
const svg = (x: number, y: number, w: number, h: number, attrs: VNode["attrs"], ...kids: VNode[]) =>
  v("svg", { xmlns: "http://www.w3.org/2000/svg", width: f(w), height: f(h), viewBox: `${f(x)} ${f(y)} ${f(w)} ${f(h)}`, class: "wte-svg", ...attrs }, ...kids);

/** The whole diagram as one self-contained picture. */
export function render(m: Model, o: Options): VNode {
  const { L, defs, ruler, names, body } = drawing(m, o);
  return svg(0, 0, L.width, L.height, { role: "img", "aria-label": summary(m) }, v("style", {}, SVG_CSS), defs, unit(m, L), ...ruler, ...names, ...body);
}

/** The same picture cut in four, so the editor can keep the names and the time axis in view while scrolling. */
export function panes(m: Model, o: Options): Record<"corner" | "ruler" | "names" | "body", VNode> {
  const { L, defs, ruler, names, body } = drawing(m, o), left = L.left - PAD, w = L.width - left, h = L.height - L.top;
  return {
    corner: svg(0, 0, left, L.top, {}, unit(m, L)),
    ruler: svg(left, 0, w, L.top, {}, ...ruler),
    names: svg(0, L.top, left, h, {}, ...names),
    body: svg(left, L.top, w, h, {}, defs, ...body),
  };
}

export function summary(m: Model): string {
  const checks = m.rels.filter((r) => r.type !== "delay"), failed = checks.filter((r) => margin(m, r) < 0).length;
  const lanes = m.lanes.filter((l) => l.wave).map((l) => text(l.raw.name)).join(", ");
  return `Timing diagram${text(m.doc.head?.text) ? ` "${text(m.doc.head.text)}"` : ""}: ${lanes}.${checks.length ? ` ${checks.length - failed} of ${checks.length} timing checks pass.` : ""}`;
}

const signed = (n: number) => (n < 0 ? `−${-n}` : `+${n}`);
/** Checks read "name, required time, pass or fail, margin". */
export function relLabel(m: Model, r: Rel): string {
  if (r.type === "delay") return `${r.name} ${r.min === r.max ? r.min : `${r.min}..${r.max}`}`.trim();
  const g = margin(m, r);
  return `${r.name} ${r.min} ${g < 0 ? "✗" : "✓"} ${signed(g)}`.trim();
}
export function relTitle(m: Model, r: Rel): string {
  if (r.type === "delay") return `Delay ${r.name}: ${r.min} to ${r.max} ${m.unit}`;
  return `${r.type === "setup" ? "Setup" : "Hold"} ${r.name}: needs ${r.min} ${m.unit}, has ${minSeparation(m, r.from, r.to)} ${m.unit}, margin ${signed(margin(m, r))} ${m.unit}`;
}

type Place = (x: number, y: number, w: number) => { x: number; y: number };
/** Labels sit only between lanes, so they never cover an edge; crowded ones slide sideways. */
function labelPlacer(rows: number[], left: number): Place {
  const taken: { x: number; y: number; w: number }[] = [];
  return (home, mid, w) => {
    const near = [...rows].sort((p, q) => Math.abs(p - mid) - Math.abs(q - mid)).slice(0, 3);
    const spots = near.flatMap((y) => Array.from({ length: 31 }, (_, i) => ({ x: f(home + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 8), y })));
    const free = (p: { x: number; y: number }) => p.x - w / 2 > left && !taken.some((k) => k.y === p.y && Math.abs(k.x - p.x) < (k.w + w) / 2 + 2);
    const at = spots.find(free) ?? spots[0] ?? { x: home, y: mid };
    taken.push({ ...at, w });
    return at;
  };
}

interface Point { x: number; y: number }
/** Same lane: a line above the waveform. Different lanes: an S-curve between them. */
function curve(a: Point, b: Point, tail: boolean, head: boolean): VNode[] {
  const flat = Math.abs(a.y - b.y) < 1, up = flat ? 15 : 0, dx = (b.x - a.x) / 2, y1 = a.y - up, y2 = b.y - up, steep = !flat && Math.abs(dx) < 4;
  const d = flat ? `M${a.x},${y1}L${b.x},${y2}` : `M${a.x},${a.y}C${f(a.x + dx)},${a.y} ${f(b.x - dx)},${b.y} ${b.x},${b.y}`;
  const tip = (x: number, y: number, s: number) => (steep ? `M${x},${y}l-3.5,${-7 * s}h7z` : `M${x},${y}l${-7 * s},-3.5v7z`);
  const s = Math.sign(steep ? b.y - a.y : b.x - a.x) || 1;
  return [
    v("path", { d, class: "wte-hit" }), v("path", { d, class: "wte-line" }),
    tail ? v("path", { d: tip(a.x, y1, -s), class: "wte-dot" }) : v("circle", { cx: a.x, cy: y1, r: 2.5, class: "wte-dot" }),
    ...(head ? [v("path", { d: tip(b.x, y2, s), class: "wte-dot" })] : []),
  ];
}

type Kind = "low" | "high" | "mid" | "band";
interface Piece { t: number; kind: Kind; cls: string; label?: string; arrow?: number; notch?: boolean }

function pieces(m: Model, l: Lane): Piece[] {
  const out: Piece[] = [];
  const state = (s: Seg, t: number, e: number) => {
    if (isClock(s.state)) {
      const first = s.state.toLowerCase() === "p", arrows = s.state !== s.state.toLowerCase(), u = s.late - s.t;
      for (let i = 0; ; i++) {
        const high = (i % 2 === 0) === first, at = s.t + halfTime(m, l, s.state, i);
        if (at >= e - EPS) break;
        // A clock started by a delay is uncertain at every one of its edges.
        if (u > EPS) out.push({ t: at, kind: "band", cls: "wte-unc" });
        if (at + u >= Math.min(e, s.t + halfTime(m, l, s.state, i + 1)) - EPS) continue;
        out.push({ t: at + u, kind: high ? "high" : "low", cls: "", arrow: arrows && i % 2 === 0 ? (high ? 1 : -1) : 0 });
      }
    } else if (isBus(s.state)) out.push({ t, kind: "band", cls: `wte-bus wte-c${s.state === "=" ? 2 : s.state}`, label: text(s.label) });
    else if (s.state === "x") out.push({ t, kind: "band", cls: "wte-x" });
    else {
      const k = s.state.toLowerCase();
      out.push({ t, kind: k === "z" ? "mid" : k === "1" || k === "h" || k === "u" ? "high" : "low", cls: k === "u" || k === "d" || k === "z" ? "wte-weak" : "", arrow: s.state === "H" ? 1 : s.state === "L" ? -1 : 0, notch: /[01]/.test(s.state) && l.segs[l.segs.indexOf(s) - 1]?.state === s.state });
    }
  };
  for (const s of l.segs) {
    const e = segEnd(m, l, s), late = Math.min(s.late, e);
    // Between its earliest and latest time a delayed edge is shown as changing.
    if (isClock(s.state)) { state(s, s.t, e); continue; }
    if (late > s.t + EPS) out.push({ t: s.t, kind: "band", cls: "wte-unc" });
    if (late < e - EPS) state(s, late, e);
  }
  return out;
}

/** One lane. Everything with the same look goes into one path, so long diagrams stay light. */
function wave(m: Model, l: Lane, X: (t: number) => number, y: number, o: Options): VNode[] {
  const list = pieces(m, l), end = laneEnd(m, l), top = y + 9, bot = y + 29, mid = y + 19;
  const level = (k: Kind) => (k === "high" ? top : k === "low" ? bot : mid);
  const fills = new Map<string, string>(), lines = { "wte-wave": "", "wte-wave wte-weak": "" }, labels: VNode[] = [];
  let arrows = "";
  const x = list.map((p) => X(p.t)).concat(X(end));
  /** Half the width of the slope at piece i; short pieces get steeper edges. */
  const slope = (i: number) => Math.min(SLOPE / 2, (x[i + 1] - x[i]) / 2, i > 0 ? (x[i] - x[i - 1]) / 2 : SLOPE / 2);
  list.forEach((p, i) => {
    const prev = list[i - 1], next = list[i + 1], x0 = x[i], x1 = x[i + 1];
    const s0 = prev ? slope(i) : 0, s1 = next ? slope(i + 1) : 0, a = f(x0 - s0), b = f(x0 + s0), c = f(x1 - s1), e = f(x1 + s1);
    const weak = p.cls === "wte-weak" ? "wte-wave wte-weak" : "wte-wave";
    if (p.kind === "band") {
      const tipL = !prev ? "" : prev.kind === "band" ? `${x0},${mid}L` : `${a},${level(prev.kind)}L`;
      const tipR = !next ? "" : next.kind === "band" ? `L${x1},${mid}` : `L${e},${level(next.kind)}`;
      const upper = `${tipL}${b},${top}L${c},${top}${tipR}`, lower = `${tipL}${b},${bot}L${c},${bot}${tipR}`;
      const area = `M${upper}L${lower.split("L").reverse().join("L")}z`;
      fills.set(p.cls, (fills.get(p.cls) ?? "") + area);
      lines["wte-wave"] += `M${upper}M${lower}`;
      if (p.label && x1 - x0 > 10) {
        const short = shorten(p.label, x1 - x0 - 6, 11);
        labels.push(v("text", { x: f((x0 + x1) / 2), y: mid + 4, class: "wte-data" }, ...(short === p.label ? [] : [v("title", {}, p.label)]), short));
      }
    } else {
      const yy = level(p.kind);
      if (prev && prev.kind !== "band") lines["wte-wave"] += `M${a},${level(prev.kind)}${p.notch ? `L${x0},${mid}` : ""}L${b},${yy}`;
      lines[weak] += `M${b},${yy}H${c}`;
      if (p.arrow) arrows += `M${x0},${mid - 4 * p.arrow}l-3.5,${7 * p.arrow}h7z`;
    }
  });
  const out: VNode[] = [];
  for (const [cls, d] of fills) {
    out.push(v("path", { d, class: `wte-fill ${cls}` }));
    if (cls === "wte-x") out.push(v("path", { d, fill: `url(#${o.id}-x)` }));
  }
  for (const [cls, d] of Object.entries(lines)) if (d) out.push(v("path", { d, class: cls }));
  if (arrows) out.push(v("path", { d: arrows, class: "wte-arrow" }));
  if (l.gaps.length) {
    const d = l.gaps.map((g) => { const q = X(base(m, l) + (g + 0.5) * cycle(m, l)); return `M${f(q - 6)},${mid + 15}C${f(q + 2)},${mid + 15} ${f(q - 6)},${mid - 15} ${f(q + 2)},${mid - 15}h5C${f(q - 1)},${mid - 15} ${f(q + 7)},${mid + 15} ${f(q - 1)},${mid + 15}z`; }).join("");
    labels.push(v("path", { d, class: "wte-gap" }));
  }
  return [...out, ...labels];
}

export function describe(m: Model, name: string): string {
  const n = nodeOf(m, name);
  return `${text(laneOf(m, n.lane).raw.name)} @ ${nodeTime(m, n)}`;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
export function toString(n: VNode | string): string {
  if (typeof n === "string") return esc(n);
  return `<${n.tag}${Object.entries(n.attrs).map(([k, x]) => ` ${k}="${esc(String(x))}"`).join("")}>${n.kids.map(toString).join("")}</${n.tag}>`;
}
export function toDom(n: VNode, doc: Document): SVGElement {
  const e = doc.createElementNS("http://www.w3.org/2000/svg", n.tag);
  for (const [k, x] of Object.entries(n.attrs)) e.setAttribute(k, String(x));
  for (const c of n.kids) e.append(typeof c === "string" ? doc.createTextNode(c) : toDom(c, doc));
  return e;
}
