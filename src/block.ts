/** Finding, replacing and inserting fenced wavedrom blocks in the text of a note. */

interface Fence { start: number; end: number; closed: boolean; prefix: string; lang: string }
export interface Section { text?: string; lineStart: number; lineEnd: number }

const OPEN = /^([\s>]*(?:(?:[-*+]|\d+[.)])\s+[\s>]*)*)(`{3,}|~{3,})\s*([^\s`]*)/;
const bare = (s: string) => s.replace(/^[\s>]*/, "").trimEnd();

/** Every fenced block, in quotes, callouts and lists too. The prefix continues the block on its next line. */
function fences(lines: string[]): Fence[] {
  const out: Fence[] = [];
  for (let i = 0; i < lines.length; i++) {
    const open = OPEN.exec(lines[i]);
    if (!open) continue;
    const [, lead, fence, lang] = open, quoted = lead.includes(">");
    let j = i + 1, closed = false;
    for (; j < lines.length; j++) {
      if (quoted && !/^\s*>/.test(lines[j])) break;
      const s = bare(lines[j]);
      if (s.length >= fence.length && s === fence[0].repeat(s.length)) { closed = true; break; }
    }
    out.push({ start: i, end: j, closed, prefix: lead.replace(/[^\s>]/g, " "), lang: lang.toLowerCase() });
    i = closed ? j : j - 1;
  }
  return out;
}
const split = (note: string) => note.split(/\r?\n/);
const eolOf = (note: string) => (note.includes("\r\n") ? "\r\n" : "\n");
// How much indentation Obsidian strips differs between its two views, so it does not count here.
const plain = (body: string) => split(body).map(bare).join("\n").trim();

/**
 * Replace the body of one block. The note may have changed since the block was rendered, so the
 * block is found by its old content. Line numbers only choose between identical blocks, and only
 * when they were taken from this very text: an embedded heading counts its lines from the heading.
 * Anything ambiguous is refused rather than guessed.
 */
export function replaceBlock(note: string, oldBody: string, newBody: string, section?: Section): string {
  const lines = split(note), want = plain(oldBody);
  const found = fences(lines).filter((f) => f.lang === "wavedrom" && plain(lines.slice(f.start + 1, f.end).join("\n")) === want);
  const same = section && (section.text === undefined || split(section.text).join("\n") === lines.join("\n"));
  const inside = same ? found.filter((f) => f.start >= section.lineStart && f.end <= section.lineEnd) : [];
  const hits = inside.length === 1 ? inside : found;
  if (!hits.length) throw new Error("The diagram's code block was changed or removed since the editor was opened");
  if (hits.length > 1) throw new Error("The note has several identical diagrams, so it is not clear which one to change; make their source differ first");
  const { start, end, prefix } = hits[0];
  lines.splice(start + 1, end - start - 1, ...split(newBody).map((s) => prefix + s));
  return lines.join(eolOf(note));
}

/** The wavedrom block around a line, if there is one. */
export function blockAt(note: string, line: number): { body: string; start: number; end: number } | null {
  const lines = split(note), f = fences(lines).find((x) => x.lang === "wavedrom" && line >= x.start && line <= x.end);
  return f ? { body: lines.slice(f.start + 1, f.end).map((s) => (s.startsWith(f.prefix) ? s.slice(f.prefix.length) : bare(s))).join("\n"), start: f.start, end: f.end } : null;
}

/** Where and what to insert for a new block near a line: never inside properties or another block, and inside the same callout or list. */
export function insertion(note: string, line: number, body: string): { line: number; text: string } {
  const lines = split(note);
  let at = Math.min(line, lines.length - 1);
  if (lines[0].trim() === "---") {
    const end = lines.findIndex((s, i) => i > 0 && /^(---|\.\.\.)\s*$/.test(s));
    if (end > 0 && at <= end) at = end;
  }
  const around = fences(lines).find((f) => at >= f.start && at <= f.end);
  if (around) at = Math.min(around.end, lines.length - 1);
  const lead = around?.prefix ?? /^[\s>]*(?:(?:[-*+]|\d+[.)])\s+(?:\[.\]\s+)?)?/.exec(lines[at])![0].replace(/[^\s>]/g, " ");
  const prefix = lead.trim() || bare(lines[at]) ? lead : "", empty = prefix.trimEnd();
  const text = [empty, ...["```wavedrom", ...split(body), "```"].map((s) => prefix + s), ...(at + 1 >= lines.length ? [""] : bare(lines[at + 1]) ? [empty] : [])];
  return { line: at, text: text.map((s) => "\n" + s).join("") };
}
