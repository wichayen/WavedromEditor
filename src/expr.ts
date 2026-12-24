/**
 * Arithmetic for time fields: numbers, + - * / ( ), min(..), max(..), units and names.
 *
 * A name stands for a row of the timing table. In a Min field it gives that row's min, in a Max
 * field its max; "tCO.min" and "tCO.max" pick one explicitly. Units convert to the diagram's unit:
 * "200ps" is 0.2 in a diagram in ns, and a frequency gives its period, so "100MHz" is 10.
 */
export type Column = "min" | "max";
export type Lookup = (name: string, column: Column) => number;

const SECONDS = new Map([["fs", 1e-15], ["ps", 1e-12], ["ns", 1e-9], ["us", 1e-6], ["µs", 1e-6], ["μs", 1e-6], ["ms", 1e-3], ["s", 1]]);
const HERTZ = new Map([["hz", 1], ["khz", 1e3], ["mhz", 1e6], ["ghz", 1e9]]);
const TOKEN = /\s*(?:(\d+(?:\.\d*)?(?:e[+-]?\d+)?|\.\d+(?:e[+-]?\d+)?)|([\p{L}_][\p{L}\p{M}\p{N}_]*)|(\S))/giuy;

export const isName = (s: string) => /^[\p{L}_][\p{L}\p{M}\p{N}_]*$/u.test(s) && !/^(min|max)$/i.test(s) && !SECONDS.has(s) && !HERTZ.has(s.toLowerCase());

export function evaluate(text: string, column: Column, unit: string, lookup: Lookup): number {
  const tokens: { num?: number; name?: string; op?: string }[] = [];
  TOKEN.lastIndex = 0;
  const src = text.trim();
  while (TOKEN.lastIndex < src.length) {
    const m = TOKEN.exec(src)!;
    tokens.push(m[1] !== undefined ? { num: Number(m[1]) } : m[2] !== undefined ? { name: m[2] } : { op: m[3] });
  }
  let i = 0;
  const is = (op: string) => tokens[i]?.op === op && (i++, true);
  const need = (op: string) => { if (!is(op)) throw new Error(`"${text}": missing ${op}`); };

  const factor = (): number => {
    if (is("-")) return -factor();
    if (is("+")) return factor();
    if (is("(")) { const v = sum(); need(")"); return v; }
    const t = tokens[i++];
    if (t?.num !== undefined) {
      const u = tokens[i]?.name ?? "", seconds = SECONDS.get(u), hertz = HERTZ.get(u.toLowerCase());
      if (seconds) { i++; return (t.num * seconds) / scale(u); }
      if (hertz) {
        i++;
        if (!t.num) throw new Error(`"${text}": a clock cannot run at 0 Hz`);
        return 1 / (t.num * hertz) / scale(u);
      }
      return t.num;
    }
    if (t?.name !== undefined) {
      const fn = t.name.toLowerCase();
      if ((fn === "min" || fn === "max") && is("(")) {
        const args = [sum()];
        while (is(",")) args.push(sum());
        need(")");
        return Math[fn](...args);
      }
      if (is(".")) {
        const c = tokens[i++]?.name;
        if (c !== "min" && c !== "max") throw new Error(`"${text}": write ${t.name}.min or ${t.name}.max`);
        return lookup(t.name, c);
      }
      return lookup(t.name, column);
    }
    throw new Error(src ? `"${text}" is not a complete formula` : "Enter a number or a formula");
  };
  const scale = (u: string) => {
    const own = SECONDS.get(unit);
    if (!own) throw new Error(`"${text}": the diagram's unit "${unit}" cannot be converted from ${u}`);
    return own;
  };
  const product = (): number => {
    let v = factor();
    for (;;) {
      if (is("*")) v *= factor();
      else if (is("/")) { const d = factor(); if (!d) throw new Error(`"${text}" divides by zero`); v /= d; }
      else return v;
    }
  };
  const sum = (): number => {
    let v = product();
    for (;;) {
      if (is("+")) v += product();
      else if (is("-")) v -= product();
      else return v;
    }
  };
  const v = sum();
  if (i < tokens.length) { const t = tokens[i]; throw new Error(`"${text}": unexpected "${t.op ?? t.name ?? t.num}"`); }
  if (!Number.isFinite(v)) throw new Error(`"${text}" is not a finite number`);
  return Math.round(v * 1e6) / 1e6 || 0;
}

/** A field without references to other rows, such as "12.5", "1000/133" or "100MHz". */
export const evaluatePlain = (text: string, unit: string) =>
  evaluate(text, "min", unit, (name) => { throw new Error(`"${text}": unknown name "${name}"`); });
