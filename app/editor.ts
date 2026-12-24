export interface Layer {
  id: string; type: "image" | "text" | "rect" | "ellipse"; name: string;
  x: number; y: number; w: number; h: number; rot: number; flipX: boolean; flipY: boolean;
  visible: boolean; locked: boolean; opacity: number; blend: GlobalCompositeOperation;
  src?: string; text: string; color: string;
  crop: { l: number; t: number; r: number; b: number };
  adj: { brightness: number; contrast: number; saturate: number; blur: number; grayscale: number; sepia: number };
}
export interface Doc { w: number; h: number; layers: Layer[] }

export const noAdj = { brightness: 100, contrast: 100, saturate: 100, blur: 0, grayscale: 0, sepia: 0 };
export const presets = {
  Original: noAdj,
  Vivid: { ...noAdj, contrast: 115, saturate: 150 },
  "B&W": { ...noAdj, grayscale: 100, contrast: 110 },
  Vintage: { ...noAdj, sepia: 60, contrast: 90, brightness: 105 },
};

export const newLayer = (type: Layer["type"], doc: Doc, extra: Partial<Layer> = {}): Layer => ({
  id: crypto.randomUUID(), type, name: type, x: doc.w / 2, y: doc.h / 2, w: doc.w / 3, h: type === "text" ? doc.h / 8 : doc.h / 3,
  rot: 0, flipX: false, flipY: false, visible: true, locked: false, opacity: 1, blend: "source-over",
  text: "Your text", color: "#e11d48", crop: { l: 0, t: 0, r: 0, b: 0 }, adj: noAdj, ...extra,
});

export function render(ctx: CanvasRenderingContext2D, doc: Doc, images: Map<string, HTMLImageElement>, original = false) {
  for (const l of doc.layers) {
    if (!l.visible) continue;
    const a = original ? noAdj : l.adj;
    ctx.save();
    ctx.globalAlpha = l.opacity;
    ctx.globalCompositeOperation = l.blend;
    ctx.filter = `brightness(${a.brightness}%) contrast(${a.contrast}%) saturate(${a.saturate}%) blur(${a.blur}px) grayscale(${a.grayscale}%) sepia(${a.sepia}%)`;
    ctx.translate(l.x, l.y);
    ctx.rotate((l.rot * Math.PI) / 180);
    ctx.scale(l.flipX ? -1 : 1, l.flipY ? -1 : 1);
    ctx.fillStyle = l.color;
    if (l.type === "image") {
      const img = images.get(l.src!);
      const c = l.crop;
      if (img?.complete) ctx.drawImage(img, img.width * c.l, img.height * c.t, img.width * (1 - c.l - c.r), img.height * (1 - c.t - c.b), -l.w / 2, -l.h / 2, l.w, l.h);
    } else if (l.type === "rect") ctx.fillRect(-l.w / 2, -l.h / 2, l.w, l.h);
    else if (l.type === "ellipse") {
      ctx.beginPath(); ctx.ellipse(0, 0, l.w / 2, l.h / 2, 0, 0, Math.PI * 2); ctx.fill();
    } else {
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
