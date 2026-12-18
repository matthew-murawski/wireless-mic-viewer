import { useEffect, useState } from "react";

import { ALGORITHM_COLUMNS, columnTitle, lineage, reviewLevel, versionLabel, type Algorithm, type LabelSetRow, type Provenance, type Run } from "../domain/provenance";
import { Icon } from "./Icon";

interface Props {
  provenance: Provenance | null;
  folder: string | null;
  isDefault: boolean;
  loading: boolean;
  error: string | null;
  /** The algorithm to show first, e.g. the one that made the open session's labels. */
  start: string | null;
  /** Label sets to mark, e.g. the open session's. */
  highlight: string[];
  onReload: () => void;
  onChooseFolder: () => void;
  onUseDefault: () => void;
  onClose: () => void;
}

/** Fields shown in the header or the lineage line rather than the facts list. */
const IN_HEADER = new Set(["algorithm_id", "name", "version", "parent_id", "status"]);

/**
 * Every labeling algorithm in the provenance sheets, what it is, and the label sets it made,
 * grouped by run. Read only: the sheets are edited as files.
 */
export function AlgorithmsPage({ provenance: p, folder, isDefault, loading, error, start, highlight, onReload, onChooseFolder, onUseDefault, onClose }: Props) {
  const [chosen, setChosen] = useState<string | null>(start);
  useEffect(() => setChosen(start), [start]);
  useEffect(() => {
    // Caught first and kept from the viewer underneath, so Space doesn't play and keys don't edit labels.
    const onKey = (e: KeyboardEvent) => {
      e.stopPropagation();
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const algorithms = p?.algorithms ?? [];
  const current = (chosen && p?.byId.get(chosen)) || algorithms[0] || null;
  const count = (id: string) => p?.runs.get(id)?.reduce((n, r) => n + r.sets.length, 0) ?? 0;

  return (
    <div className="shell">
      <header className="topbar">
        <div className="topbar-side">
          <button type="button" className="icon-btn" aria-label="Back" title="Back (Esc)" onClick={onClose}>
            <Icon name="chevronLeft" />
          </button>
          <span className="room-btn">Algorithms</span>
          <span className="muted small nowrap">{p ? `${algorithms.length} algorithms · ${p.labelSets.length} label sets` : ""}</span>
        </div>
        <div className="topbar-side right">
          <span className="muted small mono provenance-folder" title={folder ?? ""}>
            {folder ?? "No provenance folder"}
          </span>
          <button type="button" className="ghost-btn bordered" onClick={onReload} disabled={!folder || loading}>
            {loading ? "Reading…" : "Reload"}
          </button>
          <button type="button" className="ghost-btn bordered" onClick={onChooseFolder}>
            Change folder…
          </button>
          {!isDefault && (
            <button type="button" className="ghost-btn bordered" onClick={onUseDefault}>
              Use catalog's
            </button>
          )}
        </div>
      </header>

      {error && <div className="notice">{error}</div>}
      {p && p.problems.length > 0 && (
        <details className="notice">
          <summary>
            {p.problems.length === 1 ? "1 thing" : `${p.problems.length} things`} in the sheets to check
          </summary>
          <ul className="problem-list">
            {p.problems.map((x, i) => (
              <li key={i}>
                <span className="mono">{x.sheet}</span>: {x.text}
              </li>
            ))}
          </ul>
        </details>
      )}

      {!folder ? (
        <div className="center grow muted">Choose the folder with algorithms.csv and label_sets.csv.</div>
      ) : !algorithms.length ? (
        <div className="center grow muted">{loading ? "Reading the sheets…" : `No algorithms in ${folder}/algorithms.csv yet.`}</div>
      ) : (
        <div className="list">
          <div className="tree">
            {algorithms.map((a) => (
              <button key={a.algorithm_id || a.name} type="button" className={`algo-row${a === current ? " on" : ""}`} onClick={() => setChosen(a.algorithm_id)}>
                <span className="algo-row-line">
                  <span className="strong">{a.name || a.algorithm_id}</span>
                  {a.version && <span className="muted">{versionLabel(a.version)}</span>}
                  <StatusChip status={a.status} />
                </span>
                <span className="algo-row-line small muted">
                  <span className="mono">{a.algorithm_id}</span>
                  <span className="push nowrap">{count(a.algorithm_id) === 1 ? "1 label set" : `${count(a.algorithm_id)} label sets`}</span>
                </span>
              </button>
            ))}
          </div>
          <div className="list-detail algo-detail">{current && p && <AlgorithmDetail p={p} a={current} highlight={highlight} onPick={setChosen} />}</div>
        </div>
      )}
    </div>
  );
}

function StatusChip({ status }: { status: string }) {
  if (!status) return null;
  return <span className={`status-chip status-${status.toLowerCase().replace(/[^a-z]/g, "")}`}>{status}</span>;
}

function AlgorithmDetail({ p, a, highlight, onPick }: { p: Provenance; a: Algorithm; highlight: string[]; onPick: (id: string) => void }) {
  const ancestors = lineage(p, a.algorithm_id);
  const children = p.children.get(a.algorithm_id) ?? [];
  const runs = p.runs.get(a.algorithm_id) ?? [];
  const missingParent = a.parent_id && !p.byId.has(a.parent_id);
  return (
    <div className="algo-sections">
      <section>
        <div className="algo-title">
          <h2>{a.name || a.algorithm_id}</h2>
          {a.version && <span className="muted">version {a.version}</span>}
          <StatusChip status={a.status} />
        </div>
        <div className="mono small muted">{a.algorithm_id}</div>
        {(ancestors.length > 0 || missingParent || children.length > 0) && (
          <div className="lineage small">
            {ancestors.length > 0 && (
              <span>
                Built from{" "}
                {ancestors.map((x, i) => (
                  <span key={x.algorithm_id}>
                    {i > 0 && " ← "}
                    <button type="button" className="link-btn accent inline" onClick={() => onPick(x.algorithm_id)}>
                      {x.algorithm_id}
                    </button>
                  </span>
                ))}
              </span>
            )}
            {missingParent && <span>Built from <span className="mono">{a.parent_id}</span> (not in the sheet)</span>}
            {children.length > 0 && (
              <span>
                Later versions:{" "}
                {children.map((x) => (
                  <button key={x.algorithm_id} type="button" className="link-btn accent inline" onClick={() => onPick(x.algorithm_id)}>
                    {x.algorithm_id}
                  </button>
                ))}
              </span>
            )}
          </div>
        )}
      </section>

      <section>
        <dl className="facts wide">
          {ALGORITHM_COLUMNS.filter((c) => !IN_HEADER.has(c)).map((c) => (
            <Fact key={c} name={columnTitle(c)} value={a[c]} />
          ))}
          {a.extra.map(([k, v]) => (
            <Fact key={k} name={columnTitle(k)} value={v} />
          ))}
        </dl>
      </section>

      <section>
        <h3>Label sets</h3>
        {runs.length === 0 ? (
          <p className="muted">No label sets in label_sets.csv name this algorithm yet.</p>
        ) : (
          runs.map((r) => <RunBlock key={r.id} run={r} highlight={highlight} />)
        )}
      </section>
    </div>
  );
}

function Fact({ name, value }: { name: string; value: string }) {
  const unknown = !value || value.toLowerCase() === "unknown";
  return (
    <>
      <dt>{name}</dt>
      <dd className={unknown ? "muted" : ""}>{value || "—"}</dd>
    </>
  );
}

function RunBlock({ run, highlight }: { run: Run; highlight: string[] }) {
  const has = run.sets.some((s) => highlight.includes(s.label_set_id));
  const [open, setOpen] = useState(has || run.sets.length <= 3);
  const dates = run.first && run.first !== run.last ? `${run.first.slice(0, 10)} to ${run.last.slice(0, 10)}` : run.first.replace("T", " ");
  return (
    <div className={`run${has ? " has-open" : ""}`}>
      <button type="button" className="run-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name={open ? "chevronDown" : "chevronRight"} size={14} />
        <span className="mono strong">{run.id}</span>
        <span className="muted">{dates}</span>
        <span className="push nowrap muted">
          {run.sets.length === 1 ? "1 recording" : `${run.sets.length} recordings`}
        </span>
        <ReviewSummary run={run} />
      </button>
      {open && (
        <table className="run-table">
          <thead>
            <tr>
              <th>Label set</th>
              <th>Subject</th>
              <th>Session</th>
              <th>Kind</th>
              <th>Generated</th>
              <th>Human review</th>
              <th>Label file</th>
            </tr>
          </thead>
          <tbody>
            {run.sets.map((s) => (
              <SetRow key={s.label_set_id} s={s} on={highlight.includes(s.label_set_id)} />
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function SetRow({ s, on }: { s: LabelSetRow; on: boolean }) {
  const level = reviewLevel(s.human_review);
  const more = [
    s.generated_by && `by ${s.generated_by}`,
    s.run_settings && `settings: ${s.run_settings}`,
    s.source_audio && `audio: ${s.source_audio}`,
    s.derived_from && `derived from ${s.derived_from}`,
    s.notes,
    ...s.extra.map(([k, v]) => `${k}: ${v}`)
  ].filter(Boolean);
  return (
    <tr className={on ? "on" : ""} title={more.join("\n")}>
      <td className="mono">
        {s.label_set_id}
        {on && <span className="open-tag">open now</span>}
      </td>
      <td>{s.subject}</td>
      <td>{s.session}</td>
      <td>{s.label_kind}</td>
      <td className="nowrap">{s.generated_at.replace("T", " ")}</td>
      <td>
        <span className={`review-chip review-${level}`}>{s.human_review || "none"}</span>
        {(s.reviewed_by || s.review_date) && <span className="muted small"> {[s.reviewed_by, s.review_date].filter(Boolean).join(", ")}</span>}
      </td>
      <td className="mono small path-cell" title={s.label_file}>
        {s.label_file}
      </td>
    </tr>
  );
}

function ReviewSummary({ run }: { run: Run }) {
  const parts: [string, number][] = [
    ["full", run.review.full],
    ["partial", run.review.partial],
    ["other", run.review.other],
    ["none", run.review.none]
  ];
  return (
    <span className="review-summary">
      {parts
        .filter(([, n]) => n > 0)
        .map(([k, n]) => (
          <span key={k} className={`review-chip review-${k}`}>
            {n} {k === "full" ? "checked" : k === "partial" ? "partly checked" : k === "none" ? "unchecked" : "other"}
          </span>
        ))}
    </span>
  );
}
