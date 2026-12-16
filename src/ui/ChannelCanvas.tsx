import { useEffect, useRef } from "react";

import type { TileCache } from "../app/tiles";
import { heightBucket, secondsPerPixel, TILE_PX, visibleTiles } from "../domain/view";

export interface SpecSettings {
  fmax: number;
  window: number;
}

interface Props {
  cache: TileCache;
  path: string;
  /** Channel within the file, from 0. */
  fileChannel: number;
  width: number;
  height: number;
  t0: number;
  zoom: number;
  duration: number;
  spec: SpecSettings;
  /** Bumped by the cache when tiles arrive or colours change. */
  version: number;
  visible: boolean;
}

/** One channel's spectrogram for the current view, drawn from cached tiles. */
export function ChannelCanvas({ cache, path, fileChannel, width, height, t0, zoom, duration, spec, version, visible }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || width <= 0 || height <= 0) return;
    const dpr = window.devicePixelRatio || 1;
    const W = Math.round(width * dpr);
    const H = Math.round(height * dpr);
    if (canvas.width !== W || canvas.height !== H) {
      canvas.width = W;
      canvas.height = H;
    }
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#0c0e11";
    ctx.fillRect(0, 0, W, H);
    if (!visible) return;
    const spp = secondsPerPixel(zoom);
    const hb = heightBucket(H, height > 200 ? 1024 : 512);
    const tiles = visibleTiles(t0, width, zoom, duration);
    // One tile either side, so short scrolls find their tiles ready.
    const extra = tiles.length ? [tiles[0].index - 1, tiles[tiles.length - 1].index + 1].filter((i) => i >= 0 && i * TILE_PX * spp < duration) : [];
    ctx.imageSmoothingEnabled = true;
    const request = (index: number) => {
      const tt0 = index * TILE_PX * spp;
      const key = `${path}|${fileChannel}|${zoom}|${index}|${hb}|${spec.fmax}|${spec.window}`;
      return { tt0, tile: cache.get(key, path, { t0: tt0, t1: tt0 + TILE_PX * spp, width: TILE_PX, height: hb, fmax: spec.fmax, window: spec.window, zeroPad: 4, channel: fileChannel }) };
    };
    for (const t of tiles) {
      const { tt0, tile } = request(t.index);
      if (!tile) continue;
      const x = ((tt0 - t0) / spp) * dpr;
      ctx.drawImage(tile, Math.floor(x), 0, Math.ceil(TILE_PX * dpr) + 1, H);
    }
    for (const i of extra) request(i);
    // Past the end of the recording.
    const endX = ((duration - t0) / spp) * dpr;
    if (endX < W) {
      ctx.fillStyle = "#1b1d22";
      ctx.fillRect(Math.max(0, endX), 0, W, H);
    }
  }, [cache, path, fileChannel, width, height, t0, zoom, duration, spec.fmax, spec.window, version, visible]);

  return <canvas ref={ref} className="spec-canvas" style={{ width, height }} />;
}
