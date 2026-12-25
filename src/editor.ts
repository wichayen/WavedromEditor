import {
  LaneKind, addLane, addRel, addVar, cycleStep, deleteTime, duplicateLane, fillSequence, groupLane, insertTime, moveEdge, moveLane,
  paint, removeEdge, removeLane, removeRow, renameGroup, renameRow, sequence, setCell, setDuty, setLabel, setLength, setOffset, setPeriod,
  setSlot, setState, spanOf, ungroup,
} from "./edit";
import { evaluatePlain } from "./expr";
import {
  Anchor, EPS, Lane, Model, RelType, Row, anchorTime, base, cycle, duration, edges, groups, hasClock, hasComments, isBus, isClock, laneEnd,
  laneOf, parse, parseSource, round, segAt, serialize, text,
} from "./model";
import { PAD, ROW, Selection, describe, layout, panes, toDom } from "./render";
import { UNSETTLED, leader, margin, solve } from "./solve";
import { SVG_CSS } from "./svg-style";
import { h, morph } from "./ui";

export interface MenuItem { label: string; run: () => void; disabled?: boolean }
/** What the surrounding application offers. Everything is optional. */
export interface Host {
  menu?(e: MouseEvent, items: (MenuItem | null)[]): void;
  /** Plain WaveDrom picture, for source which the timing editor cannot show. */
  preview?(source: string): HTMLElement;
  templates?: Record<string, string>;
}

type Tool = "select" | RelType | `paint:${string}`;
/** The model, the text it stands for, and why that text cannot be drawn, if so. */
interface State { m: Model; src: string; fault: string }
interface Hit { region: "corner" | "ruler" | "names" | "body"; lane: Lane | null; row: number; t: number; edge: Anchor | null }
type Drag = { x: number; y: number; moved: boolean } & (
  | { kind: "edge"; a: Anchor; grab: number; ripple: boolean }
  | { kind: "cells"; lane: number; from: number; to: number; free: boolean }
  | { kind: "time"; from: number; to: number }
  | { kind: "lane"; lane: number; drop: number }
  | { kind: "link"; a: Anchor });

const STATES: [string, string, string][] = [
  ["0", "Low", "Low level (0)"], ["1", "High", "High level (1)"], ["z", "Z", "High impedance (Z)"], ["x", "X", "Unknown or don't care (X)"], ["=", "Bus", "Bus value (B)"],
];
const ALL_STATES: Record<string, string> = {
  "0": "Low", "1": "High", l: "Low (sharp)", h: "High (sharp)", L: "Low + arrow", H: "High + arrow", d: "Pull-down", u: "Pull-up", z: "High-Z", x: "Unknown",
  "=": "Bus", "3": "Bus (yellow)", "4": "Bus (orange)", "5": "Bus (blue)", "6": "Bus (cyan)", "7": "Bus (green)", "8": "Bus (purple)", "9": "Bus (pink)", "2": "Bus (white)",
  p: "Clock ↑", n: "Clock ↓", P: "Clock ↑ + arrow", N: "Clock ↓ + arrow",
};
const LANES: [LaneKind, string][] = [["clock", "+ Clock"], ["signal", "+ Signal"], ["bus", "+ Bus"], ["spacer", "+ Spacer"]];
// Physical keys, so they also work while a Thai or other keyboard layout is active.
const STATE_KEYS: Record<string, string> = { Digit0: "0", Numpad0: "0", Digit1: "1", Numpad1: "1", KeyZ: "z", KeyX: "x", KeyB: "=" };
const TOOL_KEYS: Record<string, Tool> = { KeyV: "select", KeyD: "delay", KeyS: "setup", KeyH: "hold" };
const EMPTY = "{ signal: [] }";
let serial = 0;

const clone = (m: Model) => structuredClone(m);
function load(src: string): State {
  try {
    const m = parse(src);
    solve(m);
    return { m, src, fault: "" };
  } catch (e) { return { m: parse(EMPTY), src, fault: (e as Error).message }; }
}

/** The diagram editor. Knows nothing about Obsidian: it takes WaveJSON and gives WaveJSON back. */
export class TimingEditor {
  private s: State;
  private saved: string;
  private undo: State[] = [];
  private redo: State[] = [];
  private tool: Tool = "select";
  private sel: Selection = null;
  private pick: Anchor | null = null;
  private hover: Anchor | null = null;
  private drag: Drag | null = null;
  /** The model as it would be if the current drag ended here. */
  private live: Model | null = null;
  private zoom = 1;
  private message = "";
  private showCode = false;
  private lastClick = { at: -1e9, x: 0, y: 0 };
  private timer = 0;
  private closeInline: ((commit: boolean) => void) | null = null;
  private readonly id = `wte-e${++serial}`;
  private readonly doc: Document;
  private readonly bar: HTMLElement;
  private readonly canvas: HTMLElement;
  private readonly sheet: HTMLElement;
  private readonly pane: Record<"corner" | "ruler" | "names" | "body", HTMLElement>;
  private readonly plain: HTMLElement;
  private readonly guide: HTMLElement;
  private readonly side: HTMLElement;
  private readonly code: HTMLTextAreaElement;
  private readonly status: HTMLElement;
  private readonly readout: HTMLElement;
  private readonly table: HTMLElement;

  constructor(private readonly root: HTMLElement, source: string, private readonly host: Host = {}) {
    this.doc = root.ownerDocument;
    this.s = load(source);
    this.saved = source;
    this.showCode = !!this.s.fault;
    const div = (cls: string, ...kids: Node[]) => h(this.doc, "div", { class: cls }, ...kids);
    root.classList.add("wte-editor");
    root.tabIndex = -1;
    this.pane = { corner: div("wte-corner"), ruler: div("wte-ruler"), names: div("wte-names"), body: div("wte-body") };
    this.guide = div("wte-guide");
    this.sheet = div("wte-sheet", this.pane.corner, this.pane.ruler, this.pane.names, this.pane.body, this.guide, h(this.doc, "style", {}, SVG_CSS));
    this.plain = div("wte-plain");
    this.canvas = div("wte-canvas", this.sheet, this.plain);
    this.side = div("wte-side");
    this.code = h(this.doc, "textarea", { class: "wte-code", spellcheck: "false", "aria-label": "WaveJSON code" });
    this.status = h(this.doc, "span", { "aria-live": "polite" });
    this.readout = h(this.doc, "span", { class: "wte-readout" });
    this.bar = div("wte-bar");
    this.table = div("wte-table");
    root.append(this.bar, div("wte-main", this.canvas, this.code, this.side), div("wte-status", this.status, this.readout), this.table);
    const on = <K extends keyof HTMLElementEventMap>(type: K, fn: (e: HTMLElementEventMap[K]) => void, opt?: AddEventListenerOptions) => this.canvas.addEventListener(type, fn, opt);
    on("pointerdown", (e) => this.down(e));
    on("pointermove", (e) => this.move(e));
    on("pointerup", (e) => {
      if (e.button !== 0 || (!this.drag && (e.target as Element).closest?.(".wte-inline"))) return;
      const moved = this.drag?.moved;
      this.up(e);
      if (!moved) this.click(e);
    });
    on("pointercancel", () => this.cancelDrag());
    on("pointerleave", () => { this.guide.style.display = "none"; if (!this.drag) this.readout.textContent = ""; });
    on("contextmenu", (e) => this.menu(e));
    on("wheel", (e) => { if (e.ctrlKey || e.metaKey) { e.preventDefault(); this.zoomTo(this.zoom * Math.exp(-e.deltaY / 400), e.clientX); } }, { passive: false });
    root.addEventListener("keydown", (e) => this.key(e));
    this.code.addEventListener("input", () => { window.clearTimeout(this.timer); this.timer = window.setTimeout(() => this.readCode(), 300); });
    this.code.addEventListener("blur", () => { this.readCode(); this.code.value = this.s.src; });
    this.draw();
  }

  /** The source: the author's own text until the diagram itself is changed. Call commit() first. */
  get value(): string { return this.s.src; }
  get dirty(): boolean { return this.s.src !== this.saved || (this.code.value !== this.s.src && this.doc.activeElement === this.code); }
  markSaved(value: string): void { this.saved = value; }

  /** Take over whatever is still being typed. Throws when the code could not be saved as a diagram. */
  commit(): void {
    this.closeInline?.(true);
    const at = this.doc.activeElement as HTMLElement | null;
    if (at === this.code) this.readCode();
    else if (at && this.root.contains(at) && at.matches("input,select")) {
      this.message = "";
      at.blur();
      this.root.focus({ preventScroll: true });
      if (this.message) throw new Error(this.message);
    }
    try { parseSource(this.s.src); } catch (e) { throw new Error(`The code has an error: ${(e as Error).message}`); }
  }
  /** Handle Escape. False when there was nothing left to cancel. */
  escape(): boolean {
    if (this.closeInline) { this.closeInline(false); return true; }
    const at = this.doc.activeElement as HTMLInputElement | null;
    if (at && at !== this.root && this.root.contains(at) && at.matches("input,select,textarea")) {
      if (at.tagName === "INPUT") { at.onchange = null; at.value = at.defaultValue; }
      this.root.focus({ preventScroll: true });
      this.draw();
      return true;
    }
    if (this.drag) { this.cancelDrag(); return true; }
    if (this.tool === "select" && !this.sel) return false;
    this.use("select"); this.sel = null;
    this.draw();
    return true;
  }
  destroy(): void { window.clearTimeout(this.timer); }

  /** Show the whole length, without making a short diagram huge. */
  fit(): void {
    const room = this.canvas.clientWidth - layout(this.m, 1).left - 30;
    if (room > 50) this.zoomTo(Math.min(2, room / ((duration(this.m) / this.m.slot) * 48)));
  }
  private zoomTo(zoom: number, clientX?: number): void {
    const old = this.px(), r = this.pane.body.getBoundingClientRect();
    const t = ((clientX ?? this.canvas.getBoundingClientRect().left) - r.left - PAD) / old;
    this.zoom = Math.min(20, Math.max(0.02, zoom));
    this.draw();
    if (clientX !== undefined) this.canvas.scrollLeft += t * (this.px() - old);
  }

  /* ---------- editing ---------- */

  private get m(): Model { return this.s.m; }

  /** Run one undoable change. A change which fails leaves everything as it was. */
  private edit(fn: (m: Model) => void, removes = false): boolean {
    if (this.s.fault) return false;
    const { m: old, src } = this.s, m = clone(old), was = { sel: this.sel, tool: this.tool };
    this.message = ""; this.pick = null;
    let ok = true;
    try {
      fn(m);
      solve(m);
      if (m.issues[0] === UNSETTLED && old.issues[0] !== UNSETTLED) throw new Error(UNSETTLED);
      const next = serialize(m);
      if (next !== serialize(old)) {
        this.push();
        this.s = { m, src: next, fault: "" };
        const lost = old.rels.filter((r) => !m.rels.some((x) => x.id === r.id)).map((r) => r.name);
        if (lost.length && !removes) this.message = `${lost.join(", ")} went with the edge it was on. Ctrl+Z brings it back.`;
        else if (hasComments(src)) this.message = "Comments in the code are not kept when the diagram is edited with the mouse. Ctrl+Z brings them back.";
      } else this.s = { ...this.s, m };
    } catch (e) {
      ok = false;
      this.sel = was.sel; this.tool = was.tool;
      this.message = (e as Error).message;
    }
    this.draw();
    return ok;
  }
  private push(): void {
    this.undo.push(this.s);
    if (this.undo.length > 100) this.undo.shift();
    this.redo = [];
  }
  private step(from: State[], to: State[]): void {
    const next = from.pop();
    if (!next || this.drag) { if (next) from.push(next); return; }
    to.push(this.s);
    // Ids are never used twice, or the selection could end up on something else.
    next.m.nextId = Math.max(next.m.nextId, this.m.nextId);
    this.s = next; this.message = ""; this.pick = null; this.hover = null;
    this.draw();
  }
  private readCode(): void {
    window.clearTimeout(this.timer);
    const src = this.code.value;
    if (src === this.s.src) return;
    this.push();
    this.s = load(src);
    this.sel = null; this.pick = null; this.message = "";
    this.draw();
  }
  private use(tool: Tool): void { this.tool = tool; this.pick = null; this.hover = null; this.message = ""; }
  private select(sel: Selection): void { this.sel = sel; this.draw(); }

  /** A state button or key: set the selected value or cells, or else become the drawing tool. */
  private applyState(state: string): void {
    const s = this.sel;
    if (this.tool !== "select" || !s || (s.type !== "seg" && s.type !== "range") || (s.type === "range" && s.lane === null)) { this.use(`paint:${state}`); this.draw(); return; }
    const lane = s.lane as number;
    if (s.type === "range") { this.paintCells(lane, s.t1, s.t2, state); return; }
    this.changeState(lane, s.seg, state);
    if (state === "=") this.editLabel(lane, s.seg);
  }
  private changeState(lane: number, seg: number, state: string): void {
    this.edit((m) => {
      const l = laneOf(m, lane), old = l.segs.find((x) => x.id === seg)!.state, [t1, t2] = spanOf(m, l, seg);
      // Leaving or entering clock mode changes which edges there are; drawing takes care of that.
      if (isClock(state) !== isClock(old)) { const now = paint(m, lane, t1, t2, state); if (now) this.sel = { type: "seg", lane, seg: now.id }; }
      else setState(m, lane, seg, state);
    });
  }
  private paintCells(lane: number, t1: number, t2: number, state: string): void {
    const ok = this.edit((m) => { const s = paint(m, lane, t1, t2, state); if (s) this.sel = { type: "seg", lane, seg: s.id }; });
    if (ok && isBus(state) && this.sel?.type === "seg") this.editLabel(lane, this.sel.seg);
  }
  private remove(): void {
    const s = this.sel;
    if (!s) return;
    if (s.type === "range" && s.lane === null) return this.cutTime(s.t1, s.t2);
    this.edit((m) => {
      if (s.type === "edge") removeEdge(m, s.a);
      else if (s.type === "rel") removeRow(m, s.id);
      else if (s.type === "lane") removeLane(m, s.lane);
      else if (s.type === "group") ungroup(m, s.index);
      else if (s.type === "range") paint(m, s.lane!, s.t1, s.t2, "x");
      else paint(m, s.lane, ...spanOf(m, laneOf(m, s.lane), s.seg), "x");
    }, s.type === "rel");
  }
  private cutTime(t1: number, t2: number): void { if (this.edit((m) => deleteTime(m, t1, t2))) this.select(null); }
  private addLane(kind: LaneKind, after?: number): void {
    if (this.edit((m) => { this.sel = { type: "lane", lane: addLane(m, kind, after).id }; }) && kind !== "spacer" && this.sel?.type === "lane") this.editName(this.sel.lane);
  }
  private time(v: string): number { return evaluatePlain(v, this.m.unit); }

  /* ---------- typing in place ---------- */

  /** A text field right on the diagram. Enter or clicking elsewhere keeps the text, Escape drops it, Tab goes on. */
  private inline(x: number, row: number, width: number, value: string, keep: (v: string, whole: boolean) => void, next?: (back: boolean) => void, hint?: (v: string) => string): void {
    this.closeInline?.(true);
    const input = h(this.doc, "input", { type: "text", class: "wte-inline", value });
    input.style.cssText = `left:${x}px;top:${this.pane.ruler.offsetHeight + row * ROW + 5}px;width:${Math.max(70, width)}px`;
    let open = true, whole = false;
    const close = (commit: boolean) => {
      if (!open) return;
      open = false; this.closeInline = null;
      input.remove();
      this.root.focus({ preventScroll: true });
      if (commit && input.value !== value) keep(input.value, whole); else this.draw();
    };
    this.closeInline = close;
    input.addEventListener("blur", () => close(true));
    input.addEventListener("input", () => { this.status.textContent = hint?.(input.value) || "Enter keeps the text, Esc drops it, Tab goes to the next one"; });
    input.addEventListener("keydown", (e) => {
      if (e.isComposing) return;
      if (e.key === "Enter") { e.preventDefault(); whole = e.shiftKey; close(true); }
      else if (e.key === "Tab") { e.preventDefault(); close(true); next?.(e.shiftKey); }
      else return;
      e.stopPropagation();
    });
    this.sheet.append(input);
    input.focus();
    input.select();
  }
  private editLabel(lane: number, seg: number): void {
    const l = this.m.lanes.find((x) => x.id === lane), s = l?.segs.find((x) => x.id === seg);
    if (!l || !s || !isBus(s.state)) return;
    this.select({ type: "seg", lane, seg });
    const [t1, t2] = spanOf(this.m, l, seg), clock = this.m.lanes.find((x) => hasClock(x)), step = Math.max(cycle(this.m, l), clock ? cycle(this.m, clock) : 0);
    const many = (v: string) => (t2 - t1 > step + EPS ? sequence(v) : null);
    this.inline(this.pane.names.offsetWidth + PAD + t1 * this.px(), this.m.lanes.indexOf(l), Math.min(240, (t2 - t1) * this.px()), text(s.label),
      (v, whole) => this.edit((m) => {
        const list = whole ? null : many(v);
        if (list) fillSequence(m, lane, t1, t2, step, list); else setLabel(m, lane, seg, v);
      }),
      (back) => {
        const now = this.m.lanes.find((x) => x.id === lane)?.segs ?? [], i = now.findIndex((x) => x.id === seg);
        const to = back ? now.slice(0, i).reverse().find((x) => isBus(x.state)) : now.slice(i + 1).find((x) => isBus(x.state));
        if (to) this.editLabel(lane, to.id);
      },
      (v) => { const list = many(v); return list ? `Enter: one value per cycle (${list.slice(0, 3).join(", ")}, …). Shift+Enter: one value with this label` : ""; });
  }
  private editName(lane: number): void {
    const l = this.m.lanes.find((x) => x.id === lane);
    if (!l) return;
    this.select({ type: "lane", lane });
    const L = layout(this.m, this.px()), i = this.m.lanes.indexOf(l);
    this.inline(this.canvas.scrollLeft + L.indent + 4, i, L.left - L.indent - 16, text(l.raw.name), (v) => this.edit((m) => { laneOf(m, lane).raw.name = v; }), (back) => {
      const to = back ? this.m.lanes.slice(0, i).reverse().find((x) => x.wave) : this.m.lanes.slice(i + 1).find((x) => x.wave);
      if (to) this.editName(to.id);
    });
  }
  private editGroup(index: number): void {
    const g = groups(this.m)[index];
    if (!g) return;
    this.select({ type: "group", index });
    this.inline(this.canvas.scrollLeft + g.depth * 20 + 2, (g.first + g.last) / 2, 130, text(g.name), (v) => this.edit((m) => renameGroup(m, index, v)));
  }

  /* ---------- pointer ---------- */

  private px(): number { return (this.zoom * 48) / this.m.slot; }
  private snap(t: number): number { return round(Math.round(t / this.m.snap) * this.m.snap); }
  private canMove(a: Anchor): boolean { return a.half === 0 && laneOf(this.m, a.lane).segs[0].id !== a.seg; }

  private locate(e: MouseEvent): Hit | null {
    if (this.s.fault) return null;
    const body = this.pane.body.getBoundingClientRect(), left = this.pane.names.getBoundingClientRect().right, top = this.pane.ruler.getBoundingClientRect().bottom;
    const row = Math.floor((e.clientY - body.top) / ROW), lane = this.m.lanes[row] ?? null, t = (e.clientX - body.left - PAD) / this.px();
    const region = e.clientY < top ? (e.clientX < left ? "corner" : "ruler") : e.clientX < left ? "names" : "body";
    let edge: Anchor | null = null, best = 7;
    if (lane?.wave && region === "body") for (const c of edges(this.m, lane)) {
      const d = Math.abs(c.t - t) * this.px();
      if (d < best) { best = d; edge = c.a; }
    }
    return { region, lane, row, t, edge };
  }
  /** Whole cells of the lane, or exactly what was dragged over with Alt held. */
  private cells(d: Drag & { kind: "cells" }): { lane: number; t1: number; t2: number } {
    const l = laneOf(this.m, d.lane), P = cycle(this.m, l), lo = Math.min(d.from, d.to), hi = Math.max(d.from, d.to);
    const start = (t: number) => { const s = segAt(l, t), o = isClock(s.state) ? s.t : base(this.m, l); return o + Math.floor((t - o) / P + EPS) * P; };
    const [t1, t2] = d.free && d.moved && !hasClock(l) ? [this.snap(lo), this.snap(hi)] : [start(lo), start(hi) + P];
    return { lane: d.lane, t1: round(Math.max(t1, l.segs[0].t)), t2: round(Math.min(t2, laneEnd(this.m, l))) };
  }
  private timeRange(from: number, to: number): { t1: number; t2: number } {
    const step = cycleStep(this.m), end = duration(this.m), t1 = Math.max(0, Math.floor(Math.min(from, to) / step + EPS) * step);
    return { t1: round(Math.min(t1, end - step)), t2: round(Math.min(end, Math.max(t1 + step, Math.ceil(Math.max(from, to) / step - EPS) * step))) };
  }

  private down(e: PointerEvent): void {
    if (e.button !== 0 || this.drag || (e.target as Element).closest?.(".wte-inline")) return;
    // Moving the focus first keeps what was being typed.
    this.message = "";
    this.closeInline?.(true);
    this.root.focus({ preventScroll: true });
    const hit = this.locate(e), el = e.target as Element;
    if (!hit) return;
    // On the scrollbars the browser does its own dragging.
    const r = this.canvas.getBoundingClientRect();
    if (e.clientX - r.left > this.canvas.clientWidth || e.clientY - r.top > this.canvas.clientHeight) return;
    e.preventDefault();
    const start = (d: Drag) => { this.drag = d; try { this.canvas.setPointerCapture(e.pointerId); } catch { /* the pointer is already up */ } };
    const at = { x: e.clientX, y: e.clientY, moved: false }, l = hit.lane;
    if (hit.region === "corner") return this.select(null);
    if (hit.region === "ruler") { this.sel = null; start({ ...at, kind: "time", from: hit.t, to: hit.t }); return this.draw(); }
    if (hit.region === "names") {
      const group = el.closest?.("[data-group]");
      if (group) return this.select({ type: "group", index: Number(group.getAttribute("data-group")) });
      if (!l) return this.select(null);
      start({ ...at, kind: "lane", lane: l.id, drop: -1 });
      return this.select({ type: "lane", lane: l.id });
    }
    const rel = el.closest?.("[data-rel]");
    if (this.tool === "select" && rel && (!hit.edge || el.matches("text,.wte-chip"))) return this.select({ type: "rel", id: Number(rel.getAttribute("data-rel")) });
    if (!l) return this.select(null);
    if (!l.wave) return this.select({ type: "lane", lane: l.id });
    if (this.tool === "select" && hit.edge) {
      const a = hit.edge;
      if (this.canMove(a)) start({ ...at, kind: "edge", a, grab: hit.t - anchorTime(this.m, a), ripple: e.shiftKey });
      return this.select({ type: "edge", a });
    }
    if (this.tool === "select" || this.tool.startsWith("paint:")) {
      start({ ...at, kind: "cells", lane: l.id, from: hit.t, to: hit.t, free: e.altKey });
      if (this.tool === "select") this.sel = { type: "seg", lane: l.id, seg: segAt(l, hit.t).id };
      return this.draw();
    }
    if (!hit.edge) { this.message = "Click closer to an edge"; return this.draw(); }
    if (this.pick) return this.link(this.pick, hit.edge);
    this.pick = hit.edge;
    start({ ...at, kind: "link", a: hit.edge });
    this.draw();
  }
  private link(a: Anchor, b: Anchor): void {
    const type = this.tool as RelType;
    if (!this.edit((m) => { this.sel = { type: "rel", id: addRel(m, type, a, b).id }; this.tool = "select"; }) || this.sel?.type !== "rel") return;
    const min = this.table.querySelector<HTMLInputElement>(`[data-key="row${this.sel.id}"] [data-key="min"]`);
    min?.focus();
    min?.select();
  }

  private move(e: PointerEvent): void {
    const hit = this.locate(e), d = this.drag;
    if (!hit) return;
    const u = this.m.unit, box = this.sheet.getBoundingClientRect(), inside = hit.region === "body" || hit.region === "ruler";
    this.guide.style.display = inside ? "block" : "none";
    this.guide.style.transform = `translateX(${e.clientX - box.left}px)`;
    if (!d) {
      const from = this.sel?.type === "edge" ? anchorTime(this.m, this.sel.a) : null;
      this.readout.textContent = inside ? `${this.snap(hit.t)} ${u}${from === null ? "" : `   Δ ${round(this.snap(hit.t) - from)} ${u} from the selected edge`}` : "";
      const linking = this.tool !== "select" && !this.tool.startsWith("paint:"), edge = linking ? hit.edge : null;
      this.canvas.style.cursor = hit.region === "names" ? "pointer" : hit.region === "ruler" ? "col-resize" : this.tool !== "select" ? "crosshair" : hit.edge && this.canMove(hit.edge) ? "ew-resize" : "default";
      if (JSON.stringify(edge) !== JSON.stringify(this.hover)) { this.hover = edge; this.drawCanvas(); }
      return;
    }
    if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 4) return;
    d.moved = true;
    const view = this.canvas.getBoundingClientRect(), left = this.pane.names.getBoundingClientRect().right;
    if (d.kind !== "lane") {
      if (e.clientX > view.right - 24) this.canvas.scrollLeft += 14;
      else if (e.clientX < left + 14) this.canvas.scrollLeft -= 14;
    }
    if (d.kind === "edge") {
      d.ripple = e.shiftKey;
      const m = clone(this.m), was = anchorTime(this.m, d.a);
      moveEdge(m, d.a, this.snap(hit.t - d.grab), d.ripple);
      try { solve(m); this.live = m; } catch (err) { this.message = (err as Error).message; }
      const now = this.live ?? this.m, t = anchorTime(now, d.a), lead = leader(this.m, d.a.seg), rel = now.rels.find((r) => r.id === lead?.rel.id);
      // The delay which moves along, and the one which stops the edge.
      const held = lead?.next && lead.next.t >= t - EPS && this.snap(hit.t - d.grab) < t - EPS ? `   held by ${lead.next.rel.name}` : "";
      this.readout.textContent = `${t} ${u}   Δ ${round(t - was)} ${u}${rel ? `   ${rel.name} ${rel.min} … ${rel.max} ${u}${held}` : ""}`;
    } else if (d.kind === "cells") {
      d.to = hit.t; d.free = e.altKey;
      const r = this.cells(d);
      if (this.tool === "select") this.sel = { type: "range", ...r };
      this.readout.textContent = `${r.t1} … ${r.t2} ${u}   Δ ${round(r.t2 - r.t1)} ${u}`;
    } else if (d.kind === "time") {
      d.to = hit.t;
      const r = this.timeRange(d.from, d.to);
      this.sel = { type: "range", lane: null, ...r };
      this.readout.textContent = `${r.t1} … ${r.t2} ${u}   Δ ${round(r.t2 - r.t1)} ${u}`;
    } else if (d.kind === "lane") {
      const y = (e.clientY - this.pane.body.getBoundingClientRect().top) / ROW;
      d.drop = Math.min(this.m.lanes.length, Math.max(0, Math.round(y)));
    } else this.hover = hit.edge;
    this.drawCanvas(); this.drawStatus();
    if (d.kind === "edge") this.drawTable();
  }

  private up(e: PointerEvent): void {
    const d = this.drag;
    if (!d) return;
    this.drag = null; this.live = null; this.hover = null;
    const hit = this.locate(e);
    if (d.kind === "edge" && d.moved && hit) { const t = this.snap(hit.t - d.grab); this.edit((m) => moveEdge(m, d.a, t, d.ripple)); }
    else if (d.kind === "cells" && this.tool !== "select") { const r = this.cells(d); this.paintCells(r.lane, r.t1, r.t2, this.tool.slice(6)); }
    else if (d.kind === "lane" && d.moved && d.drop >= 0) {
      const last = d.drop >= this.m.lanes.length, to = this.m.lanes[last ? d.drop - 1 : d.drop];
      this.edit((m) => moveLane(m, d.lane, to.id, last));
    } else if (d.kind === "link" && d.moved && hit?.edge) this.link(d.a, hit.edge);
    else this.draw();
  }
  /** The browser gives no dblclick when the first click redraws what is under the pointer. */
  private click(e: PointerEvent): void {
    const c = this.lastClick, twice = e.timeStamp - c.at < 450 && Math.hypot(e.clientX - c.x, e.clientY - c.y) < 5;
    this.lastClick = { at: twice ? -1e9 : e.timeStamp, x: e.clientX, y: e.clientY };
    if (twice) this.double(e);
  }
  private cancelDrag(): void {
    this.drag = null; this.live = null; this.pick = null;
    if (this.sel?.type === "range") this.sel = null;
    this.draw();
  }

  private double(e: MouseEvent): void {
    const hit = this.locate(e), under = this.doc.elementFromPoint(e.clientX, e.clientY);
    if (!hit || this.tool !== "select" || under?.closest(".wte-inline")) return;
    const group = under?.closest("[data-group]"), rel = under?.closest("[data-rel]");
    if (group) return this.editGroup(Number(group.getAttribute("data-group")));
    if (rel && !hit.edge) { this.table.querySelector<HTMLInputElement>(`[data-key="row${rel.getAttribute("data-rel")}"] [data-key="min"]`)?.focus(); return; }
    const l = hit.lane;
    if (!l) return;
    if (hit.region === "names") return this.editName(l.id);
    if (hit.region !== "body" || !l.wave || hit.edge) return;
    const s = segAt(l, hit.t);
    if (isBus(s.state)) return this.editLabel(l.id, s.id);
    if (!/[01]/.test(s.state)) return;
    // Double-click flips one cell.
    const r = this.cells({ kind: "cells", x: 0, y: 0, moved: false, free: false, lane: l.id, from: hit.t, to: hit.t });
    this.paintCells(l.id, r.t1, r.t2, s.state === "0" ? "1" : "0");
  }

  private menu(e: MouseEvent): void {
    const hit = this.locate(e), el = e.target as Element;
    if (!hit || !this.host.menu || el.closest(".wte-inline")) return;
    e.preventDefault();
    this.root.focus({ preventScroll: true });
    if (this.drag) this.cancelDrag();
    const items: (MenuItem | null)[] = [], add = (label: string, run: () => void, disabled = false) => items.push({ label, run, disabled });
    const group = el.closest("[data-group]"), rel = el.closest("[data-rel]"), l = hit.lane, s = this.sel;
    if (group) {
      const index = Number(group.getAttribute("data-group"));
      this.select({ type: "group", index });
      add("Rename group", () => this.editGroup(index)); add("Ungroup", () => this.remove());
      return this.host.menu(e, items);
    }
    if (rel && hit.region === "body" && !hit.edge) {
      this.select({ type: "rel", id: Number(rel.getAttribute("data-rel")) });
      add("Delete", () => this.remove());
      return this.host.menu(e, items);
    }
    if (l && hit.region === "body" && l.wave) {
      if (hit.edge) {
        const a = hit.edge;
        this.select({ type: "edge", a });
        for (const [type, label] of [["delay", "Delay from this edge…"], ["setup", "Setup from this edge…"], ["hold", "Hold from this edge…"]] as const) add(label, () => { this.use(type); this.pick = a; this.draw(); });
        add("Delete edge", () => this.remove(), a.half > 0 || l.segs[0].id === a.seg);
      } else {
        if (!(s?.type === "range" && s.lane === l.id && hit.t >= s.t1 && hit.t <= s.t2)) this.select({ type: "seg", lane: l.id, seg: segAt(l, hit.t).id });
        this.use("select");
        for (const [c, , title] of STATES) add(title.replace(/ \(.\)$/, ""), () => this.applyState(c));
        const seg = segAt(l, hit.t);
        if (isBus(seg.state)) add("Edit label", () => this.editLabel(l.id, seg.id));
      }
      items.push(null);
    }
    if (hit.region !== "names") {
      const step = cycleStep(this.m), range = s?.type === "range" && s.lane === null ? s : this.timeRange(hit.t, hit.t);
      const by = round(range.t2 - range.t1), u = this.m.unit;
      add(`Insert ${by} ${u} at ${range.t1} ${u}, all lanes`, () => this.edit((m) => insertTime(m, range.t1, Math.max(step, by))));
      add(`Delete ${range.t1} to ${range.t2} ${u}, all lanes`, () => this.cutTime(range.t1, range.t2));
      if (hit.region === "ruler") return this.host.menu(e, items);
      items.push(null);
    }
    if (l) {
      if (hit.region === "names") this.select({ type: "lane", lane: l.id });
      add("Rename lane", () => this.editName(l.id)); add("Duplicate lane", () => this.duplicate(l.id));
      if (hit.region === "names") {
        add("Put in a new group", () => this.group(l.id));
        for (const [kind, label] of LANES) add(`Add ${label.slice(2).toLowerCase()} below`, () => this.addLane(kind, l.id));
      }
      add("Delete lane", () => { this.sel = { type: "lane", lane: l.id }; this.remove(); });
    }
    if (items.length) this.host.menu(e, items);
  }
  private duplicate(lane: number): void { this.edit((m) => { this.sel = { type: "lane", lane: duplicateLane(m, lane).id }; }); }
  private group(lane: number): void {
    if (!this.edit((m) => groupLane(m, lane, "Group"))) return;
    const row = this.m.lanes.findIndex((l) => l.id === lane), all = groups(this.m), depth = Math.max(...all.filter((g) => g.first === row && g.last === row).map((g) => g.depth));
    this.editGroup(all.findIndex((g) => g.first === row && g.depth === depth));
  }

  /* ---------- keyboard ---------- */

  private key(e: KeyboardEvent): void {
    const el = e.target as HTMLInputElement, typing = el.matches("input,select,textarea"), mod = e.ctrlKey || e.metaKey;
    // An untouched field has nothing of its own to undo.
    if (typing && !(mod && (e.code === "KeyZ" || e.code === "KeyY") && el.tagName === "INPUT" && el.value === el.defaultValue && !el.matches(".wte-inline"))) return;
    if (!typing && el !== this.root && (e.key === "Enter" || e.key === " ")) return;
    if (this.drag || !this.command(e, mod)) return;
    e.preventDefault();
    e.stopPropagation();
  }
  private command(e: KeyboardEvent, mod: boolean): boolean {
    const s = this.sel, m = this.m, lane = s && s.type !== "rel" && s.type !== "group" ? (s.type === "edge" ? s.a.lane : s.lane) : null;
    if (mod && e.code === "KeyZ") { if (e.shiftKey) this.step(this.redo, this.undo); else this.step(this.undo, this.redo); return true; }
    if (mod && e.code === "KeyY") { this.step(this.redo, this.undo); return true; }
    if (mod && e.code === "KeyD" && lane !== null) { this.duplicate(lane); return true; }
    if (mod || this.s.fault) return false;
    if (e.key === "Delete" || e.key === "Backspace") { this.remove(); return true; }
    if ((e.key === "Enter" || e.key === "F2") && s) {
      if (s.type === "seg") this.editLabel(s.lane, s.seg); else if (s.type === "lane") this.editName(s.lane); else if (s.type === "group") this.editGroup(s.index); else return false;
      return true;
    }
    const dx = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0, dy = e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0;
    if (dx && s?.type === "edge" && s.a.half === 0) { this.edit((x) => moveEdge(x, s.a, anchorTime(x, s.a) + dx * x.snap * (e.shiftKey ? 10 : 1))); return true; }
    if (dx && s?.type === "seg") {
      const l = laneOf(m, s.lane), to = l.segs[l.segs.findIndex((x) => x.id === s.seg) + dx];
      if (to) this.select({ ...s, seg: to.id });
      return true;
    }
    if (dy && lane !== null && s) {
      const i = m.lanes.findIndex((l) => l.id === lane), to = m.lanes[i + dy];
      if (!to) return true;
      if (s.type === "lane" && e.altKey) this.edit((x) => moveLane(x, lane, to.id, dy > 0));
      else if (s.type === "seg" && to.wave) this.select({ type: "seg", lane: to.id, seg: segAt(to, laneOf(m, lane).segs.find((x) => x.id === s.seg)!.t + EPS).id });
      else this.select({ type: "lane", lane: to.id });
      return true;
    }
    if (e.altKey) return false;
    if (STATE_KEYS[e.code]) { this.applyState(STATE_KEYS[e.code]); return true; }
    if (TOOL_KEYS[e.code]) { this.use(TOOL_KEYS[e.code]); this.draw(); return true; }
    return false;
  }

  /* ---------- drawing ---------- */

  /** Undo and deletes can leave the selection pointing at something which is gone. */
  private checkSelection(): void {
    const s = this.sel, m = this.m;
    if (!s) return;
    const lane = (id: number) => m.lanes.find((l) => l.id === id);
    const ok = s.type === "rel" ? m.rels.some((r) => r.id === s.id) : s.type === "group" ? s.index < groups(m).length
      : s.type === "range" ? (s.lane === null || !!lane(s.lane)) && s.t2 <= duration(m) + EPS
      : s.type === "lane" ? !!lane(s.lane) : s.type === "seg" ? !!lane(s.lane)?.segs.some((x) => x.id === s.seg)
      : !!lane(s.a.lane) && edges(m, lane(s.a.lane)!).some((c) => c.a.seg === s.a.seg && c.a.half === s.a.half);
    if (!ok) this.sel = null;
  }
  private draw(): void {
    this.checkSelection();
    this.drawCanvas(); this.drawStatus(); this.drawBar(); this.drawSide(); this.drawTable();
    this.code.style.display = this.showCode ? "" : "none";
    if (this.doc.activeElement !== this.code) this.code.value = this.s.src;
  }
  private drawCanvas(): void {
    const fault = this.s.fault, d = this.drag;
    this.sheet.style.display = fault ? "none" : "";
    this.plain.style.display = fault ? "" : "none";
    if (fault) {
      this.plain.replaceChildren();
      try { parseSource(this.s.src); if (this.host.preview) this.plain.append(this.host.preview(this.s.src)); } catch { /* the status line says what is wrong */ }
      return;
    }
    const range = d?.kind === "cells" && this.tool !== "select" ? this.cells(d) : null;
    const p = panes(this.live ?? this.m, { px: this.px(), id: this.id, fine: true, selection: this.sel, pick: this.pick, hover: this.hover, range, drop: d?.kind === "lane" && d.moved ? d.drop : null });
    for (const k of ["corner", "ruler", "names", "body"] as const) this.pane[k].replaceChildren(toDom(p[k], this.doc));
  }
  /** Not a timing diagram, but nothing is wrong with it either. */
  private get readable(): boolean { return !!this.s.fault && !!this.plain.firstChild && !this.message; }
  private drawStatus(): void {
    const issue = this.message || (this.s.fault && `Shown as plain WaveDrom: ${this.s.fault}`) || (this.live ?? this.m).issues[0] || "";
    this.status.textContent = issue || this.hint();
    this.status.className = issue && !this.readable ? "wte-error" : "";
  }
  private hint(): string {
    const s = this.sel;
    if (this.tool.startsWith("paint:")) return "Click a cell or drag across several to draw. Alt+drag: off the grid. Esc: back to Select.";
    if (this.tool !== "select") {
      const [a, b] = { delay: ["the edge which causes the change", "the edge it moves"], setup: ["the data edge", "the clock edge"], hold: ["the clock edge", "the data edge"] }[this.tool as RelType];
      return `${this.tool[0].toUpperCase() + this.tool.slice(1)}: ${this.pick ? `now click ${b}` : `click ${a}, then ${b}`}. Esc: cancel.`;
    }
    if (!s) return "Drag an edge to move it, or drag across a lane to select cells. Double-click a name or a value to edit it. Right-click for more.";
    if (s.type === "edge") return "Drag, or ← → to move by one snap step. Shift+drag moves everything after it as well. Del removes the edge.";
    if (s.type === "range" && s.lane === null) return "This time in all lanes: right-click or use the panel to insert or delete it.";
    if (s.type === "seg" || s.type === "range") return "Press 0 1 Z X B or a state button to set it. Enter edits a bus label; D7..D0 fills one value per cycle.";
    if (s.type === "lane") return "Drag the name to move the lane. Enter: rename. Ctrl+D: duplicate. Del: delete.";
    return s.type === "rel" ? "Edit the times in the table below. Formulas such as tCO + 0.5 work too. Del removes it." : "Enter: rename the group. Del: ungroup.";
  }

  private button(label: string, title: string, click: () => void, active?: boolean, disabled = false): HTMLElement {
    return h(this.doc, "button", { type: "button", title, "aria-label": title, click, disabled, class: active ? "wte-active" : "", "aria-pressed": active === undefined ? undefined : String(active) }, label);
  }
  private input(key: string, value: string, change: (v: string) => void, numeric = true, disabled = false): HTMLInputElement {
    const i = h(this.doc, "input", { type: "text", key, value, class: numeric ? "wte-num" : "", disabled, change });
    i.onkeydown = (e) => {
      if (e.key !== "Enter" || e.isComposing) return;
      e.preventDefault(); e.stopPropagation();
      (e.currentTarget as HTMLElement).blur();
      this.root.focus({ preventScroll: true });
    };
    return i;
  }
  private field(label: string, value: string | number, change: (v: string) => void, title = "", numeric = true, disabled = false): HTMLElement {
    return h(this.doc, "label", { class: "wte-field", key: label, title }, h(this.doc, "span", {}, label), this.input("v", String(value), change, numeric, disabled));
  }

  private drawBar(): void {
    const off = !!this.s.fault, d = this.doc, sep = () => h(d, "span", { class: "wte-sep" });
    const tool = (t: Tool, label: string, title: string) => this.button(label, title, () => { this.use(t); this.draw(); }, this.tool === t, off);
    const s = this.sel, after = s?.type === "lane" || s?.type === "seg" ? s.lane : undefined;
    morph(this.bar, h(d, "div", { class: "wte-bar" },
      tool("select", "Select", "Select and move (V or Esc)"), sep(),
      ...STATES.map(([c, label, title]) => this.button(label, `${title}: sets the selected value, or draws`, () => this.applyState(c), this.tool === `paint:${c}`, off)), sep(),
      tool("delay", "Delay", "One edge moves another, min to max (D)"), tool("setup", "Setup", "Check a setup time (S)"), tool("hold", "Hold", "Check a hold time (H)"), sep(),
      ...LANES.map(([kind, label]) => this.button(label, `Add a ${kind} lane`, () => this.addLane(kind, after), undefined, off)), sep(),
      this.button("↶", "Undo (Ctrl+Z)", () => this.step(this.undo, this.redo), undefined, !this.undo.length),
      this.button("↷", "Redo (Ctrl+Y)", () => this.step(this.redo, this.undo), undefined, !this.redo.length), sep(),
      this.button("−", "Zoom out (Ctrl+wheel)", () => this.zoomTo(this.zoom / 1.4), undefined, off), this.button("+", "Zoom in (Ctrl+wheel)", () => this.zoomTo(this.zoom * 1.4), undefined, off),
      this.button("Fit", "Show the whole diagram", () => this.fit(), undefined, off), sep(),
      this.button("Code", "Show or hide the WaveJSON code", () => { this.showCode = !this.showCode; this.draw(); }, this.showCode)));
  }

  private drawSide(): void {
    const d = this.doc, s = this.sel, m = this.m, u = m.unit, kids: (HTMLElement | false)[] = [];
    const put = (...k: (HTMLElement | false)[]) => kids.push(...k), title = (t: string) => put(h(d, "strong", {}, t)), note = (t: string) => put(h(d, "div", { class: "wte-muted" }, t));
    const row = (...k: HTMLElement[]) => put(h(d, "div", { class: "wte-row" }, ...k)), del = (label: string) => this.button(label, `${label} (Del)`, () => this.remove());
    if (this.s.fault) note("Edit this diagram in its code.");
    else if (!s) {
      if (this.host.templates && !this.undo.length) {
        title("Start from");
        put(h(d, "div", { class: "wte-row" }, ...Object.entries(this.host.templates).map(([name, src]) => this.button(name, `Start from "${name}"`, () => { this.push(); this.s = load(src); this.fit(); this.draw(); }))));
      }
      title("Diagram");
      put(this.field("Title", text(m.doc.head?.text), (v) => this.edit((x) => {
          if (v) x.doc.head = { ...x.doc.head, text: v };
          else if (x.doc.head) { delete x.doc.head.text; if (!Object.keys(x.doc.head).length) delete x.doc.head; }
        }), "", false),
        this.field("Time unit", u, (v) => this.edit((x) => { x.unit = v.trim() || "T"; }), "fs, ps, ns, us, ms or s; numbers are not converted", false),
        this.field(`Time per cell (${u})`, m.slot, (v) => this.edit((x) => setSlot(x, this.time(v))), "The grid: one WaveDrom character, usually one clock period. Changing it stretches the diagram. 100MHz works too."),
        this.field(`Length (${u})`, duration(m), (v) => this.edit((x) => setLength(x, this.time(v)))),
        this.field(`Snap (${u})`, m.snap, (v) => this.edit((x) => { const t = this.time(v); if (!(t > 0)) throw new Error("Snap must be greater than 0"); x.snap = t; }), "Step for moving edges, and the grid lines when zoomed in enough"));
      row(this.button("+ Variable", "A named time which other rows can use, such as tCO", () => this.addVar()));
    } else if (s.type === "rel") { note("Edit the selected row in the table below."); row(del("Delete")); }
    else if (s.type === "group") { title("Group"); put(this.field("Name", text(groups(m)[s.index].name), (v) => this.edit((x) => renameGroup(x, s.index, v)), "", false)); row(del("Ungroup")); }
    else if (s.type === "range") {
      title(s.lane === null ? "Time in all lanes" : `${text(laneOf(m, s.lane).raw.name)} cells`);
      note(`${s.t1} to ${s.t2} ${u} (${round(s.t2 - s.t1)} ${u})`);
      if (s.lane === null) row(this.button("Insert", `Insert ${round(s.t2 - s.t1)} ${u} before this`, () => this.edit((x) => insertTime(x, s.t1, round(s.t2 - s.t1)))), del("Delete"));
    } else if (s.type === "edge") {
      const a = s.a, l = laneOf(m, a.lane), seg = l.segs.find((q) => q.id === a.seg)!;
      title(`${text(l.raw.name)} edge`);
      put(this.field(`Time (${u})`, anchorTime(m, a), (v) => this.edit((x) => moveEdge(x, a, this.time(v))), "", true, !this.canMove(a)));
      if (seg.late > seg.t) note(`Latest: ${round(anchorTime(m, a) + seg.late - seg.t)} ${u}`);
      const lead = a.half ? null : leader(m, a.seg);
      if (lead) note(`Placed by ${lead.rel.name}: moving the edge changes its min and max alike${lead.next ? `. It cannot come before ${lead.next.rel.name} (${lead.next.t} ${u})` : ""}`);
      else if (a.half) note("Edge of a running clock");
      if (a.half === 0 && l.segs[0].id !== a.seg) row(del("Delete edge"));
    } else if (s.type === "seg") {
      const l = laneOf(m, s.lane), seg = l.segs.find((q) => q.id === s.seg)!, [t1, t2] = spanOf(m, l, s.seg);
      title(`${text(l.raw.name)} value`);
      if (isBus(seg.state)) put(this.field("Label", text(seg.label), (v) => this.edit((x) => setLabel(x, s.lane, s.seg, v)), "", false));
      put(h(d, "label", { class: "wte-field", key: "State" }, h(d, "span", {}, "State"),
        h(d, "select", { class: "dropdown", key: "v", value: seg.state, change: (v) => this.changeState(s.lane, s.seg, v) }, ...Object.entries(ALL_STATES).map(([k, name]) => h(d, "option", { value: k }, name)))));
      note(`${t1} to ${t2} ${u} (${round(t2 - t1)} ${u})`);
    } else {
      const l = laneOf(m, s.lane), clock = hasClock(l);
      title(l.wave ? (clock ? "Clock" : "Lane") : "Spacer");
      put(this.field("Name", text(l.raw.name), (v) => this.edit((x) => { laneOf(x, l.id).raw.name = v; }), "", false));
      if (l.wave) {
        put(this.field(`${clock ? "Period" : "Time per cell"} (${u})`, cycle(m, l), (v) => this.edit((x) => setPeriod(x, l.id, this.time(v))), "A frequency such as 133MHz works too"),
          this.field(`Offset (${u})`, base(m, l), (v) => this.edit((x) => setOffset(x, l.id, this.time(v)))),
          clock && this.field("Duty cycle (%)", round(l.duty * 100), (v) => this.edit((x) => setDuty(x, l.id, evaluatePlain(v, u)))));
      }
      const i = m.lanes.indexOf(l), shift = (by: number) => () => this.edit((x) => moveLane(x, l.id, x.lanes[i + by].id, by > 0));
      put(h(d, "div", { class: "wte-row" }, h(d, "button", { type: "button", title: "Move up (Alt+↑)", click: shift(-1), disabled: i === 0 }, "↑"), h(d, "button", { type: "button", title: "Move down (Alt+↓)", click: shift(1), disabled: i === m.lanes.length - 1 }, "↓"),
        this.button("Duplicate", "Duplicate (Ctrl+D)", () => this.duplicate(l.id)), this.button("Group", "Put in a new group", () => this.group(l.id)), del("Delete")));
    }
    morph(this.side, h(d, "div", { class: "wte-side" }, ...kids));
  }
  private addVar(): void {
    let id = 0;
    if (!this.edit((m) => { id = addVar(m).id; })) return;
    const name = this.table.querySelector<HTMLInputElement>(`[data-key="row${id}"] [data-key="name"]`);
    name?.focus(); name?.select();
  }

  private drawTable(): void {
    const m = this.live ?? this.m, d = this.doc, td = (cls: string, ...k: (Node | string)[]) => h(d, "td", { class: cls }, ...k);
    const next = h(d, "div", { class: "wte-table" });
    if (m.rels.length + m.vars.length && !this.s.fault) {
      const cell = (r: Row, c: "min" | "max") => {
        const t = c === "min" ? r.minText : r.maxText, i = this.input(c, t, (v) => this.edit((x) => setCell(x, r.id, c, v)));
        i.setAttribute("aria-label", c === "min" ? "Min" : "Max");
        return td("", i, ...(String(r[c]) === t ? [] : [h(d, "span", { class: "wte-muted" }, ` = ${r[c]}`)]));
      };
      const line = (r: Row, type: string, from: string, to: string, g: number | null, max: boolean) => {
        const name = this.input("name", r.name, (v) => this.edit((x) => renameRow(x, r.id, v.trim())), false);
        name.setAttribute("aria-label", "Name");
        const tr = h(d, "tr", { key: `row${r.id}`, class: this.sel?.type === "rel" && this.sel.id === r.id ? "wte-row-sel" : "" },
          td("", type), td("", name), td("", from), td("", to), cell(r, "min"), max ? cell(r, "max") : td(""),
          td(g === null ? "" : g < 0 ? "wte-fail" : "wte-pass", g === null ? "" : `${g < 0 ? "FAIL" : "OK"} ${g >= 0 ? "+" : ""}${g}`),
          td("", this.button("×", `Delete ${r.name}`, () => this.edit((x) => removeRow(x, r.id), true))));
        if (type !== "variable") tr.onclick = () => { if (!(this.sel?.type === "rel" && this.sel.id === r.id)) { this.sel = { type: "rel", id: r.id }; this.draw(); } };
        return tr;
      };
      next.append(h(d, "table", {}, h(d, "thead", {}, h(d, "tr", {}, ...["Type", "Name", "From", "To", `Min (${m.unit})`, `Max (${m.unit})`, "Margin", ""].map((t) => h(d, "th", {}, t)))),
        h(d, "tbody", {}, ...m.vars.map((r) => line(r, "variable", "", "", null, true)),
          ...m.rels.map((r) => line(r, r.type, describe(m, r.from), describe(m, r.to), r.type === "delay" ? null : margin(m, r), r.type === "delay")))));
    }
    morph(this.table, next);
    this.table.querySelector(".wte-row-sel")?.scrollIntoView?.({ block: "nearest" });
  }
}
