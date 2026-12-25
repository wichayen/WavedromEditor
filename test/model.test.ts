import { describe, expect, it } from "vitest";
import { renderAny, waveSkin } from "wavedrom";
import { addLane, addRel, moveEdge, moveLane, paint, removeEdge, removeRow, setLength, setOffset, setPeriod, setSlot } from "../src/edit";
import { anchorTime, edges, laneEnd, parse as read, parseSource, serialize, type Model, type Row } from "../src/model";
import { gridSteps, render, toString } from "../src/render";
import { margin, minSeparation, solve } from "../src/solve";
import { TEMPLATES } from "../src/templates";

const DEMO = `{"signal":[{"name":"CLK","wave":"p......."},{"name":"DATA","wave":"x.=.=.x.","data":["D0","D1"]},{"name":"VALID","wave":"0.1...0."}],"timing":{"unit":"ns","slot":10,"snap":0.5}}`;
const parse = (src: string) => { const m = read(src); solve(m); return m; };
const set = (r: Row, min: number, max = min) => { r.minText = String(min); r.maxText = String(max); };
const again = (m: Model) => parse(serialize(m));
const lane = (m: Model, name: string) => m.lanes.find((l) => l.raw.name === name)!;
const edge = (m: Model, name: string, t: number) => {
  const hit = edges(m, lane(m, name)).find((e) => Math.abs(e.t - t) < 1e-6);
  if (!hit) throw new Error(`no edge on ${name} at ${t}`);
  return hit.a;
};
const times = (m: Model, name: string) => lane(m, name).segs.map((s) => s.t);

describe("WaveJSON round trip", () => {
  const cases = [
    `{signal:[{name:'clk',wave:'p.....|...'},{name:'dat',wave:'x.345x|=.x',data:['head','body','tail','data']},{},{name:'req',wave:'0.1..0|1.0'}]}`,
    `{signal:[['Master',['ctrl',{name:'w',wave:'01.0'}],{name:'a',wave:'x3.x',data:'A1',node:'.a.b',period:2,phase:0.5}],{name:'r',wave:'0011==',node:'c..d'}],edge:['a~>c t1','b-|>d'],config:{hscale:2},head:{text:'T',tick:0}}`,
  ];
  it.each(cases)("keeps %s", (src) => expect(parseSource(serialize(parse(src)))).toEqual(parseSource(src)));
  it("is stable for edges moved off the grid", () => {
    const m = parse(DEMO);
    moveEdge(m, edge(m, "DATA", 20), 23.5); moveEdge(m, edge(m, "VALID", 20), 24);
    addRel(m, "setup", edge(m, "DATA", 23.5), edge(m, "CLK", 35)); solve(m);
    const s = serialize(m);
    expect(serialize(parse(s))).toBe(s);
    expect(times(again(m), "DATA")).toEqual(times(m, "DATA"));
    expect(margin(again(m), again(m).rels[0])).toBe(11.5);
  });
  it("keeps times when two edges share a slot", () => {
    const m = parse(DEMO);
    paint(m, lane(m, "VALID").id, 41, 43, "0"); solve(m);
    expect(times(again(m), "VALID")).toEqual([0, 20, 41, 43, 60]);
  });
  it("refuses syntax it cannot keep", () => {
    expect(() => parse(`{signal:[{name:'a',wave:'0<10>1'}]}`)).toThrow(/does not know/);
    expect(() => parse(`{reg:[]}`)).toThrow();
  });
});

describe("delays and constraints", () => {
  const build = () => {
    const m = parse(DEMO);
    const d = addRel(m, "delay", edge(m, "CLK", 20), edge(m, "DATA", 20));
    set(d, 2, 5); solve(m);
    return m;
  };
  it("moves the edge and shows its window", () => {
    const m = build(), s = lane(m, "DATA").segs[1];
    expect([s.t, s.late]).toEqual([22, 25]);
  });
  it("uses the late edge for setup and the early edge for hold", () => {
    const m = build();
    const su = addRel(m, "setup", edge(m, "CLK", 30), edge(m, "DATA", 22)); set(su, 6);
    const h = addRel(m, "hold", edge(m, "DATA", 22), edge(m, "CLK", 20)); set(h, 3);
    solve(m);
    expect(margin(m, su)).toBe(-1);
    expect(margin(m, h)).toBe(-1);
  });
  it("follows a chain and does not count shared uncertainty twice", () => {
    const m = build();
    const r = addRel(m, "delay", edge(m, "DATA", 22), edge(m, "VALID", 20)); set(r, 1, 3); solve(m);
    const v = lane(m, "VALID").segs[1];
    expect([v.t, v.late]).toEqual([23, 28]);
    expect(minSeparation(m, r.from, r.to)).toBe(1);
  });
  it("removes common uncertainty of siblings", () => {
    const m = build(), src = edge(m, "DATA", 22);
    const a = addRel(m, "delay", src, edge(m, "VALID", 20)); set(a, 1, 2); solve(m);
    const l = addLane(m, "signal"); paint(m, l.id, 40, 80, "1");
    const b = addRel(m, "delay", src, edge(m, "SIG", 40)); set(b, 10, 12); solve(m);
    expect(minSeparation(m, a.to, b.to)).toBe(8);
  });
  it("takes the latest of several causes", () => {
    const m = build();
    const r = addRel(m, "delay", edge(m, "CLK", 25), edge(m, "DATA", 22)); set(r, 1, 1); solve(m);
    const s = lane(m, "DATA").segs[1];
    expect([s.t, s.late]).toEqual([26, 26]);
  });
  it("refuses loops and fixed edges", () => {
    const m = build();
    addRel(m, "delay", edge(m, "DATA", 22), edge(m, "VALID", 20));
    expect(() => addRel(m, "delay", edge(m, "VALID", 20), edge(m, "DATA", 22))).toThrow(/loop/);
    expect(() => addRel(m, "delay", edge(m, "DATA", 22), edge(m, "CLK", 30))).toThrow(/clock/);
  });
  it("scales with the clock but keeps the delay", () => {
    const m = build(); setSlot(m, 8); solve(m);
    expect(times(m, "DATA").slice(0, 3)).toEqual([0, 18, 32]);
  });
  it("cleans up WaveDrom arrows and nodes with the relation", () => {
    const m = again(build());
    expect(parseSource(serialize(m)).edge).toEqual(["A~>B tD1"]);
    removeRow(m, m.rels[0].id);
    const doc = parseSource(serialize(m));
    expect(doc.edge).toBeUndefined();
    expect(JSON.stringify(doc)).not.toContain("node");
  });
  it("drops relations with their edge", () => {
    const m = build();
    removeEdge(m, edge(m, "DATA", 22));
    expect(m.rels).toEqual([]);
  });
  it("reports an edge pushed past its order", () => {
    const m = parse(DEMO);
    const r = addRel(m, "delay", edge(m, "CLK", 0), edge(m, "DATA", 40)); set(r, 1); solve(m);
    expect(m.issues[0]).toMatch(/before the previous/);
    const t = times(m, "DATA");
    expect([...t].sort((a, b) => a - b)).toEqual(t);
  });
});

describe("edits", () => {
  it("paints a range and resumes the old state", () => {
    const m = parse(DEMO), l = lane(m, "VALID");
    paint(m, l.id, 40, 50, "z");
    expect(l.segs.map((s) => s.t + s.state)).toEqual(["00", "201", "40z", "501", "600"]);
    paint(m, l.id, 40, 50, "1");
    expect(l.segs.map((s) => s.t + s.state)).toEqual(["00", "201", "600"]);
  });
  it("changes clock period and length", () => {
    const m = parse(DEMO);
    setPeriod(m, lane(m, "CLK").id, 20);
    expect(anchorTime(m, edge(m, "CLK", 30))).toBe(30);
    setLength(m, 40);
    expect(parseSource(serialize(m)).signal.map((s: any) => s.wave)).toEqual(["p.", "x.=.", "0.1."]);
  });
  it("reorders inside a group", () => {
    const m = parse(`{signal:[['g',{name:'a',wave:'0'},{name:'b',wave:'0'}],{name:'c',wave:'0'}]}`);
    moveLane(m, lane(m, "b").id, lane(m, "a").id, false);
    expect(m.lanes.map((l) => l.raw.name)).toEqual(["b", "a", "c"]);
  });
  it("keeps relation labels apart", () => {
    const m = parse(DEMO);
    for (const t of [20, 40, 60]) addRel(m, "setup", edge(m, "DATA", t), edge(m, "CLK", 30));
    const chips = [...toString(render(m, { px: 4, id: "t" })).matchAll(/<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="14"/g)].map((c) => c.slice(1).map(Number));
    expect(chips).toHaveLength(3);
    chips.forEach((a, i) => chips.slice(i + 1).forEach((b) => expect(Math.abs(a[1] - b[1]) >= 14 || a[0] + a[2] <= b[0] || b[0] + b[2] <= a[0]).toBe(true)));
  });
  it("renders without NaN and escapes labels", () => {
    const m = parse(`{signal:[['g',{name:'<b>',wave:'pPnN01hlHLudzx=23456789|.',node:'a.b'}],{}],edge:['a~>b hi'],head:{text:'h'}}`);
    const s = toString(render(m, { px: 40, id: "t" }));
    expect(s).not.toMatch(/NaN|undefined|<b>/);
  });
});

describe("problems found in review", () => {
  it("gating one clock cycle keeps the relations after it", () => {
    const m = parse(`{signal:[{name:'C',wave:'p.....',node:'.a..b'},{name:'D',wave:'0..1..',node:'...c'}],timing:{slot:10,relations:[{type:'setup',name:'s',from:'c',to:'b',min:2}]}}`);
    paint(m, m.lanes[0].id, 20, 30, "0"); solve(m);
    expect(margin(m, m.rels[0])).toBe(8);
  });
  it("a delay backwards in time does not make the diagram grow", () => {
    const m = parse(`{signal:[{name:'A',wave:'0.1.0..',node:'..a.b'}],timing:{slot:10,relations:[{type:'delay',name:'d',from:'b',to:'a',min:5}]}}`);
    expect([m.issues.length, m.lanes[0].len, times(m, "A")]).toEqual([1, 7, [0, 20, 40]]);
  });
  it("changing the time per cell and back changes nothing", () => {
    const m = parse(DEMO);
    moveEdge(m, edge(m, "DATA", 20), 26.5);
    const was = serialize(m);
    setSlot(m, 3); setSlot(m, 10);
    expect(serialize(m)).toBe(was);
  });
  it("refuses times too small or too large to calculate with", () => {
    expect(() => parse(`{signal:[],timing:{unit:'s',slot:1e-8}}`)).toThrow(/smaller unit/);
    expect(() => parse(`{signal:[{wave:'p..',period:1e9}]}`)).toThrow(/too long/);
  });
  it("refuses an edit which makes the diagram far too long", () => {
    const m = parse(DEMO);
    setPeriod(m, m.lanes[0].id, 1e6); paint(m, m.lanes[0].id, 0, 10, "0");
    setOffset(m, m.lanes[0].id, 1e6);
    expect(() => solve(m)).toThrow(/too long/);
  });
  it("places every edge by its delays, whatever the order they were drawn in", () => {
    let seed = 7;
    const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
    for (let run = 0; run < 300; run++) {
      const m = parse(`{signal:[${["A", "B", "C", "D", "E"].map((n) => `{name:'${n}',wave:'0...1...0...'}`).join()}],timing:{slot:10}}`);
      for (let k = 0; k < 5; k++) {
        const pick = () => { const l = m.lanes[rnd(5)]; return { lane: l.id, seg: l.segs[1 + rnd(2)].id, half: 0 }; };
        try { const r = addRel(m, "delay", pick(), pick()); set(r, rnd(15), 15 + rnd(10)); solve(m); } catch { /* a loop is refused */ }
      }
      if (m.issues.length) continue;
      const at = (name: string) => { const n = m.nodes.find((x) => x.name === name)!; return m.lanes.find((l) => l.id === n.lane)!.segs.find((q) => q.id === n.seg)!; };
      for (const to of new Set(m.rels.map((r) => at(r.to)))) {
        const into = m.rels.filter((r) => at(r.to) === to);
        expect(to.t).toBe(Math.max(...into.map((r) => at(r.from).t + r.min)));
        expect(to.late).toBe(Math.max(...into.map((r) => at(r.from).late + r.max)));
      }
    }
  });
  it("keeps headings and dimension arrows of lanes without a wave", () => {
    const m = parse(`{signal:[{name:'heading'},{name:'s',wave:'01.'},{node:'.C..D'}],edge:['C<->D 30 ns']}`), svg = toString(render(m, { px: 40, id: "q" }));
    expect(svg).toContain("heading"); expect(svg).toContain("30 ns");
    expect(parseSource(serialize(m)).signal[2].node).toBe(".C..D");
  });
});

describe("clocks", () => {
  const two = `{signal:[{name:'A',wave:'p.......'},{name:'D',wave:'0.1...0.'},{name:'B',wave:'p.......'}],timing:{unit:'ns',slot:10}}`;
  it("splits the cells for a period which does not fit", () => {
    const m = parse(two);
    setPeriod(m, m.lanes[2].id, 8);
    expect([m.slot, m.lanes.map((l) => l.period), times(m, "D"), laneEnd(m, m.lanes[2])]).toEqual([2, [5, 5, 4], [0, 20, 60], 80]);
  });
  it("stores an odd period exactly", () => {
    const m = parse(two);
    setPeriod(m, m.lanes[2].id, 7.518797);
    expect(edges(again(m), again(m).lanes[2]).map((e) => e.t)).toEqual(edges(m, m.lanes[2]).map((e) => e.t));
    expect(edges(m, m.lanes[2])[2].t).toBe(7.518797);
  });
  it("undoes an offset", () => {
    const m = parse(two), was = serialize(m);
    setOffset(m, m.lanes[2].id, 5); setOffset(m, m.lanes[2].id, 0);
    expect(serialize(m)).toBe(was);
  });
});

it.each(Object.entries(TEMPLATES))("template %s is clean and passes", (_name, src) => {
  const m = parse(src);
  expect(m.issues).toEqual([]);
  expect(m.rels.filter((r) => r.type !== "delay" && margin(m, r) < 0)).toEqual([]);
  expect(new Set(m.lanes.map((l) => laneEnd(m, l))).size).toBe(1);
  expect(() => renderAny(0, parseSource(serialize(m)), waveSkin)).not.toThrow();
});

describe("grid lines", () => {
  const steps = (snap: number, px: number, fine = true, slot = 10) => gridSteps(parse(`{signal:[{name:"a",wave:"01.."}],timing:{unit:"ns",slot:${slot},snap:${snap}}}`), px, 4 * slot, fine);
  it("are the snap steps when there is room", () => {
    expect(steps(0.5, 16).line).toBe(0.5);
    expect(steps(2, 4).line).toBe(2);
    expect(steps(0.3, 40).line).toBe(0.3);
  });
  it("thin out to steps which meet every slot, then to slots", () => {
    expect([15, 8, 4, 2, 1, 0.5].map((px) => steps(0.5, px).line)).toEqual([1, 1, 2, 5, 10, 20]);
    expect(steps(4, 1.9).line).toBe(10);
    expect(steps(0.3, 20).line).toBe(10);
  });
  it("are slots outside the editor and when the snap is a slot or more", () => {
    expect(steps(0.5, 50, false).line).toBe(10);
    expect(steps(10, 50).line).toBe(10);
    expect(steps(25, 50).line).toBe(10);
  });
  it("always carry the labels", () => {
    for (const snap of [0.1, 0.25, 0.3, 0.5, 1, 2, 2.5, 3, 5, 10]) for (let px = 0.05; px < 200; px *= 1.3) {
      const { line, label } = steps(snap, px);
      expect(line * px).toBeGreaterThanOrEqual(6);
      expect(label * px).toBeGreaterThan(20);
      if (Number.isInteger(+(10 / snap).toFixed(6))) expect(Math.abs(label / line - Math.round(label / line))).toBeLessThan(1e-6);
    }
  });
});
