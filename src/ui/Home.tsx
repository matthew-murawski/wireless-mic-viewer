import { useCallback, useEffect, useState } from "react";

import type { Catalog, CatalogSession } from "../domain/catalog";
import { CalendarView } from "./CalendarView";
import { Icon } from "./Icon";
import { ListView } from "./ListView";
import { UpdatePill } from "./Updater";

const HOME_KEY = "wmv.home";

interface HomeState {
  view: "calendar" | "list";
  month: string | null;
  /** The day whose pop-up is open on the calendar. */
  day: string | null;
  /** Datasets switched off in the colour key. */
  hidden: string[];
  listDay: string | null;
  listSession: string | null;
}
const START: HomeState = { view: "calendar", month: null, day: null, hidden: [], listDay: null, listSession: null };

function loadHome(): HomeState {
  try {
    return { ...START, ...JSON.parse(localStorage.getItem(HOME_KEY) ?? "{}") };
  } catch {
    return START;
  }
}

interface Props {
  catalog: Catalog;
  busy: string | null;
  recent: { key: string; name: string; detail: string; open: () => void }[];
  onOpen: (s: CatalogSession) => void;
  onOpenFolder: () => void;
  onChooseCatalog: () => void;
  onAlgorithms: () => void;
}

/** The start screen: every catalogued recording, as a calendar or a list. It remembers its place. */
export function Home({ catalog, busy, recent, onOpen, onOpenFolder, onChooseCatalog, onAlgorithms }: Props) {
  const [home, setHome] = useState<HomeState>(loadHome);
  const [menu, setMenu] = useState(false);
  useEffect(() => localStorage.setItem(HOME_KEY, JSON.stringify(home)), [home]);
  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent) => !(e.target as HTMLElement).closest(".popover-anchor") && setMenu(false);
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [menu]);

  const set = useCallback((patch: Partial<HomeState>) => setHome((h) => ({ ...h, ...patch })), []);
  const days = catalog.days.filter((d) => !home.hidden.includes(d.dataset.id));
  const month = home.month ?? catalog.days[catalog.days.length - 1]?.date.slice(0, 7) ?? new Date().toISOString().slice(0, 7);
  const datasets = catalog.datasets.flatMap((ds) => {
    const first = catalog.days.find((d) => d.dataset.id === ds.id);
    return first ? [{ id: ds.id, label: ds.label, color: first.color }] : [];
  });

  return (
    <div className="shell">
      <header className="topbar">
        <div className="topbar-side">
          <div className="segmented" role="group" aria-label="View">
            {(["calendar", "list"] as const).map((v) => (
              <button key={v} type="button" className={home.view === v ? "on" : ""} aria-pressed={home.view === v} onClick={() => set({ view: v, day: null })}>
                {v === "calendar" ? "Calendar" : "List"}
              </button>
            ))}
          </div>
          {busy && <span className="muted nowrap">{busy}</span>}
        </div>
        <div className="topbar-mid">
          {datasets.map((ds) => {
            const on = !home.hidden.includes(ds.id);
            return (
              <button
                key={ds.id}
                type="button"
                className={`key-chip${on ? "" : " off"}`}
                aria-pressed={on}
                title={on ? `Hide ${ds.label}` : `Show ${ds.label}`}
                onClick={() => set({ hidden: on ? [...home.hidden, ds.id] : home.hidden.filter((h) => h !== ds.id) })}
              >
                <span className="dot" style={{ background: ds.color }} />
                {ds.label}
              </button>
            );
          })}
        </div>
        <div className="topbar-side right">
          <UpdatePill beforeInstall={async () => undefined} />
          <button type="button" className="toggle-btn" title="Every labeling algorithm and the labels it made" onClick={onAlgorithms}>
            <Icon name="layers" size={15} /> Algorithms
          </button>
          <div className="popover-anchor">
            <button type="button" className="toggle-btn" onClick={() => setMenu(!menu)}>
              Open other
              <Icon name="chevronDown" size={14} />
            </button>
            {menu && (
              <div className="popover wide">
                <button type="button" className="menu-item" onClick={() => (setMenu(false), onOpenFolder())}>
                  Open recording folder…
                </button>
                <button type="button" className="menu-item" onClick={() => (setMenu(false), onChooseCatalog())}>
                  Change catalog folder…
                </button>
                {recent.length > 0 && <div className="popover-title">Recent sessions</div>}
                {recent.map((r) => (
                  <button key={r.key} type="button" className="menu-item" onClick={() => (setMenu(false), r.open())}>
                    <span>{r.name}</span>
                    <span className="muted small">{r.detail}</span>
                  </button>
                ))}
                <div className="sep" />
                <div className="popover-title mono">{catalog.folder}</div>
              </div>
            )}
          </div>
        </div>
      </header>
      {home.view === "calendar" ? (
        <CalendarView days={days} month={month} day={home.day} busy={!!busy} onMonth={(m) => set({ month: m, day: null })} onDay={(day) => set({ day })} onOpen={onOpen} />
      ) : (
        <ListView
          catalog={catalog}
          days={days}
          dayKey={home.listDay}
          sessionId={home.listSession}
          busy={!!busy}
          onSelect={(listDay, listSession) => set({ listDay, listSession })}
          onOpen={onOpen}
        />
      )}
    </div>
  );
}
