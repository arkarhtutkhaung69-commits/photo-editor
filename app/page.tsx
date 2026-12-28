"use client";

import { PointerEvent as RPE, useEffect, useRef, useState } from "react";
import { Doc, Layer, LayerPatch, applyPatch, db, exportImage, isDoc, newImage, newShape, noAdj, presets, render, toDocPoint, toLayerSpace } from "./editor";

const empty: Doc = { w: 1200, h: 800, layers: [] };
const sliderMax: Record<keyof typeof noAdj, number> = { brightness: 200, contrast: 200, saturate: 200, blur: 20, grayscale: 100, sepia: 100 };
const cropSides = { l: "left", r: "right", t: "top", b: "bottom" } as const;
const blendModes = ["source-over", "multiply", "screen", "overlay", "darken", "lighten", "difference"];
const nudges: Record<string, readonly [number, number]> = {
  arrowright: [5, 0], arrowleft: [-5, 0], arrowdown: [0, 5], arrowup: [0, -5],
};

function Slider({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (n: number) => void }) {
  return (
    <label className="flex items-center gap-2">
      <span className="w-20 capitalize">{label}</span>
      <input className="min-w-0 flex-1" type="range" min={min} max={max} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );
}

type Drag = { mode: "move" | "size" | "rotate" | "pan"; x: number; y: number; layer?: Layer };

export default function PhotoEditor() {
  const [hist, setHist] = useState({ items: [{ label: "New project", doc: empty }], i: 0 });
  const [draft, setDraft] = useState<Doc | null>(null);
  const [sel, setSel] = useState("");
  const [view, setView] = useState({ z: 0.5, x: 0, y: 0 });
  const [compare, setCompare] = useState(false);
  const [split, setSplit] = useState(50);
  const [dark, setDark] = useState(true);
  const [out, setOut] = useState({ type: "image/png", quality: 0.9, scale: 1 });
  const [name, setName] = useState("My project");
  const [saved, setSaved] = useState<string[]>([]);
  const [status, setStatus] = useState("");
  const [loaded, setLoaded] = useState(0);
  const canvas = useRef<HTMLCanvasElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const images = useRef(new Map<string, HTMLImageElement>());
  const drag = useRef<Drag | null>(null);
  const lastKey = useRef("");

  const doc = draft ?? hist.items[hist.i].doc;
  const layer = doc.layers.find((l) => l.id === sel);

  // repeated changes with the same key (one slider drag) replace the last history step
  const commit = (label: string, next: Doc, key = "") => {
    const merge = key !== "" && key === lastKey.current;
    lastKey.current = key;
    setHist((h) => {
      const items = h.items.slice(0, merge && h.i > 0 ? h.i : h.i + 1).concat({ label, doc: next });
      return { items, i: items.length - 1 };
    });
    setDraft(null);
  };
  const patch = (label: string, p: LayerPatch) => {
    if (!layer || (layer.locked && !("locked" in p) && !("visible" in p))) return;
    commit(label, { ...doc, layers: doc.layers.map((l) => (l.id === layer.id ? applyPatch(l, p) : l)) }, layer.id + label);
  };
  const add = (l: Layer, base = doc) => { commit(`Add ${l.type}`, { ...base, layers: [...base.layers, l] }); setSel(l.id); };
  const remove = () => { if (layer && !layer.locked) commit("Delete layer", { ...doc, layers: doc.layers.filter((l) => l.id !== sel) }); };
  const step = (i: number) => { lastKey.current = ""; setHist((h) => ({ ...h, i: Math.max(0, Math.min(h.items.length - 1, i)) })); };
  const fit = (d = doc) => {
    const s = stage.current!;
    setView({ z: Math.min(s.clientWidth / d.w, s.clientHeight / d.h) * 0.9, x: 0, y: 0 });
  };
  const zoom = (f: number) => setView((v) => ({ ...v, z: Math.min(8, Math.max(0.05, v.z * f)) }));

  const openImage = (file?: File) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const src = reader.result as string;
      const img = new Image();
      img.onload = () => {
        images.current.set(src, img);
        const first = doc.layers.length === 0;
        const base = first ? { ...doc, w: img.width, h: img.height } : doc;
        const k = first ? 1 : Math.min(1, base.w / img.width / 2);
        add(newImage(base, file.name, src, img.width * k, img.height * k), base);
        if (first) fit(base);
      };
      img.src = src;
    };
    reader.readAsDataURL(file);
  };

  // a released pointer or key, or leaving a field, ends the current history step
  useEffect(() => {
    const endStep = (e: Event) => {
      if (e instanceof KeyboardEvent && !e.key.startsWith("Arrow")) return;
      lastKey.current = "";
    };
    const events = ["pointerup", "keyup", "focusout"];
    events.forEach((name) => window.addEventListener(name, endStep));
    return () => events.forEach((name) => window.removeEventListener(name, endStep));
  }, []);

  useEffect(() => {
    doc.layers.forEach((l) => {
      if (l.type !== "image" || images.current.has(l.src)) return;
      const img = new Image();
      img.onload = () => setLoaded((n) => n + 1);
      img.src = l.src;
      images.current.set(l.src, img);
    });
    const c = canvas.current!;
    c.width = doc.w; c.height = doc.h;
    const ctx = c.getContext("2d")!;
    render(ctx, doc, images.current);
    if (compare) {
      const x = (doc.w * split) / 100;
      ctx.save(); ctx.beginPath(); ctx.rect(0, 0, x, doc.h); ctx.clip();
      ctx.clearRect(0, 0, x, doc.h);
      render(ctx, doc, images.current, true);
      ctx.restore();
      ctx.fillStyle = "#fff"; ctx.fillRect(x - 1 / view.z, 0, 2 / view.z, doc.h);
    } else if (layer?.visible) {
      const s = 10 / view.z;
      ctx.translate(layer.x, layer.y); ctx.rotate((layer.rot * Math.PI) / 180);
      ctx.strokeStyle = ctx.fillStyle = "#3b82f6"; ctx.lineWidth = 2 / view.z;
      ctx.strokeRect(-layer.w / 2, -layer.h / 2, layer.w, layer.h);
      for (const [px, py] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) ctx.fillRect((px * layer.w) / 2 - s / 2, (py * layer.h) / 2 - s / 2, s, s);
      ctx.beginPath(); ctx.arc(0, -layer.h / 2 - 3 * s, s / 1.5, 0, Math.PI * 2); ctx.fill();
    }
  }, [doc, layer, compare, split, view.z, loaded]);

  const point = (e: RPE) => toDocPoint(e.clientX, e.clientY, canvas.current!.getBoundingClientRect(), doc);
  const down = (e: RPE) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = point(e), near = 14 / view.z;
    if (layer && !layer.locked && !compare) {
      const q = toLayerSpace(p.x, p.y, layer);
      if (Math.hypot(q.x, q.y + layer.h / 2 + 30 / view.z) < near) {
        drag.current = { mode: "rotate", ...p, layer };
        return;
      }
      if (Math.abs(Math.abs(q.x) - layer.w / 2) < near && Math.abs(Math.abs(q.y) - layer.h / 2) < near) {
        drag.current = { mode: "size", ...p, layer };
        return;
      }
    }
    const hit = [...doc.layers].reverse().find((l) => {
      const q = toLayerSpace(p.x, p.y, l);
      return l.visible && !l.locked && Math.abs(q.x) <= l.w / 2 && Math.abs(q.y) <= l.h / 2;
    });
    setSel(hit?.id ?? "");
    drag.current = hit ? { mode: "move", ...p, layer: hit } : { mode: "pan", x: e.clientX, y: e.clientY };
  };
  const move = (e: RPE) => {
    const d = drag.current;
    if (!d) return;
    if (d.mode === "pan") {
      const dx = e.clientX - d.x, dy = e.clientY - d.y;
      d.x = e.clientX; d.y = e.clientY;
      return setView((v) => ({ ...v, x: v.x + dx, y: v.y + dy }));
    }
    const p = point(e), l = d.layer!;
    let next: LayerPatch;
    if (d.mode === "move") next = { x: l.x + p.x - d.x, y: l.y + p.y - d.y };
    else if (d.mode === "rotate") next = { rot: Math.round((Math.atan2(p.y - l.y, p.x - l.x) * 180) / Math.PI + 90) };
    else {
      const q = toLayerSpace(p.x, p.y, l);
      const w = Math.max(10, Math.abs(q.x) * 2);
      next = { w, h: e.shiftKey || l.type !== "image" ? Math.max(10, Math.abs(q.y) * 2) : (w * l.h) / l.w };
    }
    setDraft({ ...doc, layers: doc.layers.map((x) => (x.id === l.id ? applyPatch(x, next) : x)) });
  };
  const up = () => { if (draft) commit("Transform layer", draft); drag.current = null; };

  const download = () => exportImage(doc, images.current, out.type, out.quality, out.scale, name);
  const refresh = async () => setSaved(await db<string[]>("readonly", (s) => s.getAllKeys()));
  const save = async () => {
    try { await db("readwrite", (s) => s.put(doc, name)); await refresh(); setStatus(`Saved "${name}"`); }
    catch { setStatus("Could not save. Browser storage may be full."); }
  };
  const load = async (key: string) => {
    try {
      const stored = await db<unknown>("readonly", (s) => s.get(key));
      if (!isDoc(stored)) {
        setStatus(`Could not open "${key}". The saved data is damaged.`);
        return;
      }
      setName(key); setSel(""); commit(`Open ${key}`, stored); fit(stored);
    } catch {
      setStatus(`Could not open "${key}".`);
    }
  };
  useEffect(() => {
    db<string[]>("readonly", (s) => s.getAllKeys()).then(setSaved).catch(() => setStatus("Could not read saved projects."));
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey, k = e.key.toLowerCase();
      if (mod && k === "s") { e.preventDefault(); save(); return; }
      if (mod && k === "e") { e.preventDefault(); download(); return; }
      if ((e.target as HTMLElement).matches("input, select, textarea")) return;
      if (mod && k === "z") { e.preventDefault(); step(hist.i + (e.shiftKey ? 1 : -1)); }
      else if (mod) return;
      else if (k === "delete" || k === "backspace") remove();
      else if (k === "t") add(newShape("text", doc));
      else if (k === "r") add(newShape("rect", doc));
      else if (k === "o") add(newShape("ellipse", doc));
      else if (k === "0") fit();
      else if (k === "+" || k === "=") zoom(1.2);
      else if (k === "-") zoom(0.8);
      else if (layer && k.startsWith("arrow")) {
        e.preventDefault();
        const nudge = nudges[k];
        if (nudge) patch("Nudge", { x: layer.x + nudge[0], y: layer.y + nudge[1] });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const cropTo = (ratio: number) => {
    if (layer?.type !== "image") return;
    const img = images.current.get(layer.src);
    if (!img) return;
    const have = img.width / img.height;
    const x = have > ratio ? (1 - ratio / have) / 2 : 0, y = have < ratio ? (1 - have / ratio) / 2 : 0;
    patch("Crop", { crop: { l: x, r: x, t: y, b: y }, h: layer.w / ratio });
  };
  const resize = (w: number, h: number) => {
    if (w < 1 || h < 1) return;
    const sx = w / doc.w, sy = h / doc.h;
    const d = { w, h, layers: doc.layers.map((l) => ({ ...l, x: l.x * sx, y: l.y * sy, w: l.w * sx, h: l.h * sy })) };
    commit("Resize canvas", d, "resize");
  };
  const order = (n: number) => {
    const list = [...doc.layers], i = list.findIndex((l) => l.id === sel), j = i + n;
    if (i < 0 || j < 0 || j >= list.length || layer!.locked) return;
    [list[i], list[j]] = [list[j], list[i]];
    commit("Reorder layers", { ...doc, layers: list });
  };

  return (
    <div className={`flex min-h-screen flex-col text-sm lg:h-screen ${dark ? "bg-zinc-900 text-zinc-100 [color-scheme:dark]" : "bg-zinc-100 text-zinc-900 [color-scheme:light]"}
      [&_button]:rounded [&_button]:border [&_button]:border-zinc-500 [&_button]:px-2 [&_button]:py-1
      [&_select]:rounded [&_select]:border [&_select]:border-zinc-500 [&_select]:p-1 [&_.num]:w-20 [&_.num]:rounded [&_.num]:border [&_.num]:border-zinc-500 [&_.num]:p-1`}>
      <header className="flex flex-wrap items-center gap-2 border-b border-zinc-500 p-2">
        <label className="cursor-pointer rounded bg-blue-600 px-3 py-1 text-white">Open image
          <input hidden type="file" accept="image/*" onChange={(e) => { openImage(e.target.files?.[0]); e.target.value = ""; }} /></label>
        <button onClick={() => add(newShape("text", doc))}>Text</button>
        <button onClick={() => add(newShape("rect", doc))}>Rectangle</button>
        <button onClick={() => add(newShape("ellipse", doc))}>Ellipse</button>
        <button onClick={() => step(hist.i - 1)}>Undo</button>
        <button onClick={() => step(hist.i + 1)}>Redo</button>
        <button onClick={() => zoom(1.2)}>Zoom in</button>
        <button onClick={() => zoom(0.8)}>Zoom out</button>
        <button onClick={() => fit()}>Fit / reset</button>
        <button onClick={() => setCompare(!compare)}>Before/after {compare ? "on" : "off"}</button>
        {compare && <input aria-label="Before after position" type="range" value={split} onChange={(e) => setSplit(Number(e.target.value))} />}
        <button onClick={() => setDark(!dark)}>{dark ? "Light" : "Dark"} mode</button>
        <span>{status}</span>
      </header>
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <div ref={stage} className="relative flex h-[60vh] flex-1 touch-none items-center justify-center overflow-hidden lg:h-auto">
          <canvas ref={canvas} onPointerDown={down} onPointerMove={move} onPointerUp={up}
            className="absolute max-w-none bg-white shadow-lg"
            style={{ width: doc.w * view.z, height: doc.h * view.z, transform: `translate(${view.x}px, ${view.y}px)` }} />
        </div>
        <aside className="w-full space-y-4 overflow-auto border-l border-zinc-500 p-3 lg:w-80">
          <section className="space-y-1">
            <h2 className="font-bold">Canvas size</h2>
            <input className="num" type="number" value={doc.w} onChange={(e) => resize(Number(e.target.value), doc.h)} /> ×{" "}
            <input className="num" type="number" value={doc.h} onChange={(e) => resize(doc.w, Number(e.target.value))} />{" "}
            <select value="" onChange={(e) => { const [w, h] = e.target.value.split("x").map(Number); resize(w, h); }}>
              <option value="">Preset</option><option value="1080x1080">1:1</option><option value="1920x1080">16:9</option><option value="1080x1350">4:5</option>
            </select>
          </section>
          <section className="space-y-1">
            <h2 className="font-bold">Layers</h2>
            {[...doc.layers].reverse().map((l) => (
              <button key={l.id} onClick={() => setSel(l.id)} className={`block w-full truncate text-left ${l.id === sel ? "bg-blue-600 text-white" : ""}`}>
                {l.name}{l.visible ? "" : " (hidden)"}{l.locked ? " (locked)" : ""}
              </button>
            ))}
          </section>
          {layer && (
            <section className="space-y-2">
              <div className="flex flex-wrap gap-1">
                <button onClick={() => order(1)}>Up</button>
                <button onClick={() => order(-1)}>Down</button>
                <button onClick={() => patch("Visibility", { visible: !layer.visible })}>{layer.visible ? "Hide" : "Show"}</button>
                <button onClick={() => patch("Lock", { locked: !layer.locked })}>{layer.locked ? "Unlock" : "Lock"}</button>
                <button onClick={() => patch("Rotate", { rot: layer.rot + 90 })}>Rotate 90°</button>
                <button onClick={() => patch("Flip horizontal", { flipX: !layer.flipX })}>Flip H</button>
                <button onClick={() => patch("Flip vertical", { flipY: !layer.flipY })}>Flip V</button>
                <button onClick={remove}>Delete</button>
              </div>
              <Slider label="opacity" value={layer.opacity * 100} min={0} max={100} onChange={(n) => patch("Opacity", { opacity: n / 100 })} />
              <label>Blend mode <select value={layer.blend} onChange={(e) => patch("Blend mode", { blend: e.target.value as GlobalCompositeOperation })}>
                {blendModes.map((b) => <option key={b} value={b}>{b.replace("source-over", "normal")}</option>)}
              </select></label>
              {layer.type === "text" && <input className="num !w-full" value={layer.text} onChange={(e) => patch("Edit text", { text: e.target.value })} />}
              {layer.type !== "image" && <label className="block">Color <input type="color" value={layer.color} onChange={(e) => patch("Color", { color: e.target.value })} /></label>}
              {layer.type === "image" && (
                <>
                  <h2 className="font-bold">Crop</h2>
                  <div className="flex gap-1">
                    {([["1:1", 1], ["4:3", 4 / 3], ["16:9", 16 / 9]] as const).map(([t, r]) => <button key={t} onClick={() => cropTo(r)}>{t}</button>)}
                    <button onClick={() => patch("Reset crop", { crop: { l: 0, t: 0, r: 0, b: 0 } })}>Reset</button>
                  </div>
                  {(["l", "r", "t", "b"] as const).map((k) => (
                    <Slider key={k} label={cropSides[k]} value={layer.crop[k] * 100} min={0} max={45} onChange={(n) => patch("Crop", { crop: { ...layer.crop, [k]: n / 100 } })} />
                  ))}
                </>
              )}
              <h2 className="font-bold">Adjustments</h2>
              <div className="flex gap-1">{Object.entries(presets).map(([t, adj]) => <button key={t} onClick={() => patch(`Preset ${t}`, { adj })}>{t}</button>)}</div>
              {(Object.keys(noAdj) as (keyof typeof noAdj)[]).map((k) => (
                <Slider key={k} label={k} value={layer.adj[k]} min={0} max={sliderMax[k]} onChange={(n) => patch(k, { adj: { ...layer.adj, [k]: n } })} />
              ))}
            </section>
          )}
          <section className="space-y-1">
            <h2 className="font-bold">Export</h2>
            <select value={out.type} onChange={(e) => setOut({ ...out, type: e.target.value })}>
              <option value="image/png">PNG</option><option value="image/jpeg">JPG</option><option value="image/webp">WebP</option>
            </select>{" "}
            <select value={out.scale} onChange={(e) => setOut({ ...out, scale: Number(e.target.value) })}>
              {[0.5, 1, 2].map((s) => <option key={s} value={s}>{s}x size</option>)}
            </select>{" "}
            <button onClick={download}>Download</button>
            <Slider label="quality" value={out.quality * 100} min={10} max={100} onChange={(n) => setOut({ ...out, quality: n / 100 })} />
          </section>
          <section className="space-y-1">
            <h2 className="font-bold">Projects</h2>
            <input className="num !w-44" value={name} onChange={(e) => setName(e.target.value)} /> <button onClick={save}>Save</button>
            {saved.map((k) => <button key={k} className="block w-full text-left" onClick={() => load(k)}>Open {k}</button>)}
          </section>
          <section>
            <h2 className="font-bold">History</h2>
            <div className="max-h-40 overflow-auto">
              {hist.items.map((h, i) => <button key={i} onClick={() => step(i)} className={`block w-full text-left ${i === hist.i ? "bg-blue-600 text-white" : ""}`}>{h.label}</button>)}
            </div>
          </section>
          <p className="opacity-70">Shortcuts: ⌘Z undo, ⇧⌘Z redo, ⌘S save, ⌘E export, T text, R rectangle, O ellipse, Delete, arrows move, +/- zoom, 0 fit.</p>
        </aside>
      </div>
    </div>
  );
}
