import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { formatDay, formatDuration, formatMonth, monthGrid, plural, shiftMonth, type CatalogSession, type DayEntry } from "../domain/catalog";
import { DayPanel } from "./DayPanel";
import { Icon } from "./Icon";

interface Props {
  days: DayEntry[];
  month: string;
  day: string | null;
  busy: boolean;
  onMonth: (month: string) => void;
  onDay: (day: string | null) => void;
  onOpen: (s: CatalogSession) => void;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = "JFMAMJJASOND".split("");

function groupBy(days: DayEntry[], key: (d: DayEntry) => string): Map<string, DayEntry[]> {
  const m = new Map<string, DayEntry[]>();
  for (const d of days) m.set(key(d), [...(m.get(key(d)) ?? []), d]);
  return m;
}

/** A month at a time, days coloured by experiment; every month on the left to jump to. */
export function CalendarView({ days, month, day, busy, onMonth, onDay, onOpen }: Props) {
  const byDate = useMemo(() => groupBy(days, (d) => d.date), [days]);
  const inMonth = days.filter((d) => d.date.startsWith(month));
  const sessions = inMonth.reduce((n, d) => n + d.sessions.length, 0);
  const open = day?.startsWith(month) ? byDate.get(day) : undefined;

  return (
    <div className="calendar">
      <MonthJump days={days} month={month} onMonth={onMonth} />
      <section className="month">
        <div className="month-head">
          <h2>{formatMonth(month)}</h2>
          <button type="button" className="icon-btn small" aria-label="Previous month" onClick={() => onMonth(shiftMonth(month, -1))}>
            <Icon name="chevronLeft" />
          </button>
          <button type="button" className="icon-btn small" aria-label="Next month" onClick={() => onMonth(shiftMonth(month, 1))}>
            <Icon name="chevronRight" />
          </button>
          <span className="muted push">
            {sessions ? `${plural(new Set(inMonth.map((d) => d.date)).size, "day")}, ${plural(sessions, "session")}` : "No recordings this month"}
          </span>
        </div>
        <div className="week weekdays">
          {WEEKDAYS.map((w) => (
            <span key={w}>{w}</span>
          ))}
        </div>
        <div className="weeks">
          {monthGrid(month).map((week) => (
            <div key={week[0].date} className="week">
              {week.map((c) => {
                const entries = c.inMonth ? byDate.get(c.date) : undefined;
                return entries ? (
                  <DayCell key={c.date} date={c.date} num={c.day} entries={entries} on={c.date === day} onClick={() => onDay(c.date === day ? null : c.date)} />
                ) : (
                  <div key={c.date} className={`day${c.inMonth ? "" : " out"}`}>
                    <span className="day-num">{c.day}</span>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </section>
      {open && day && <DayPopup key={day} entries={open} date={day} busy={busy} onOpen={onOpen} onClose={() => onDay(null)} />}
    </div>
  );
}

function DayCell({ date, num, entries, on, onClick }: { date: string; num: number; entries: DayEntry[]; on: boolean; onClick: () => void }) {
  const summary = entries.map((e) => `${e.dataset.label}, ${plural(e.sessions.length, "session")}`).join("; ");
  return (
    <button type="button" data-date={date} className={`day has${on ? " on" : ""}`} style={{ ["--c" as string]: entries[0].color }} aria-label={`${formatDay(date)}: ${summary}`} onClick={onClick}>
      <span className="day-num">{num}</span>
      {entries.map((e) => (
        <span key={e.key} className="day-chip" style={{ ["--c" as string]: e.color }}>
          <strong>{e.animals.length > 2 ? e.dataset.label : e.animals.join(", ")}</strong>
          <span>
            {plural(e.sessions.length, "session")}, {formatDuration(e.duration)}
          </span>
          {e.events.length > 0 && <span className="day-change">{e.events[0].text}</span>}
        </span>
      ))}
    </button>
  );
}

interface PopupProps {
  entries: DayEntry[];
  date: string;
  busy: boolean;
  onOpen: (s: CatalogSession) => void;
  onClose: () => void;
}

/** The day's details beside its cell, kept inside the window. */
function DayPopup({ entries, date, busy, onOpen, onClose }: PopupProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const place = () => {
      const cell = document.querySelector(`[data-date="${date}"]`)?.getBoundingClientRect();
      const box = ref.current?.getBoundingClientRect();
      if (!cell || !box) return;
      const fitsRight = cell.right + 8 + box.width <= window.innerWidth - 12;
      setAt({
        left: Math.max(12, fitsRight ? cell.right + 8 : cell.left - 8 - box.width),
        top: Math.max(12, Math.min(cell.top, window.innerHeight - box.height - 12))
      });
    };
    place();
    const ro = new ResizeObserver(place);
    if (ref.current) ro.observe(ref.current);
    window.addEventListener("resize", place);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", place);
    };
  }, [date]);

  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close.current();
    // A click on another day switches to it, so only clicks elsewhere close the pop-up.
    const onDown = (e: MouseEvent) => {
      const t = e.target as HTMLElement;
      if (!ref.current?.contains(t) && !t.closest(".day.has")) close.current();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onDown);
    };
  }, []);

  return (
    <div ref={ref} className="day-popup" role="dialog" aria-label={formatDay(date)} style={at ?? { left: 0, top: 0, visibility: "hidden" }}>
      <DayPanel entries={entries} busy={busy} onOpen={onOpen} onClose={onClose} />
    </div>
  );
}

/** Every year of the catalog as twelve small buttons, coloured where there are recordings. */
function MonthJump({ days, month, onMonth }: { days: DayEntry[]; month: string; onMonth: (m: string) => void }) {
  const months = useMemo(() => groupBy(days, (d) => d.date.slice(0, 7)), [days]);
  const years = [...months.keys(), month].map((m) => Number(m.slice(0, 4)));
  const first = Math.min(...years);
  const all = Array.from({ length: Math.max(...years) - first + 1 }, (_, i) => first + i);
  return (
    <nav className="month-jump" aria-label="Months with recordings">
      {all.map((y) => (
        <div key={y}>
          <div className="year-name">{y}</div>
          <div className="year-months">
            {MONTHS.map((letter, i) => {
              const key = `${y}-${String(i + 1).padStart(2, "0")}`;
              const here = months.get(key);
              const name = `${formatMonth(key)}: ${here ? plural(here.length, "day") : "no recordings"}`;
              return (
                <button
                  key={key}
                  type="button"
                  className={`mini-month${here ? " has" : ""}${key === month ? " on" : ""}`}
                  style={here && { ["--c" as string]: here[0].color }}
                  aria-label={name}
                  title={name}
                  onClick={() => onMonth(key)}
                >
                  {letter}
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </nav>
  );
}
