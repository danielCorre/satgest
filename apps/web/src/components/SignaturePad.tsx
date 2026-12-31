import { Eraser } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from './ui';

const INK = '#0f172a';

/**
 * Panel de firma manuscrita (ratón, lápiz o dedo). Devuelve la firma como PNG en data URL,
 * que la aplicación valida, reduce y guarda como adjunto privado del ticket.
 *
 * El lienzo ajusta su resolución a su tamaño real en pantalla cada vez que cambia: dentro de un
 * diálogo mide 0 píxeles hasta que el diálogo se abre, y en una tableta cambia al girarla.
 */
export function SignaturePad({ onChange, height = 180 }: { onChange: (dataUrl: string | null) => void; height?: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const last = useRef<{ x: number; y: number } | null>(null);
  const size = useRef({ w: 0, h: 0 });
  const hasInk = useRef(false);
  const [empty, setEmpty] = useState(true);

  /** Adapta el lienzo a su tamaño visible sin perder lo ya firmado. Devuelve false si aún no es visible. */
  const fit = useCallback(() => {
    const c = canvasRef.current;
    if (!c) return false;
    const w = c.clientWidth;
    if (!w) return false;
    if (w === size.current.w && height === size.current.h) return true;
    const ratio = Math.max(window.devicePixelRatio || 1, 1);
    let previous: HTMLCanvasElement | null = null;
    if (hasInk.current && c.width && c.height) {
      previous = document.createElement('canvas');
      previous.width = c.width;
      previous.height = c.height;
      previous.getContext('2d')!.drawImage(c, 0, 0);
    }
    c.width = Math.round(w * ratio);
    c.height = Math.round(height * ratio);
    const ctx = c.getContext('2d')!;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, height);
    if (previous) ctx.drawImage(previous, 0, 0, size.current.w, size.current.h);
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = INK;
    size.current = { w, h: height };
    return true;
  }, [height]);

  useEffect(() => {
    const c = canvasRef.current!;
    hasInk.current = false;
    size.current = { w: 0, h: 0 };
    setEmpty(true);
    onChange(null);
    fit();
    const ro = new ResizeObserver(() => fit());
    ro.observe(c);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fit]);

  const pos = (e: React.PointerEvent) => {
    const r = canvasRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const start = (e: React.PointerEvent) => {
    if (!fit()) return;
    e.preventDefault();
    canvasRef.current!.setPointerCapture(e.pointerId);
    drawing.current = true;
    last.current = pos(e);
    const ctx = canvasRef.current!.getContext('2d')!;
    ctx.beginPath();
    ctx.arc(last.current.x, last.current.y, 1.1, 0, Math.PI * 2);
    ctx.fillStyle = INK;
    ctx.fill();
    hasInk.current = true;
  };
  const move = (e: React.PointerEvent) => {
    if (!drawing.current || !last.current) return;
    const p = pos(e);
    const ctx = canvasRef.current!.getContext('2d')!;
    ctx.beginPath();
    ctx.moveTo(last.current.x, last.current.y);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    last.current = p;
  };
  const end = () => {
    if (!drawing.current) return;
    drawing.current = false;
    last.current = null;
    const c = canvasRef.current!;
    if (!c.width || !c.height) return;
    setEmpty(false);
    onChange(c.toDataURL('image/png'));
  };
  const clear = () => {
    const c = canvasRef.current!;
    const ctx = c.getContext('2d')!;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.restore();
    hasInk.current = false;
    setEmpty(true);
    onChange(null);
  };

  return (
    <div>
      <div className="relative rounded-md border-2 border-dashed border-slate-300 bg-white">
        <canvas
          ref={canvasRef}
          style={{ height, touchAction: 'none' }}
          className="block w-full cursor-crosshair rounded-md"
          onPointerDown={start}
          onPointerMove={move}
          onPointerUp={end}
          onPointerCancel={end}
          onPointerLeave={end}
          aria-label="Área de firma"
        />
        {empty && <p className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-slate-400">Firme aquí</p>}
        <div className="pointer-events-none absolute right-6 bottom-8 left-6 border-b border-slate-300" />
      </div>
      <div className="mt-1 flex justify-end">
        <Button size="sm" variant="ghost" icon={<Eraser className="size-3.5" />} onClick={clear} disabled={empty}>
          Borrar firma
        </Button>
      </div>
    </div>
  );
}
