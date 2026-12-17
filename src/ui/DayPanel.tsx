import { audioPaths, countCalls, formatDay, formatDuration, plural, type CatalogSession, type DayEntry } from "../domain/catalog";
import { Icon } from "./Icon";

interface Props {
  entries: DayEntry[];
  /** The session to point out, when one was picked in the list. */
  highlight?: string | null;
  busy: boolean;
  onOpen: (s: CatalogSession) => void;
  onClose?: () => void;
}

/** Everything the catalog knows about one day: totals, setup changes, and its sessions with their notes. */
export function DayPanel({ entries, highlight, busy, onOpen, onClose }: Props) {
  return (
    <>
      <div className="card-head">
        <h2 className="day-title">{formatDay(entries[0].date)}</h2>
        {onClose && (
          <button type="button" className="icon-btn small" aria-label="Close" onClick={onClose}>
            <Icon name="close" size={14} />
          </button>
        )}
      </div>
      {entries.map((d) => (
        <section key={d.key} className="day-entry">
          <div className="day-sum">
            <span className="dot" style={{ background: d.color }} />
            <strong>{d.dataset.label}</strong>
            <span>{d.animals.join(", ")}</span>
            <span className="muted push nowrap">
              {plural(d.sessions.length, "session")}, {formatDuration(d.duration)}
            </span>
          </div>
          {d.events.map((e, i) => (
            <p key={i} className="day-event">
              <strong>From S{e.from_session}:</strong> {e.text}
            </p>
          ))}
          <div className="day-sessions">
            {d.sessions.map((s) => (
              <SessionRow key={s.id} s={s} entry={d} on={s.id === highlight} busy={busy} onOpen={onOpen} />
            ))}
          </div>
          <OtherNotes d={d} />
        </section>
      ))}
    </>
  );
}

interface RowProps {
  s: CatalogSession;
  entry: DayEntry;
  on: boolean;
  busy: boolean;
  onOpen: (s: CatalogSession) => void;
}

function SessionRow({ s, entry, on, busy, onOpen }: RowProps) {
  const focal = countCalls(s, "focal");
  const background = countCalls(s, "background");
  const paths = audioPaths(entry.dataset, s);
  const path = (s.on_pc ? paths[0] : paths[paths.length - 1]) ?? s.audio_file;
  // A setup change is already shown once for the day.
  const eventTexts = new Set(entry.events.map((e) => e.text));
  const notes = s.notes.filter((n) => n.kind === "session" && !eventTexts.has(n.text));
  const sorting = s.notes.filter((n) => n.kind === "sorting");
  const calls = [focal ? plural(focal, "focal call") : "", background ? plural(background, "background call") : ""].filter(Boolean).join(", ");
  return (
    <div className={`session-row${on ? " on" : ""}`}>
      <div className="session-main">
        <div className="session-line">
          <strong>S{s.session}</strong>
          {s.start && (
            <span>
              {s.start_source === "header" ? "" : "about "}
              {s.start.slice(0, 5)}
            </span>
          )}
          <span>{formatDuration(s.duration_s)}</span>
          {(s.room || s.setup) && <span className="muted">{[s.room, s.setup].filter(Boolean).join(", ")}</span>}
        </div>
        <div className="small muted">{calls || "No labels"}</div>
        {notes.map((n, i) => (
          <div key={i} className="session-note">
            {n.text}
          </div>
        ))}
        {sorting.length > 0 && (
          <details className="small muted">
            <summary>Spike-sorting notes</summary>
            {sorting.map((n, i) => (
              <div key={i}>{n.text}</div>
            ))}
          </details>
        )}
        <div className="session-path mono">
          {!s.on_pc && <span className="server-tag">Server only</span>}
          {path}
        </div>
      </div>
      <button type="button" className="ghost-btn bordered" disabled={busy} onClick={() => onOpen(s)} aria-label={`Open S${s.session}`}>
        Open
      </button>
    </div>
  );
}

/** That day's notes about sessions that are not in the catalog. */
function OtherNotes({ d }: { d: DayEntry }) {
  const notes = d.otherNotes.filter((n) => n.kind === "session");
  if (!notes.length) return null;
  return (
    <div className="other-notes small">
      <div className="muted">Other notes that day</div>
      {notes.map((n, i) => (
        <div key={i}>
          <strong>S{n.session}</strong> {n.text}
        </div>
      ))}
    </div>
  );
}
