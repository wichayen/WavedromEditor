/** The toolbar on a diagram in a note: actions, zoom, fit. Plain DOM, so it can be tested alone. */

const STEPS = [25, 33, 50, 67, 75, 90, 100, 110, 125, 150, 175, 200, 250, 300, 400];
const SVG = "http://www.w3.org/2000/svg";

export interface Action { label: string; title: string; run: () => void }

/** auto = natural size, smaller when the note is narrower; fit = always the width of the note. */
type Zoom = "auto" | "fit" | number;
const readZoom = (css: string): Zoom => {
  const s = css.trim().replace(/["']/g, "");
  return s === "fit" ? "fit" : parseFloat(s) > 0 ? parseFloat(s) : "auto";
};

export function attachToolbar(box: HTMLElement, picture: SVGElement | HTMLImageElement, actions: Action[]): () => void {
  const doc = box.ownerDocument, win = doc.defaultView!;
  const bar = doc.createElement("div");
  bar.className = "wte-toolbar";
  const button = (label: string | SVGElement, title: string, run: () => void) => {
    const b = doc.createElement("button");
    b.type = "button"; b.title = title; b.setAttribute("aria-label", title);
    b.append(label);
    b.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); run(); });
    bar.append(b);
    return b;
  };
  // Live Preview opens a block's source on mousedown anywhere inside it; not from the toolbar.
  for (const type of ["mousedown", "pointerdown", "dblclick"]) bar.addEventListener(type, (e) => e.stopPropagation());
  for (const a of actions) button(a.label, a.title, a.run);

  const scroll = doc.createElement("div");
  scroll.className = "wte-scroll";
  picture.replaceWith(scroll);
  scroll.append(picture);
  let zoom = readZoom(win.getComputedStyle(box).getPropertyValue("--wte-zoom"));
  const natural = () => (picture instanceof win.HTMLImageElement ? picture.naturalWidth : parseFloat(picture.getAttribute("width") ?? "")) || 0;
  const percent = () => {
    const w = natural(), room = scroll.clientWidth;
    if (typeof zoom === "number" || !w || !room) return typeof zoom === "number" ? zoom : 100;
    return zoom === "fit" ? (room / w) * 100 : Math.min(100, (room / w) * 100);
  };
  const apply = () => {
    const w = natural(), p = percent();
    if (w) picture.style.width = `${(w * p) / 100}px`;
    reset.textContent = `${Math.round(p)}%`;
    fit.classList.toggle("wte-active", zoom === "fit");
  };
  const step = (dir: 1 | -1) => {
    const p = percent();
    zoom = (dir > 0 ? STEPS.find((s) => s > p + 0.5) : [...STEPS].reverse().find((s) => s < p - 0.5)) ?? (dir > 0 ? 400 : 25);
    apply();
  };
  button("−", "Zoom out", () => step(-1));
  const reset = button("100%", "Reset to 100%", () => { zoom = 100; apply(); });
  button("+", "Zoom in", () => step(1));
  const fit = button(fitIcon(doc), "Fit to width", () => { zoom = "fit"; apply(); });
  box.append(bar);
  picture.addEventListener("load", apply);
  const seen = new win.ResizeObserver(apply);
  seen.observe(scroll);
  apply();
  return () => seen.disconnect();
}

function fitIcon(doc: Document): SVGElement {
  const svg = doc.createElementNS(SVG, "svg");
  for (const [k, v] of Object.entries({ viewBox: "0 0 16 16", width: "14", height: "14", "aria-hidden": "true", fill: "none", stroke: "currentColor", "stroke-width": "1.4" })) svg.setAttribute(k, v);
  const p = doc.createElementNS(SVG, "path");
  p.setAttribute("d", "M2 3v10M14 3v10M4.5 8h7M6.5 6l-2 2 2 2M9.5 6l2 2-2 2");
  svg.append(p);
  return svg;
}

/** The diagram as a self-contained SVG file: theme variables do not reach it, so it is always light. */
export function svgText(picture: SVGElement | HTMLImageElement): string {
  if (picture instanceof (picture.ownerDocument.defaultView!).HTMLImageElement) return decodeURIComponent(picture.src.slice(picture.src.indexOf(",") + 1));
  const copy = picture.cloneNode(true) as SVGElement;
  copy.removeAttribute("style");
  return new XMLSerializer().serializeToString(copy);
}

/** Copy the diagram as a picture on white, sharp enough for a document. */
export async function copyPng(picture: SVGElement | HTMLImageElement, scale = 3): Promise<void> {
  const doc = picture.ownerDocument, win = doc.defaultView!;
  const img = new win.Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgText(picture))}`;
  await img.decode();
  const canvas = doc.createElement("canvas");
  // Browsers refuse very large canvases; a long diagram gets a smaller scale instead of an error.
  const k = Math.min(scale, 16000 / img.naturalWidth, 16000 / img.naturalHeight, Math.sqrt(1e8 / (img.naturalWidth * img.naturalHeight)));
  canvas.width = Math.ceil(img.naturalWidth * k); canvas.height = Math.ceil(img.naturalHeight * k);
  const c = canvas.getContext("2d")!;
  c.fillStyle = "#fff"; c.fillRect(0, 0, canvas.width, canvas.height);
  c.drawImage(img, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob>((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error("The picture could not be made"))), "image/png"));
  await win.navigator.clipboard.write([new win.ClipboardItem({ "image/png": blob })]);
}
