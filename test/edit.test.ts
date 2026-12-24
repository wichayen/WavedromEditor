import { describe, expect, it } from "vitest";
import { addRel, cycleStep, deleteTime, duplicateLane, fillSequence, groupLane, insertTime, moveLane, paint, removeRow, renameRow, sequence, setCell, setDuty, ungroup } from "../src/edit";
import { evaluate } from "../src/expr";
import { edges, hasComments, parse as read, serialize } from "../src/model";
import { margin, solve } from "../src/solve";

const parse = (src: string) => { const m = read(src); solve(m); return m; };
const show = (m: ReturnType<typeof parse>, i: number) => m.lanes[i].segs.map((s) => `${s.t}${s.state}${s.label || ""}`).join(" ");
const BUS = `{signal:[{name:'CLK',wave:'p.......'},{name:'D',wave:'x.=.=.x.',data:['D0','D1']}],timing:{unit:'ns',slot:10}}`;
const RULES = `{signal:[{name:'C',wave:'p....',node:'.AC'},{name:'D',wave:'0.1..',node:'..B'}],timing:{unit:'ns',slot:10,vars:[{name:'tCO',min:1,max:3},{name:'tPCB',min:'200ps',max:'tCO/2'}],relations:[{type:'delay',name:'d',from:'A',to:'B',min:'tCO+tPCB',max:'tCO + tPCB'},{type:'setup',name:'s',from:'B',to:'C',min:'tCO.max-1'}]}}`;

describe("time fields", () => {
  const look = (n: string, c: "min" | "max") => { if (n !== "tCO") throw new Error(`unknown name ${n}`); return { min: 1, max: 3 }[c]; };
  it.each([["1+2*3", 7], ["(1+2)*3", 9], ["2--3", 5], ["tCO+2", 3], ["tCO.max+2", 5], ["max(tCO, 7, 2)", 7], ["200ps", 0.2], ["100MHz", 10], ["5 ns + 200 ps", 5.2]])("%s", (t, v) => expect(evaluate(t, "min", "ns", look)).toBe(v));
  it.each(["", "1+", "(1", "1 2", "foo", "tCO.mid", "1/0", "0Hz", "min()"])("refuses %j", (t) => expect(() => evaluate(t, "min", "ns", look)).toThrow());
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
