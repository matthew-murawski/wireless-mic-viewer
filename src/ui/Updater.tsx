import { useEffect, useState } from "react";
import { isDesktop } from "../storage/source";

type Found = { version: string; install: (onProgress: (fraction: number | null) => void) => Promise<void> };

type State =
  | { kind: "idle" }
  | { kind: "available"; found: Found }
  | { kind: "installing"; version: string; fraction: number | null }
  | { kind: "failed"; message: string };

const RECHECK_MS = 6 * 60 * 60 * 1000;

/** Asks GitHub for a newer release. Returns null when there is none, or when this is not the desktop app. */
async function findUpdate(): Promise<Found | null> {
  if (!isDesktop()) return null;
  const { check } = await import("@tauri-apps/plugin-updater");
  const update = await check();
  if (!update) return null;
  return {
    version: update.version,
    install: async (onProgress) => {
      let total = 0;
      let done = 0;
      await update.downloadAndInstall((event) => {
        if (event.event === "Started") total = event.data.contentLength ?? 0;
        if (event.event === "Progress") {
          done += event.data.chunkLength;
          onProgress(total > 0 ? Math.min(1, done / total) : null);
        }
      });
      const { relaunch } = await import("@tauri-apps/plugin-process");
      await relaunch();
    }
  };
}

/** A small pill in the top bar when a new version is out. One click saves, installs and restarts. */
export function UpdatePill({ beforeInstall }: { beforeInstall: () => Promise<void> }) {
  const [state, setState] = useState<State>({ kind: "idle" });

  useEffect(() => {
    let cancelled = false;
    const look = () =>
      findUpdate()
        .then((found) => {
          if (!cancelled && found) setState((s) => (s.kind === "idle" ? { kind: "available", found } : s));
        })
        .catch(() => undefined); // offline or GitHub unreachable: try again later, quietly
    void look();
    const timer = window.setInterval(look, RECHECK_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  if (state.kind === "idle") return null;

  if (state.kind === "failed") {
    return (
      <button type="button" className="update-pill failed" title={state.message} onClick={() => setState({ kind: "idle" })}>
        Update failed
      </button>
    );
  }

  if (state.kind === "installing") {
    const pct = state.fraction === null ? "" : ` ${Math.round(state.fraction * 100)}%`;
    return (
      <div className="update-pill busy" role="status">
        Updating{pct}
      </div>
    );
  }

  const { found } = state;
  return (
    <button
      type="button"
      className="update-pill"
      title={`Version ${found.version} is available. Your work is saved first, then Wireless Mic Viewer restarts.`}
      onClick={async () => {
        setState({ kind: "installing", version: found.version, fraction: null });
        try {
          await beforeInstall();
          await found.install((fraction) => setState({ kind: "installing", version: found.version, fraction }));
        } catch (error) {
          setState({ kind: "failed", message: error instanceof Error ? error.message : String(error) });
        }
      }}
    >
      Update to {found.version}
    </button>
  );
}
