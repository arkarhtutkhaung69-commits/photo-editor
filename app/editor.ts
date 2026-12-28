type Adjustments = { brightness: number; contrast: number; saturate: number; blur: number; grayscale: number; sepia: number };
type Crop = { l: number; t: number; r: number; b: number };
interface BaseLayer {
  id: string; name: string; x: number; y: number; w: number; h: number; rot: number; flipX: boolean; flipY: boolean;
  visible: boolean; locked: boolean; opacity: number; blend: GlobalCompositeOperation; adj: Adjustments;
}
export interface ImageLayer extends BaseLayer { type: "image"; src: string; crop: Crop }
export interface TextLayer extends BaseLayer { type: "text"; text: string; color: string }
export interface ShapeLayer extends BaseLayer { type: "rect" | "ellipse"; color: string }
export type Layer = ImageLayer | TextLayer | ShapeLayer;
export interface Doc { w: number; h: number; layers: Layer[] }

export type LayerPatch =
  | Partial<Omit<ImageLayer, "id" | "type">>
  | Partial<Omit<TextLayer, "id" | "type">>
  | Partial<Omit<ShapeLayer, "id" | "type">>;

// applies a partial change to a layer without losing its concrete type
export function applyPatch(layer: Layer, p: LayerPatch): Layer {
  switch (layer.type) {
    case "image": return { ...layer, ...p };
    case "text": return { ...layer, ...p };
    case "rect":
    case "ellipse": return { ...layer, ...p };
  }
}

export const noAdj = { brightness: 100, contrast: 100, saturate: 100, blur: 0, grayscale: 0, sepia: 0 };
export const presets = {
  Original: noAdj,
  Vivid: { ...noAdj, contrast: 115, saturate: 150 },
  "B&W": { ...noAdj, grayscale: 100, contrast: 110 },
  Vintage: { ...noAdj, sepia: 60, contrast: 90, brightness: 105 },
};

const baseLayer = (name: string, doc: Doc): BaseLayer => ({
  id: crypto.randomUUID(), name, x: doc.w / 2, y: doc.h / 2, w: doc.w / 3, h: doc.h / 3,
  rot: 0, flipX: false, flipY: false, visible: true, locked: false, opacity: 1, blend: "source-over", adj: noAdj,
});

export const newImage = (doc: Doc, name: string, src: string, w: number, h: number): ImageLayer =>
  ({ ...baseLayer(name, doc), type: "image", src, w, h, crop: { l: 0, t: 0, r: 0, b: 0 } });

export function newShape(type: "text" | "rect" | "ellipse", doc: Doc): TextLayer | ShapeLayer {
  const base = { ...baseLayer(type, doc), color: "#e11d48" };
  if (type === "text") return { ...base, type, h: doc.h / 8, text: "Your text" };
  return { ...base, type };
}

export function render(ctx: CanvasRenderingContext2D, doc: Doc, images: Map<string, HTMLImageElement>, original = false, scale = 1) {
  for (const l of doc.layers) {
    if (!l.visible) continue;
    const a = original ? noAdj : l.adj;
    ctx.save();
    ctx.globalAlpha = l.opacity;
    ctx.globalCompositeOperation = l.blend;
    ctx.filter = `brightness(${a.brightness}%) contrast(${a.contrast}%) saturate(${a.saturate}%) blur(${a.blur * scale}px) grayscale(${a.grayscale}%) sepia(${a.sepia}%)`;
    ctx.translate(l.x, l.y);
    ctx.rotate((l.rot * Math.PI) / 180);
    ctx.scale(l.flipX ? -1 : 1, l.flipY ? -1 : 1);
    if (l.type !== "image") ctx.fillStyle = l.color;
    if (l.type === "image") {
      const img = images.get(l.src);
      const c = l.crop;
      if (img?.complete) ctx.drawImage(img, img.width * c.l, img.height * c.t, img.width * (1 - c.l - c.r), img.height * (1 - c.t - c.b), -l.w / 2, -l.h / 2, l.w, l.h);
    } else if (l.type === "rect") ctx.fillRect(-l.w / 2, -l.h / 2, l.w, l.h);
    else if (l.type === "ellipse") {
      ctx.beginPath(); ctx.ellipse(0, 0, l.w / 2, l.h / 2, 0, 0, Math.PI * 2); ctx.fill();
    } else if (l.type === "text") {
      ctx.font = `bold ${l.h * 0.8}px sans-serif`;
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(l.text, 0, 0, l.w);
    }
    ctx.restore();
  }
}

export async function db<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const open = indexedDB.open("photo-editor", 1);
  open.onupgradeneeded = () => open.result.createObjectStore("projects");
  const base = await new Promise<IDBDatabase>((ok, no) => { open.onsuccess = () => ok(open.result); open.onerror = () => no(open.error); });
  return new Promise((ok, no) => {
    const tx = base.transaction("projects", mode);
    const req = run(tx.objectStore("projects"));
    tx.oncomplete = () => { base.close(); ok(req.result as T); };
    tx.onerror = () => no(tx.error);
  });
}

// pointer position in the layer's own unrotated coordinates
export function toLayerSpace(px: number, py: number, l: { x: number; y: number; rot: number }) {
  const a = (-l.rot * Math.PI) / 180, dx = px - l.x, dy = py - l.y;
  return { x: dx * Math.cos(a) - dy * Math.sin(a), y: dx * Math.sin(a) + dy * Math.cos(a) };
}

export function toDocPoint(clientX: number, clientY: number, box: { left: number; top: number; width: number; height: number }, doc: { w: number; h: number }) {
  return { x: ((clientX - box.left) * doc.w) / box.width, y: ((clientY - box.top) * doc.h) / box.height };
}

// renders the document again at the target size, so edges stay sharp
export function exportImage(doc: Doc, images: Map<string, HTMLImageElement>, type: string, quality: number, scale: number, name: string) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(doc.w * scale);
  canvas.height = Math.round(doc.h * scale);
  const ctx = canvas.getContext("2d")!;
  ctx.scale(scale, scale);
  render(ctx, doc, images, false, scale);
  if (type === "image/jpeg") {
    // JPG has no transparency: paint white behind the finished artwork
    ctx.globalCompositeOperation = "destination-over";
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, doc.w, doc.h);
  }
  canvas.toBlob((blob) => {
    if (!blob) return;
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `${name}.${type.split("/")[1]}`;
    link.click();
  }, type, quality);
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
const hasNumbers = (v: unknown, keys: string[]) => isRecord(v) && keys.every((k) => Number.isFinite(v[k]));

function isLayer(v: unknown): v is Layer {
  if (!isRecord(v) || !hasNumbers(v, ["x", "y", "w", "h", "rot", "opacity"]) || !hasNumbers(v.adj, Object.keys(noAdj))) return false;
  if (![v.id, v.name, v.blend].every((s) => typeof s === "string")) return false;
  if (![v.flipX, v.flipY, v.visible, v.locked].every((b) => typeof b === "boolean")) return false;
  switch (v.type) {
    case "image": return typeof v.src === "string" && hasNumbers(v.crop, ["l", "t", "r", "b"]);
    case "text": return typeof v.text === "string" && typeof v.color === "string";
    case "rect":
    case "ellipse": return typeof v.color === "string";
    default: return false;
  }
}

export function isDoc(v: unknown): v is Doc {
  return isRecord(v) && hasNumbers(v, ["w", "h"]) && (v.w as number) > 0 && (v.h as number) > 0 && Array.isArray(v.layers) && v.layers.every(isLayer);
}
