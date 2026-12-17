import { useEffect, useRef, useState } from "react";

import { formatDay, formatDuration, plural, type Catalog, type CatalogSession, type DayEntry } from "../domain/catalog";
import { DayPanel } from "./DayPanel";
import { Icon } from "./Icon";

interface Props {
  catalog: Catalog;
  days: DayEntry[];
  /** The chosen day (a DayEntry key) and, when one was clicked, its session. */
  dayKey: string | null;
  sessionId: string | null;
  busy: boolean;
  onSelect: (dayKey: string | null, sessionId: string | null) => void;
  onOpen: (s: CatalogSession) => void;
}

/** Experiment, dataset, day and session as folding rows; the chosen day's details on the right. */
export function ListView({ catalog, days, dayKey, sessionId, busy, onSelect, onOpen }: Props) {
  const chosen = days.find((d) => d.key === dayKey) ?? null;
  // Categories start open; datasets and days start folded, except those leading to the chosen day.
  const [toggled, setToggled] = useState<Set<string>>(() => new Set(chosen ? [chosen.dataset.id, chosen.key] : []));
  const toggle = (id: string) =>
    setToggled((t) => {
      const next = new Set(t);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const pickDay = (d: DayEntry) => {
    // Choosing a day unfolds it; clicking the chosen day folds or unfolds it.
    if (d.key === dayKey || !toggled.has(d.key)) toggle(d.key);
    onSelect(d.key, null);
  };

  const treeRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // In braces: newer Chromium returns a promise here, which React would take for a cleanup function.
    treeRef.current?.querySelector(".tree-row.on")?.scrollIntoView({ block: "center" });
  }, []);

  return (
    <div className="list">
      <div className="tree" ref={treeRef}>
        {catalog.categories.map((cat) => {
          const sets = catalog.datasets
            .filter((ds) => ds.category === cat.id)
            .map((ds) => ({ ds, days: days.filter((d) => d.dataset.id === ds.id) }))
            .filter((x) => x.days.length);
          if (!sets.length) return null;
          const open = !toggled.has(cat.id);
          const total = sets.reduce((n, x) => n + x.days.length, 0);
          return (
            <div key={cat.id}>
              <TreeRow level={0} open={open} onClick={() => toggle(cat.id)} label={cat.label} count={plural(total, "day")} />
              {open &&
                sets.map((x) => (
                  <div key={x.ds.id}>
                    <TreeRow level={1} open={toggled.has(x.ds.id)} onClick={() => toggle(x.ds.id)} label={x.ds.label} color={x.days[0].color} count={plural(x.days.length, "day")} />
                    {toggled.has(x.ds.id) &&
                      x.days.map((d) => (
                        <div key={d.key}>
                          <TreeRow
                            level={2}
                            open={toggled.has(d.key)}
                            on={d.key === dayKey && !sessionId}
                            onClick={() => pickDay(d)}
                            label={formatDay(d.date)}
                            detail={d.animals.length > 2 ? "" : d.animals.join(", ")}
                            count={plural(d.sessions.length, "session")}
                          />
                          {toggled.has(d.key) &&
                            d.sessions.map((s) => (
                              <TreeRow
                                key={s.id}
                                level={3}
                                on={s.id === sessionId}
                                onClick={() => onSelect(d.key, s.id)}
                                onDoubleClick={() => !busy && onOpen(s)}
                                label={`S${s.session}`}
                                detail={s.start ? `${s.start_source === "header" ? "" : "about "}${s.start.slice(0, 5)}` : ""}
                                count={formatDuration(s.duration_s)}
                              />
                            ))}
                        </div>
                      ))}
                  </div>
                ))}
            </div>
          );
        })}
      </div>
      <div className="list-detail">
        {chosen ? <DayPanel entries={[chosen]} highlight={sessionId} busy={busy} onOpen={onOpen} /> : <p className="muted">Choose a day to see its sessions and notes.</p>}
      </div>
    </div>
  );
}

interface RowProps {
  level: number;
  open?: boolean;
  on?: boolean;
  label: string;
  detail?: string;
  count: string;
  color?: string;
  onClick: () => void;
  onDoubleClick?: () => void;
}

function TreeRow({ level, open, on, label, detail, count, color, onClick, onDoubleClick }: RowProps) {
  return (
    <button type="button" className={`tree-row level-${level}${on ? " on" : ""}`} aria-expanded={open} onClick={onClick} onDoubleClick={onDoubleClick}>
      <span className="tree-caret">{open !== undefined && <Icon name={open ? "chevronDown" : "chevronRight"} size={14} />}</span>
      {color && <span className="dot" style={{ background: color }} />}
      <span>{label}</span>
      {detail && <span className="muted">{detail}</span>}
      <span className="muted push nowrap">{count}</span>
    </button>
  );
}
