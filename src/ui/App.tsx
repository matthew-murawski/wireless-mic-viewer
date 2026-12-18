import { useCallback, useEffect, useState } from "react";

import { useCatalog } from "../app/useCatalog";
import { useProvenance } from "../app/useProvenance";
import { CATALOG_PREFIX, useSession, type Remembered } from "../app/useSession";
import { formatDay } from "../domain/catalog";
import { labelSetsFor, versionLabel, type Provenance } from "../domain/provenance";
import { combinedOrder, type LabelSet } from "../domain/session";
import { formatTime } from "../domain/view";
import { baseName, joinPath } from "../storage/source";
import { AlgorithmsPage } from "./AlgorithmsPage";
import { Home } from "./Home";
import { Icon } from "./Icon";
import { UpdatePill } from "./Updater";
import { Viewer, type ViewerSettings } from "./Viewer";

const SETTINGS_KEY = "wmv.settings";
const DEFAULTS: ViewerSettings = { gainDb: 40, rangeDb: 55, fmax: 20000, rowH: 34, showMap: false };

function loadSettings(): ViewerSettings {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}") };
  } catch {
    return DEFAULTS;
  }
}

export function App() {
  const s = useSession();
  const c = useCatalog(s.source);
  const prov = useProvenance(s.source, c.catalog?.folder ?? null);
  // The Algorithms page, when open: the algorithm to show and the label sets to mark.
  const [algorithms, setAlgorithms] = useState<{ start: string | null; highlight: string[] } | null>(null);
  const closeAlgorithms = useCallback(() => setAlgorithms(null), []);
  const [settings, setSettings] = useState<ViewerSettings>(loadSettings);
  const [menu, setMenu] = useState<"session" | "settings" | null>(null);
  // The denoised view is for looking and listening. Every session opens on the original recording.
  const [denoisedFor, setDenoisedFor] = useState<string | null>(null);
  const onSettings = useCallback((patch: Partial<ViewerSettings>) => setSettings((v) => ({ ...v, ...patch })), []);
  useEffect(() => localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)), [settings]);
  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent) => !(e.target as HTMLElement).closest(".popover-anchor") && setMenu(null);
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [menu]);
  // [ and ] step through the label sets, to compare runs of the detector on the same calls.
  const { session: current, chooseLabelSet } = s;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLTextAreaElement) return;
      if ((e.key !== "[" && e.key !== "]") || !current || current.labelSets.length < 2) return;
      const i = current.labelSets.findIndex((x) => x.key === current.labelSetKey);
      const n = current.labelSets.length;
      void chooseLabelSet(current.labelSets[(i + (e.key === "]" ? 1 : -1) + n) % n].key);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [current, chooseLabelSet]);

  const folder = current?.folder ?? null;
  const canDenoise = !!current?.denoised;
  useEffect(() => setDenoisedFor(null), [folder]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLTextAreaElement) return;
      if (canDenoise && !e.ctrlKey && !e.altKey && !e.metaKey && !e.repeat && e.key.toLowerCase() === "d") setDenoisedFor((v) => (v ? null : folder));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [folder, canDenoise]);

  if (!s.source) return <div className="shell center muted">{s.error ?? "Starting…"}</div>;

  // Over everything else, so an open session keeps its place underneath.
  const algorithmsPage = algorithms && (
    <div className="page-over">
      <AlgorithmsPage
        provenance={prov.provenance}
        folder={prov.folder}
        isDefault={prov.isDefault}
        loading={prov.loading}
        error={prov.error}
        start={algorithms.start}
        highlight={algorithms.highlight}
        onReload={() => void prov.reload()}
        onChooseFolder={() => void prov.chooseFolder()}
        onUseDefault={prov.useDefault}
        onClose={closeAlgorithms}
      />
    </div>
  );
  const openAlgorithms = () => (setMenu(null), void prov.reload(), setAlgorithms({ start: null, highlight: [] }));

  // Recent sessions open from the catalog or from their folder; ones the catalog no longer has are left out.
  const inCatalog = (r: Remembered) => (r.folder.startsWith(CATALOG_PREFIX) ? c.catalog?.byId.get(r.folder.slice(CATALOG_PREFIX.length)) : undefined);
  const recent = s.recent
    .filter((r) => !r.folder.startsWith(CATALOG_PREFIX) || inCatalog(r))
    .map((r) => {
      const found = inCatalog(r);
      return {
        key: r.folder,
        name: r.name,
        detail: found ? formatDay(found.date) : baseName(r.folder),
        open: () => void (found ? s.openCatalogSession(c.catalog!, found) : s.openFolder(r.folder))
      };
    });

  const session = s.session;
  if (!session && c.loading) return <div className="shell center muted">Reading the catalog…</div>;
  if (!session && c.catalog) {
    const problem = s.error ?? c.error;
    return (
      <>
        <Home catalog={c.catalog} busy={s.busy} recent={recent} onOpen={(x) => void s.openCatalogSession(c.catalog!, x)} onOpenFolder={s.pickAndOpen} onChooseCatalog={c.chooseFolder} onAlgorithms={openAlgorithms} />
        {algorithmsPage}
        {problem && (
          <div className="toast" onClick={() => (s.setError(null), c.setError(null))}>
            {problem}
          </div>
        )}
      </>
    );
  }
  if (!session) {
    return (
      <div className="shell center">
        <div className="setup">
          <h1>Wireless Mic Viewer</h1>
          <p className="muted">Open a folder of wireless mic recordings, one .wav per mic. Detector labels in the same folder load with it.</p>
          <button type="button" className="primary big" onClick={s.pickAndOpen} disabled={!!s.busy}>
            <Icon name="folder" /> Open recording folder
          </button>
          {s.busy && <p className="muted">{s.busy}</p>}
          {(s.error ?? c.error) && <p className="error-text">{s.error ?? c.error}</p>}
          <button type="button" className="link-btn" onClick={c.chooseFolder}>
            Choose catalog folder…
          </button>
          <button type="button" className="link-btn" onClick={openAlgorithms}>
            Algorithms…
          </button>
          {recent.length > 0 && (
            <div className="recent">
              <div className="popover-title">Recent sessions</div>
              {recent.map((r) => (
                <button key={r.key} type="button" className="menu-item" onClick={r.open}>
                  <span>{r.name}</span>
                  <span className="muted small">{r.detail}</span>
                </button>
              ))}
            </div>
          )}
          {s.source.kind === "demo" && <p className="muted small">Running in a browser: this opens a made-up demo session.</p>}
        </div>
        {algorithmsPage}
      </div>
    );
  }

  const denoised = !!session.denoised && denoisedFor === session.folder;
  const set = session.labelSets.find((x) => x.key === session.labelSetKey);
  const madeBy = prov.provenance && set ? provenanceOf(prov.provenance, session.catalog ? session.folder.slice(CATALOG_PREFIX.length) : null, set) : null;
  return (
    <div className="shell">
      <header className="topbar">
        <div className="topbar-side">
          {c.catalog && (
            <button type="button" className="icon-btn" aria-label="Back to all recordings" title="Back to all recordings" onClick={() => (setMenu(null), s.closeSession())}>
              <Icon name="chevronLeft" />
            </button>
          )}
          <div className="popover-anchor">
            <button type="button" className="room-btn" onClick={() => setMenu(menu === "session" ? null : "session")}>
              {session.name}
              <Icon name="chevronDown" size={14} />
            </button>
            {menu === "session" && (
              <div className="popover left">
                <button type="button" className="menu-item" onClick={() => (setMenu(null), s.pickAndOpen())}>
                  Open recording folder…
                </button>
                {!session.catalog && (
                  <button type="button" className="menu-item" onClick={() => (setMenu(null), s.chooseLabelFolder())}>
                    Choose labels folder…
                  </button>
                )}
                <button type="button" className="menu-item" onClick={openAlgorithms}>
                  Algorithms…
                </button>
                {recent.filter((r) => r.key !== session.folder).length > 0 && <div className="sep" />}
                {recent
                  .filter((r) => r.key !== session.folder)
                  .slice(0, 6)
                  .map((r) => (
                    <button key={r.key} type="button" className="menu-item" onClick={() => (setMenu(null), r.open())}>
                      {r.name}
                    </button>
                  ))}
                <div className="sep" />
                <div className="popover-title mono">{session.catalog ? session.channels[0]?.path : session.folder}</div>
              </div>
            )}
          </div>
          <span className="muted small nowrap">
            {session.catalog && `${session.catalog.title} · `}
            {session.channels.length} mics · {formatTime(session.duration, 0)} · {(session.sampleRate / 1000).toFixed(0)} kHz
          </span>
        </div>

        <div className="topbar-mid">
          {session.labelSets.length > 1 ? (
            <label className="select-pill">
              <Icon name="tag" size={14} />
              <select value={session.labelSetKey ?? ""} title="Label set ( [ and ] switch sets )" onChange={(e) => s.chooseLabelSet(e.target.value)} aria-label="Label set">
                {session.labelSets.map((x) => (
                  <option key={x.key} value={x.key}>
                    {session.labelFolders.length > 1 && x.folder ? `${baseName(x.folder)} / ` : ""}
                    {x.kind === "catalog" ? x.tag : x.kind === "per-channel" ? `${x.tag} (${x.files.length} files)` : x.files[0].file}
                  </option>
                ))}
              </select>
            </label>
          ) : session.catalog ? (
            <span className="muted nowrap">{set ? `${set.tag} labels · ${session.labels.length}` : "No labels"}</span>
          ) : (
            <button type="button" className="ghost-btn" onClick={s.chooseLabelFolder} title={session.labelFolder ?? "No labels loaded"}>
              <Icon name="tag" size={14} />
              {set ? `${set.kind === "per-channel" ? set.tag : "Labels"} · ${session.labels.length}` : "Add labels…"}
            </button>
          )}
          {madeBy &&
            (madeBy.rows.length ? (
              madeBy.algorithms.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  className="made-by"
                  title={`These labels were made by ${a.id}${a.generated ? `, ${a.generated}` : ""}. Click for the algorithm's details.`}
                  onClick={() => setAlgorithms({ start: a.id, highlight: madeBy.rows.map((r) => r.label_set_id) })}
                >
                  <Icon name="layers" size={14} />
                  {a.label}
                </button>
              ))
            ) : (
              <button type="button" className="made-by unknown" title="label_sets.csv has no row for these labels" onClick={() => setAlgorithms({ start: null, highlight: [] })}>
                <Icon name="layers" size={14} />
                No provenance record
              </button>
            ))}
          {!session.catalog && (
            <label className="slider-pill">
              <Icon name="rows" size={15} />
              Row height
              <input type="range" min={18} max={120} step={2} value={settings.rowH} onChange={(e) => onSettings({ rowH: Number(e.target.value) })} aria-label="Row height" />
              <span className="mono muted">{settings.rowH}px</span>
            </label>
          )}
        </div>

        <div className="topbar-side right">
          <UpdatePill beforeInstall={async () => undefined} />
          {session.denoised && (
            <button type="button" className={`toggle-btn${denoised ? " on" : ""}`} aria-pressed={denoised} title="Show and play the denoised copies (D). Short calls during bumps can be missing from them." onClick={() => setDenoisedFor(denoised ? null : session.folder)}>
              <Icon name="denoise" size={15} /> Denoised
            </button>
          )}
          <button type="button" className={`toggle-btn${settings.showMap ? " on" : ""}`} aria-pressed={settings.showMap} onClick={() => onSettings({ showMap: !settings.showMap })}>
            <Icon name="map" size={15} /> Session map
          </button>
          <div className="popover-anchor">
            <button type="button" className="icon-btn" aria-label="Display settings" onClick={() => setMenu(menu === "settings" ? null : "settings")}>
              <Icon name="settings" />
            </button>
            {menu === "settings" && (
              <div className="popover settings">
                <div className="popover-title">Spectrogram</div>
                <label className="field">
                  <span>Gain</span>
                  <input type="range" min={0} max={80} value={settings.gainDb} onChange={(e) => onSettings({ gainDb: Number(e.target.value) })} />
                  <span className="mono">{settings.gainDb} dB</span>
                </label>
                <label className="field">
                  <span>Range</span>
                  <input type="range" min={20} max={120} value={settings.rangeDb} onChange={(e) => onSettings({ rangeDb: Number(e.target.value) })} />
                  <span className="mono">{settings.rangeDb} dB</span>
                </label>
                <label className="field">
                  <span>Top</span>
                  <select value={settings.fmax} onChange={(e) => onSettings({ fmax: Number(e.target.value) })}>
                    {[12000, 16000, 20000, 24000, 32000, 48000].filter((f) => f <= session.sampleRate / 2).map((f) => (
                      <option key={f} value={f}>
                        {f / 1000} kHz
                      </option>
                    ))}
                  </select>
                  <span />
                </label>
                {!session.catalog && (
                  <>
                    <div className="sep" />
                    <div className="popover-title">Mic map</div>
                    <div className="small mono wrap muted">{s.micMapFolder ?? "No folder chosen"}</div>
                    <button type="button" className="ghost-btn bordered" onClick={s.chooseMicMapFolder}>
                      {s.micMapFolder ? "Change folder…" : "Choose mic map folder…"}
                    </button>
                    <label className="field">
                      <span>Date</span>
                      <input type="date" value={s.micMapDate ?? ""} onChange={(e) => s.setMicMapDate(e.target.value || null)} />
                      <span />
                    </label>
                    <div className="small muted">{s.micMap ? `Room ${s.micMap.room}, ${s.micMap.places.size} mics placed` : s.micMapNote}</div>
                  </>
                )}
                {session.combinedFile && <CombinedOrder mics={session.combinedMics} defaults={session.channels.map((c) => c.mic)} onApply={s.setCombinedMics} />}
              </div>
            )}
          </div>
        </div>
      </header>

      {session.catalog?.warnings.map((w) => (
        <div key={w} className="notice">
          {w}
        </div>
      ))}
      {session.unmatchedLabels > 0 && (
        <div className="notice">
          {session.unmatchedLabels} labels name a channel with no mic. Check the combined file's channel order in Settings.
        </div>
      )}
      {s.error && (
        <div className="toast" onClick={() => s.setError(null)}>
          {s.error}
        </div>
      )}
      <Viewer
        key={session.folder}
        source={s.source}
        session={session}
        denoised={denoised}
        micMap={s.micMap}
        micMapNote={s.micMapNote}
        settings={settings}
        onSettings={onSettings}
        onChooseMicMapFolder={s.chooseMicMapFolder}
      />
      {algorithmsPage}
    </div>
  );
}

/** The label_sets.csv rows for the labels on screen, and the algorithms that made them. */
function provenanceOf(p: Provenance, catalogId: string | null, set: LabelSet) {
  const rows = labelSetsFor(p, {
    catalogId,
    kind: catalogId ? set.key : null,
    folder: set.folder ?? null,
    files: set.folder ? set.files.map((f) => joinPath(set.folder!, f.file)) : []
  });
  const ids = [...new Set(rows.map((r) => r.algorithm_id))];
  const algorithms = ids.map((id) => {
    const a = p.byId.get(id);
    const times = rows.filter((r) => r.algorithm_id === id && r.generated_at).map((r) => r.generated_at).sort();
    return {
      id,
      label: a ? `${a.name || id} ${versionLabel(a.version)}`.trim() : `${id} (not in algorithms.csv)`,
      generated: times.length ? `generated ${times[times.length - 1].replace("T", " ")}` : ""
    };
  });
  return { rows, algorithms };
}

/**
 * Which mic is in each channel of the combined recording. A combined file doesn't name its channels,
 * so the order is the mic names sorted as text with the reference mic (LK-11B) last, and editable here.
 */
function CombinedOrder({ mics, defaults, onApply }: { mics: string[]; defaults: string[]; onApply: (mics: string[]) => void }) {
  const [text, setText] = useState(mics.join("\n"));
  useEffect(() => setText(mics.join("\n")), [mics]);
  const parsed = text.split(/[\n,]+/).map((m) => m.trim().toUpperCase()).filter(Boolean);
  const changed = parsed.join() !== mics.join();
  const fallback = defaults.length === mics.length && !defaults.every((d) => /^Ch \d+$/.test(d)) ? combinedOrder(defaults, "LK-11B") : mics;
  return (
    <>
      <div className="sep" />
      <div className="popover-title">Combined file channels, in order (ch 1 first)</div>
      <textarea className="order-box mono" rows={6} value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} aria-label="Combined file channel order" />
      <div className="row-gap" style={{ padding: "0 8px" }}>
        <button type="button" className="ghost-btn bordered" disabled={!changed || parsed.length !== mics.length} onClick={() => onApply(parsed)}>
          Apply
        </button>
        <button type="button" className="ghost-btn bordered" onClick={() => setText(fallback.join("\n"))}>
          Default order
        </button>
        <span className="small muted push">{parsed.length}/{mics.length}</span>
      </div>
    </>
  );
}
