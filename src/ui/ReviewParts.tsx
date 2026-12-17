/** The pieces of the review: the mode bar, the note editor, the notes and changes panel, and label editing. */
import { useEffect, useRef, useState } from "react";

import type { ReviewApi } from "../app/useReview";
import { addNote, deleteNote, labelHistory, labelProvenance, summarize, TYPE_KEYS, updateNote, type Change, type EditedLabel, type EditedTrack, type Note } from "../domain/review";
import { formatTime, labelColour } from "../domain/view";
import { Icon } from "./Icon";

export type Mode = "view" | "annotate" | "edit";

const MODES: { mode: Mode; name: string; key: string; icon: "eye" | "note" | "pencil"; hint: string }[] = [
  { mode: "view", name: "View", key: "V", icon: "eye", hint: "Scroll and inspect. Click a track to place the playhead" },
  { mode: "annotate", name: "Annotate", key: "A", icon: "note", hint: "Click a track to leave a note there · click a label to comment on it" },
  { mode: "edit", name: "Edit", key: "E", icon: "pencil", hint: "Drag on a track to draw a label · drag a label or its edges to adjust · right-click deletes · type keys below" }
];

export function modeHint(mode: Mode): string {
  return MODES.find((m) => m.mode === mode)!.hint;
}

const SAVE_TEXT = { loading: "Reading review…", saved: "Saved", saving: "Saving…", unsaved: "Saving…", failed: "Not saved" };

interface BarProps {
  mode: Mode;
  onMode: (m: Mode) => void;
  review: ReviewApi;
  /** The edited track of the current label set, if there is one. */
  edited: EditedTrack | null;
  showEdited: boolean;
  onShowEdited: (v: boolean) => void;
  cursor: { t: number; mic: string } | null;
  playingFree: boolean;
  onPlayCursor: () => void;
  panel: boolean;
  onPanel: () => void;
  noteCount: number;
}

/** The row above the time axis: modes, undo and redo, which labels to show, the playhead, and saving. */
export function ModeBar({ mode, onMode, review, edited, showEdited, onShowEdited, cursor, playingFree, onPlayCursor, panel, onPanel, noteCount }: BarProps) {
  return (
    <div className="mode-bar">
      <div className="segmented" role="radiogroup" aria-label="Mode">
        {MODES.map((m) => (
          <button key={m.mode} type="button" role="radio" aria-checked={mode === m.mode} className={mode === m.mode ? "on" : ""} title={`${m.name} mode (${m.key})`} onClick={() => onMode(m.mode)}>
            <Icon name={m.icon} size={14} /> {m.name}
          </button>
        ))}
      </div>
      <span className="row-gap">
        <button type="button" className="icon-btn small" aria-label="Undo" title="Undo (Ctrl+Z)" disabled={!review.canUndo} onClick={review.undo}>
          <Icon name="undo" size={15} />
        </button>
        <button type="button" className="icon-btn small" aria-label="Redo" title="Redo (Ctrl+Shift+Z or Ctrl+Y)" disabled={!review.canRedo} onClick={review.redo}>
          <Icon name="redo" size={15} />
        </button>
      </span>
      {edited && mode !== "edit" && (
        <div className="segmented small" role="radiogroup" aria-label="Labels shown">
          <button type="button" role="radio" aria-checked={!showEdited} className={!showEdited ? "on" : ""} onClick={() => onShowEdited(false)} title="The detector's labels">
            Automatic
          </button>
          <button type="button" role="radio" aria-checked={showEdited} className={showEdited ? "on" : ""} onClick={() => onShowEdited(true)} title="Your edited copy">
            Edited
          </button>
        </div>
      )}
      {mode === "edit" && edited && <span className="small muted nowrap">Editing a copy of {edited.baseName}</span>}
      <button type="button" className="ghost-btn bordered" disabled={!cursor} onClick={onPlayCursor} title="Play from the playhead (Space when no label is selected)">
        <Icon name={playingFree ? "stop" : "play"} size={13} />
        {cursor ? `${cursor.mic} · ${formatTime(cursor.t, 2)}` : "No playhead"}
      </button>
      <span className={`small nowrap push ${review.state === "failed" ? "error-text" : "muted"}`} title={review.error ?? review.folder ?? ""}>
        {review.folder ? SAVE_TEXT[review.state] : "Not saved: no review folder"}
      </span>
      <button type="button" className={`toggle-btn${panel ? " on" : ""}`} aria-pressed={panel} onClick={onPanel}>
        <Icon name="history" size={15} /> Notes & changes{noteCount ? ` · ${noteCount}` : ""}
      </button>
    </div>
  );
}

export interface NoteDraft {
  /** The note being edited, or null for a new one. */
  id: string | null;
  target: Note["target"];
  text: string;
  /** Where to show the editor, in the stage's pixels. */
  x: number;
  y: number;
  title: string;
}

/** A small card to write or change one note. Ctrl+Enter saves, Esc closes. */
export function NoteEditor({ draft, onSave, onDelete, onClose, note }: { draft: NoteDraft; note?: Note; onSave: (text: string) => void; onDelete: () => void; onClose: () => void }) {
  const [text, setText] = useState(draft.text);
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  return (
    <div className="card note-editor" style={{ left: draft.x, top: draft.y }} onPointerDown={(e) => e.stopPropagation()}>
      <div className="card-head">
        <span className="card-title small">
          <Icon name="note" size={14} /> {draft.title}
        </span>
        <button type="button" className="icon-btn small" aria-label="Close" onClick={onClose}>
          <Icon name="close" size={14} />
        </button>
      </div>
      <textarea
        ref={ref}
        className="note-text"
        rows={4}
        value={text}
        placeholder="What do you notice here?"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") onClose();
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) onSave(text);
        }}
      />
      {note && (
        <span className="small muted">
          {note.author} · {new Date(note.updated).toLocaleString()}
        </span>
      )}
      <div className="card-actions">
        <button type="button" className="link-btn accent" onClick={() => onSave(text)}>
          Save <span className="muted">Ctrl+Enter</span>
        </button>
        {draft.id && (
          <button type="button" className="link-btn danger push" onClick={onDelete}>
            Delete
          </button>
        )}
      </div>
    </div>
  );
}

const ACTION_TEXT: Record<Change["action"], string> = { start: "Started from", add: "Drew", delete: "Deleted", retime: "Moved", retype: "Changed type" };

function describeChange(c: Change, micOf: (track: number) => string): string {
  if (c.action === "start") return `${ACTION_TEXT.start} ${c.count ?? 0} automatic labels`;
  const l = c.after ?? c.before!;
  const where = `${micOf(l.track)} ${formatTime(l.onset, 2)}`;
  if (c.action === "retype") return `${where}: ${c.before?.text || "untyped"} → ${c.after?.text || "untyped"}`;
  if (c.action === "retime") {
    const d = (a = 0, b = 0) => Math.round((b - a) * 1000);
    return `${where}: moved, onset ${d(c.before?.onset, c.after?.onset)} ms, offset ${d(c.before?.offset, c.after?.offset)} ms`;
  }
  return `${ACTION_TEXT[c.action]} ${l.text || "untyped"} at ${where}`;
}

interface PanelProps {
  review: ReviewApi;
  edited: EditedTrack | null;
  micOf: (track: number) => string;
  onJump: (track: number, time: number, labelId?: string) => void;
  onOpenNote: (note: Note) => void;
  onClose: () => void;
}

/** The side panel: session notes, every note in the session, and the edited track's change history. */
export function ReviewPanel({ review, edited, micOf, onJump, onOpenNote, onClose }: PanelProps) {
  const [tab, setTab] = useState<"notes" | "changes">("notes");
  const [draft, setDraft] = useState("");
  const notes = review.review.notes;
  const session = notes.filter((n) => n.target.kind === "session");
  const placed = notes.filter((n) => n.target.kind !== "session").sort((a, b) => noteTime(a) - noteTime(b));
  const sum = edited ? summarize(edited) : null;
  return (
    <aside className="review-panel">
      <div className="panel-head">
        <div className="segmented small">
          <button type="button" className={tab === "notes" ? "on" : ""} onClick={() => setTab("notes")}>
            Notes
          </button>
          <button type="button" className={tab === "changes" ? "on" : ""} onClick={() => setTab("changes")}>
            Changes
          </button>
        </div>
        <button type="button" className="icon-btn small push" aria-label="Close panel" onClick={onClose}>
          <Icon name="close" size={13} />
        </button>
      </div>
      {tab === "notes" ? (
        <div className="panel-body">
          <div className="popover-title">Session notes</div>
          {session.map((n) => (
            <SessionNote key={n.id} note={n} review={review} />
          ))}
          <textarea className="note-text" rows={3} placeholder="A note about the whole session…" value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
          <button
            type="button"
            className="ghost-btn bordered"
            disabled={!draft.trim()}
            onClick={() => {
              review.apply((r) => addNote(r, { kind: "session" }, draft.trim(), review.stamp()).review);
              setDraft("");
            }}
          >
            Add session note
          </button>
          <div className="popover-title">On the tracks · {placed.length}</div>
          {!placed.length && <p className="small muted pad">None yet. In Annotate mode, click a track or a label to leave one.</p>}
          {placed.map((n) => (
            <button key={n.id} type="button" className="note-row" onClick={() => onOpenNote(n)}>
              <span className="mono small muted">
                {micOf(noteTrack(n))} · {formatTime(noteTime(n), 2)}
                {n.target.kind === "label" && ` · on ${n.target.label.text || "label"}`}
              </span>
              <span className="note-row-text">{n.text}</span>
            </button>
          ))}
        </div>
      ) : (
        <div className="panel-body">
          {!edited ? (
            <p className="small muted pad">No edits to this label set. In Edit mode the viewer makes an edited copy, and every change to it is listed here.</p>
          ) : (
            <>
              <p className="small pad">
                Edited copy of <strong>{edited.baseName}</strong>, started by {edited.author} on {new Date(edited.created).toLocaleDateString()}. {sum!.added} drawn, {sum!.deleted} deleted, {sum!.retimed} moved, {sum!.retyped} retyped.
              </p>
              {[...edited.history].reverse().map((c, i) => {
                const l = c.after ?? c.before;
                return (
                  <button key={i} type="button" className="note-row" disabled={!l} onClick={() => l && onJump(l.track, l.onset, c.action === "delete" ? undefined : c.labelId)}>
                    <span className="small muted">
                      {new Date(c.at).toLocaleString()} · {c.author}
                    </span>
                    <span className="note-row-text">{describeChange(c, micOf)}</span>
                  </button>
                );
              })}
            </>
          )}
        </div>
      )}
    </aside>
  );
}

function noteTime(n: Note): number {
  return n.target.kind === "spot" ? n.target.time : n.target.kind === "label" ? n.target.label.onset : 0;
}

function noteTrack(n: Note): number {
  return n.target.kind === "spot" ? n.target.track : n.target.kind === "label" ? n.target.label.track : 0;
}

/** A session note, changed in place: it saves when the box loses focus. */
function SessionNote({ note, review }: { note: Note; review: ReviewApi }) {
  const [text, setText] = useState(note.text);
  useEffect(() => setText(note.text), [note.text]);
  return (
    <div className="session-note-box">
      <textarea className="note-text" rows={Math.min(6, Math.max(2, text.split("\n").length))} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.stopPropagation()} onBlur={() => text !== note.text && review.apply((r) => (text.trim() ? updateNote(r, note.id, { text }, review.stamp()) : deleteNote(r, note.id)))} />
      <span className="small muted row-gap">
        {note.author} · {new Date(note.updated).toLocaleString()}
        <button type="button" className="link-btn danger push" onClick={() => review.apply((r) => deleteNote(r, note.id))}>
          Delete
        </button>
      </span>
    </div>
  );
}

/** On the label card in Edit mode: the type buttons with their keys, and what happened to the label. */
export function LabelEditBox({ label, track, onType, onDelete }: { label: EditedLabel; track: EditedTrack; onType: (t: string) => void; onDelete: () => void }) {
  const history = labelHistory(track, label.id);
  return (
    <div className="label-edit">
      <div className="type-grid">
        {TYPE_KEYS.map((k) => (
          <button key={k.type} type="button" className={`type-btn${label.text === k.type ? " on" : ""}`} style={{ ["--c" as string]: labelColour(k.type) }} onClick={() => onType(k.type)} title={`${k.type} (${k.key.toUpperCase()})`}>
            <span className="mono key">{k.key.toUpperCase()}</span>
            {k.type}
          </button>
        ))}
      </div>
      <span className="small muted">{labelProvenance(label)}</span>
      {history.length > 0 && (
        <ul className="label-history small">
          {history.map((c, i) => (
            <li key={i}>
              {new Date(c.at).toLocaleTimeString()} · {c.author} · {c.action === "retype" ? `${c.before?.text || "untyped"} → ${c.after?.text}` : c.action === "retime" ? "moved" : c.action === "add" ? "drawn" : c.action}
            </li>
          ))}
        </ul>
      )}
      <button type="button" className="link-btn danger" onClick={onDelete}>
        <Icon name="trash" size={13} /> Delete label
      </button>
    </div>
  );
}
