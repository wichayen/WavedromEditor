import { describe, expect, it } from "vitest";
import { addRel, cycleStep, deleteTime, duplicateLane, fillSequence, groupLane, insertTime, moveEdge, moveLane, paint, removeRow, renameRow, sequence, setCell, setDuty, shiftText, ungroup } from "../src/edit";
import { evaluate } from "../src/expr";
import { edges, hasComments, parse as read, serialize } from "../src/model";
import { margin, minSeparation, solve } from "../src/solve";

const parse = (src: string) => { const m = read(src); solve(m); return m; };
const show = (m: ReturnType<typeof parse>, i: number) => m.lanes[i].segs.map((s) => `${s.t}${s.state}${s.label || ""}`).join(" ");
const BUS = `{signal:[{name:'CLK',wave:'p.......'},{name:'D',wave:'x.=.=.x.',data:['D0','D1']}],timing:{unit:'ns',slot:10}}`;
const RULES = `{signal:[{name:'C',wave:'p....',node:'.AC'},{name:'D',wave:'0.1..',node:'..B'}],timing:{unit:'ns',slot:10,vars:[{name:'tCO',min:1,max:3},{name:'tPCB',min:'200ps',max:'tCO/2'}],relations:[{type:'delay',name:'d',from:'A',to:'B',min:'tCO+tPCB',max:'tCO + tPCB'},{type:'setup',name:'s',from:'B',to:'C',min:'tCO.max-1'}]}}`;

describe("time fields", () => {
  const look = (n: string, c: "min" | "max") => { if (n !== "tCO") throw new Error(`unknown name ${n}`); return { min: 1, max: 3 }[c]; };
  it.each([["1+2*3", 7], ["(1+2)*3", 9], ["2--3", 5], ["tCO+2", 3], ["tCO.max+2", 5], ["max(tCO, 7, 2)", 7], ["200ps", 0.2], ["100MHz", 10], ["5 ns + 200 ps", 5.2]])("%s", (t, v) => expect(evaluate(t, "min", "ns", look)).toBe(v));
  it.each(["", "1+", "(1", "1 2", "foo", "tCO.mid", "1/0", "0Hz", "min()"])("refuses %j", (t) => expect(() => evaluate(t, "min", "ns", look)).toThrow());
});

describe("moving an edge placed by a delay", () => {
  const src = (rels: string, more = "") => `{signal:[{name:'C',wave:'P....',node:'.AB'},{name:'Q',wave:'=.=..',node:'..Q'},{name:'D',wave:'=.=..',node:'..D'}],timing:{unit:'ns',slot:10,snap:0.5${more},relations:[${rels}]}}`;
  const FLOP = `{type:'delay',name:'tCO',from:'A',to:'Q',min:1,max:3},{type:'delay',name:'tPD',from:'Q',to:'D',min:2,max:4},{type:'setup',name:'tSU',from:'D',to:'B',min:1.5}`;
  const move = (m: ReturnType<typeof parse>, lane: number, t: number, ripple = false) => { moveEdge(m, { lane: m.lanes[lane].id, seg: m.lanes[lane].segs[1].id, half: 0 }, t, ripple); solve(m); return m.lanes[lane].segs[1].t; };
  const row = (m: ReturnType<typeof parse>, name: string) => { const r = [...m.vars, ...m.rels].find((x) => x.name === name)!; return [r.minText, r.maxText]; };

  it("changes min and max alike, and what follows moves along", () => {
    const m = parse(src(FLOP));
    expect([m.lanes[1].segs[1].t, m.lanes[2].segs[1].t, margin(m, m.rels[2])]).toEqual([11, 13, 1.5]);
    expect(move(m, 1, 12.5)).toBe(12.5);
    expect([row(m, "tCO"), row(m, "tPD"), m.lanes[2].segs[1].t, margin(m, m.rels[2])]).toEqual([["2.5", "4.5"], ["2", "4"], 14.5, 0]);
    expect(move(m, 2, 13)).toBe(13);
    expect([row(m, "tCO"), row(m, "tPD"), margin(m, m.rels[2])]).toEqual([["2.5", "4.5"], ["0.5", "2.5"], 1.5]);
    const back = parse(serialize(m));
    expect([back.lanes[1].segs[1].t, back.lanes[2].segs[1].t, row(back, "tPD")]).toEqual([12.5, 13, ["0.5", "2.5"]]);
  });
  it("stops at its cause", () => { const m = parse(src(FLOP)); expect(move(m, 2, 3)).toBe(11); expect(row(m, "tPD")).toEqual(["0", "2"]); });
  it("leaves a delay which was typed negative movable", () => { const m = parse(src(`{type:'delay',name:'t',from:'A',to:'Q',min:-2,max:-1}`)); expect(move(m, 1, 7)).toBe(7); expect(row(m, "t")).toEqual(["-3", "-2"]); });
  it("changes only the delay which places it, and stops at the next one", () => {
    const m = parse(src(`{type:'delay',name:'t1',from:'A',to:'Q',min:5,max:6},{type:'delay',name:'t2',from:'A',to:'Q',min:3,max:4}`));
    expect(move(m, 1, 11)).toBe(13);
    expect([row(m, "t1"), row(m, "t2")]).toEqual([["3", "4"], ["3", "4"]]);
    expect(move(m, 1, 18)).toBe(18);
    expect([row(m, "t1"), row(m, "t2")]).toEqual([["8", "9"], ["3", "4"]]);
  });
  it("keeps the names in a formula", () => {
    const m = parse(src(`{type:'delay',name:'d',from:'A',to:'Q',min:'tCO + 0.5',max:'tCO+0.5'}`, `,vars:[{name:'tCO',min:1,max:3}]`));
    expect(move(m, 1, 13)).toBe(13);
    expect([row(m, "d"), row(m, "tCO")]).toEqual([["tCO + 2", "tCO + 2"], ["1", "3"]]);
    expect(move(m, 1, 11)).toBe(11);
    expect(row(m, "d")).toEqual(["tCO", "tCO"]);
  });
  it("does nothing when it is put where it is", () => { const m = parse(src(`{type:'delay',name:'d',from:'A',to:'Q',min:'1000ps',max:'2 + 1'}`)); move(m, 1, 11); expect(row(m, "d")).toEqual(["1000ps", "2 + 1"]); });
  it("takes later edges along with ripple", () => {
    const m = parse(`{signal:[{name:'C',wave:'P.....',node:'.A'},{name:'Q',wave:'=.=.=.',node:'..Q'}],timing:{unit:'ns',slot:10,relations:[{type:'delay',name:'t',from:'A',to:'Q',min:10,max:12}]}}`);
    move(m, 1, 23, true);
    expect([m.lanes[1].segs.map((s) => s.t), row(m, "t"), minSeparation(m, "A", "Q")]).toEqual([[0, 23, 43], ["13", "15"], 13]);
  });
  it.each([["tCO - 1", 0.5, "tCO - 0.5"], ["2 * -3", 1, "-5"], ["tCO * -3", 1, "tCO * -3 + 1"], ["tCO + 1e-3", 1, "tCO + 1e-3 + 1"], ["max(a, b)", -2, "max(a, b) - 2"], ["max(a, b + 1)", 1, "max(a, b + 1) + 1"], ["tCO.min+2", -2, "tCO.min"], ["100MHz", 1, "11"], ["a + 200ps", 1, "a + 200ps + 1"], ["a / 2", 1, "a / 2 + 1"], ["a1 + 2", 1, "a1 + 3"]])("%s by %d", (t, by, out) => expect(shiftText(t, by, "ns")).toBe(out));
});

describe("timing table", () => {
  it("works out formulas", () => { const m = parse(RULES); expect([m.rels[0].min, m.rels[0].max, m.rels[1].min, margin(m, m.rels[1])]).toEqual([1.2, 4.5, 2, 3.5]); });
  it("renames a row in the formulas too", () => { const m = parse(RULES); renameRow(m, m.vars[0].id, "tQ"); expect([m.vars[1].maxText, m.rels[0].minText, m.rels[1].minText]).toEqual(["tQ/2", "tQ+tPCB", "tQ.max-1"]); });
  it("refuses to delete a row in use, a loop and min above max", () => {
    const m = parse(RULES), [a, b] = m.vars;
    expect(() => removeRow(m, a.id)).toThrow(/used by/);
    setCell(m, a.id, "max", "0.5"); expect(() => solve(m)).toThrow(/greater than max/);
    setCell(m, a.id, "min", "tPCB"); setCell(m, b.id, "min", "tCO"); expect(() => solve(m)).toThrow(/depends on itself/);
  });
  it("keeps formulas in the file", () => { const s = serialize(parse(RULES)); expect(serialize(parse(s))).toBe(s); expect(s).toContain("tCO.max-1"); });
});

describe("whole-diagram time", () => {
  it("inserts a cycle, and deleting it restores everything", () => {
    const m = parse(BUS), was = serialize(m);
    addRel(m, "setup", { lane: m.lanes[1].id, seg: m.lanes[1].segs[2].id, half: 0 }, edges(m, m.lanes[0]).find((e) => e.t === 50)!.a);
    expect(cycleStep(m)).toBe(10);
    insertTime(m, 30, 10); solve(m);
    expect(show(m, 1)).toBe("0x 20=D0 50=D1 70x"); expect(margin(m, m.rels[0])).toBe(10);
    deleteTime(m, 30, 40); solve(m);
    removeRow(m, m.rels[0].id);
    expect(serialize(m)).toBe(was);
  });
});

describe("bus values", () => {
  it.each([["D7..D5", "D7 D6 D5"], ["D9..D11", "D9 D10 D11"], ["0x0E..0x10", "0x0E 0x0F 0x10"], ["00..02", "00 01 02"]])("counts %s", (t, want) => expect(sequence(t)!.join(" ")).toBe(want));
  it.each(["D0", "D[7..0]", "a..b", "add..fee", "D0..3"])("leaves %s alone", (t) => expect(sequence(t)).toBeNull());
  it("fills one value per cycle", () => { const m = parse(BUS); paint(m, m.lanes[1].id, 20, 60, "="); fillSequence(m, m.lanes[1].id, 20, 60, 10, sequence("A0..A3")!); expect(show(m, 1)).toBe("0x 20=A0 30=A1 40=A2 50=A3 60x"); });
});

describe("lanes and source", () => {
  it("moves, copies, groups and ungroups", () => {
    const m = parse(BUS), names = () => m.lanes.map((l) => l.raw.name).join();
    duplicateLane(m, m.lanes[0].id); expect(names()).toBe("CLK,CLK1,D");
    moveLane(m, m.lanes[0].id, m.lanes[2].id, true); expect(names()).toBe("CLK1,D,CLK");
    groupLane(m, m.lanes[1].id, "G"); expect(m.doc.signal[1][0]).toBe("G");
    ungroup(m, 0); expect(names()).toBe("CLK1,D,CLK");
  });
  it("keeps the duty cycle", () => { const m = parse(BUS); setDuty(m, m.lanes[0].id, 30); const x = parse(serialize(m)); expect(edges(x, x.lanes[0]).slice(0, 4).map((e) => e.t)).toEqual([0, 3, 10, 13]); });
  it("keeps the writing style and sees comments", () => {
    expect(serialize(parse(`{ signal: [{ name: 'a', wave: 'p.' }] }`))).toBe("{\n  signal: [{ name: 'a', wave: 'p.' }]\n}");
    expect([hasComments("{signal:[] // x\n}"), hasComments("{signal:[{name:'http://a'}]}")]).toEqual([true, false]);
  });
});
