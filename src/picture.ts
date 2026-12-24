import { onml, renderAny, waveSkin } from "wavedrom";
import { parse, parseSource } from "./model";
import { render, toDom } from "./render";
import { solve } from "./solve";

let serial = 0;

/** Plain WaveDrom. As an image, its styles, ids and any markup in labels stay out of the page. */
export function wavedromImage(doc: Document, source: string): HTMLImageElement {
  const svg = onml.stringify(renderAny(0, parseSource(source), waveSkin));
  const img = doc.createElement("img");
  img.className = "wte-wavedrom";
  img.alt = "WaveDrom diagram";
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  return img;
}

/** Draw a wavedrom block: with its timing if it has any, else as WaveDrom does. No picture means the source is broken. */
export function draw(doc: Document, source: string): { picture: SVGElement | HTMLImageElement | null; notes: string[] } {
  const notes: string[] = [];
  try {
    const raw = parseSource(source);
    if (raw.timing && Array.isArray(raw.signal)) try {
      const m = parse(source), scale = Math.min(20, Math.max(1, Number(raw.config?.hscale) || 1));
      solve(m);
      return { picture: toDom(render(m, { px: (40 * scale) / m.slot, id: `wte-v${++serial}` }), doc), notes: m.issues };
    } catch (e) { notes.push(`Shown as plain WaveDrom: ${(e as Error).message}`); }
    return { picture: wavedromImage(doc, source), notes };
  } catch (e) { return { picture: null, notes: [`WaveDrom: ${(e as Error).message}`] }; }
}
