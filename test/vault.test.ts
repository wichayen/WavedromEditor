import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse as read, parseSource } from "../src/model";
import { margin, solve } from "../src/solve";

const parse = (src: string) => { const m = read(src); solve(m); return m; };
const blocks = readdirSync("wave-vault").filter((f) => f.endsWith(".md")).flatMap((f) =>
  [...readFileSync(`wave-vault/${f}`, "utf8").matchAll(/```wavedrom\r?\n([\s\S]*?)```/g)].map((m, i) => ({ id: `${f} #${i + 1}`, src: m[1] })));
const margins = (id: string) => { const m = parse(blocks.find((b) => b.id === id)!.src); return m.rels.filter((r) => r.type !== "delay").map((r) => margin(m, r)); };

describe("wave-vault notes", () => {
  it.each(blocks)("$id opens without problems", ({ src }) => {
    const doc = parseSource(src);
    if (doc.signal) expect(parse(src).issues).toEqual([]);
  });
  it("shows the margins the text describes", () => {
    expect(margins("Demo Delay Setup Hold.md #2")).toEqual([1.5, 2.5]);
    expect(margins("Timing Examples.md #1")).toEqual([1.5, 2.5]);
    expect(margins("Timing Examples.md #2")).toEqual([-2.5]);
    expect(margins("Timing Examples.md #4")).toEqual([1.5, 1.5]);
  });
});
