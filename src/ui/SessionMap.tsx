import { useEffect, useRef } from "react";

import type { Label } from "../domain/session";
import { formatTime, labelColour } from "../domain/view";

interface Props {
  width: number;
  duration: number;
  /** Track numbers, top to bottom, in the stack's current order. */
  tracks: number[];
  labels: Label[];
  viewStart: number;
  viewEnd: number;
  onJump: (centre: number) => void;
}

const HEIGHT = 96;

/** Every label in the session, one row per channel, with the visible window marked. Click or drag to move. */
export function SessionMap({ width, duration, tracks, labels, viewStart, viewEnd, onJump }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const dragging = useRef(false);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || width <= 0 || duration <= 0) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(HEIGHT * dpr);
    const ctx = canvas.getContext("2d")!;
    ctx.scale(dpr, dpr);
    ctx.fillStyle = "#fafaf9";
    ctx.fillRect(0, 0, width, HEIGHT);
    const rowOf = new Map(tracks.map((t, i) => [t, i]));
    const rh = HEIGHT / Math.max(1, tracks.length);
    ctx.fillStyle = "#f0f0ee";
    for (let i = 1; i < tracks.length; i += 2) ctx.fillRect(0, i * rh, width, rh);
    for (const l of labels) {
      const row = rowOf.get(l.track);
      if (row === undefined) continue;
      ctx.fillStyle = labelColour(l.text);
      const x = (l.onset / duration) * width;
      ctx.fillRect(x, row * rh + rh * 0.15, Math.max(1.5, ((l.offset - l.onset) / duration) * width), Math.max(1, rh * 0.7));
    }
  }, [width, duration, tracks, labels]);

  const jump = (e: React.PointerEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    onJump(((e.clientX - r.left) / r.width) * duration);
  };

  const left = (viewStart / duration) * 100;
  const w = Math.max(0.3, ((viewEnd - viewStart) / duration) * 100);
  const ticks = [0, 0.25, 0.5, 0.75, 1];
  return (
    <div className="session-map">
      <div
        className="session-map-track"
        style={{ height: HEIGHT }}
        onPointerDown={(e) => {
          dragging.current = true;
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          jump(e);
        }}
        onPointerMove={(e) => dragging.current && jump(e)}
        onPointerUp={() => (dragging.current = false)}
      >
        <canvas ref={ref} style={{ width, height: HEIGHT, display: "block" }} />
        <div className="session-map-window" style={{ left: `${left}%`, width: `${w}%` }} />
      </div>
      <div className="session-map-ticks mono">
        {ticks.map((f) => (
          <span key={f}>{formatTime(f * duration, 0)}</span>
        ))}
      </div>
    </div>
  );
}
