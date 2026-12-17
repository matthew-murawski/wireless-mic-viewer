/**
 * A session's review (notes and edited label tracks): read from its review folder when the session
 * opens, saved back a moment after each change, with undo and redo.
 *
 * The folder holds review.json (everything, with each edited track's history) and one Audacity label
 * file per edited track, for other tools.
 */
import { useCallback, useEffect, useRef, useState } from "react";

import { emptyReview, parseReview, record, redo as redoStep, safeName, toAudacity, undo as undoStep, type History, type Review, type Stamp } from "../domain/review";
import { joinPath, type Source } from "../storage/source";
import type { Session } from "./useSession";

export type SaveState = "loading" | "saved" | "saving" | "unsaved" | "failed";

const SAVE_DELAY = 600;

export function useReview(source: Source, session: Session) {
  const folder = session.reviewFolder;
  const [h, setH] = useState<History<Review>>({ past: [], present: emptyReview(session.name), future: [] });
  const [state, setState] = useState<SaveState>("loading");
  const [error, setError] = useState<string | null>(null);
  const [author, setAuthor] = useState("");
  const loaded = useRef<Review | null>(null);

  useEffect(() => {
    let cancelled = false;
    setState("loading");
    void source.userName().then((n) => !cancelled && setAuthor(n || "unknown")).catch(() => setAuthor("unknown"));
    if (!folder) {
      setState("saved");
      return;
    }
    source
      .readText(joinPath(folder, "review.json"))
      .then((text) => {
        if (cancelled) return;
        const r = parseReview(text, session.name);
        loaded.current = r;
        setH({ past: [], present: r, future: [] });
        setState("saved");
      })
      .catch((e) => {
        if (cancelled) return;
        setError(`Can't read the review: ${String(e)}`);
        setState("failed");
      });
    return () => {
      cancelled = true;
    };
  }, [source, folder, session.name]);

  // Save a moment after the last change.
  const micOf = useRef(new Map<number, string>());
  micOf.current = new Map(session.channels.map((c) => [c.track, c.mic]));
  const review = h.present;
  useEffect(() => {
    if (!folder || state === "loading" || review === loaded.current) return;
    setState("unsaved");
    const timer = setTimeout(async () => {
      setState("saving");
      try {
        await source.writeText(joinPath(folder, "review.json"), JSON.stringify(review, null, 1));
        for (const t of Object.values(review.tracks)) {
          await source.writeText(joinPath(folder, `edited_${safeName(t.baseName)}.txt`), toAudacity(t, (track) => micOf.current.get(track)));
        }
        loaded.current = review;
        setError(null);
        setState("saved");
      } catch (e) {
        setError(`Can't save the review in ${folder}: ${String(e)}`);
        setState("failed");
      }
    }, SAVE_DELAY);
    return () => clearTimeout(timer);
  }, [review, folder, source]); // eslint-disable-line react-hooks/exhaustive-deps

  const stamp = useCallback((): Stamp => ({ author: author || "unknown", at: new Date().toISOString() }), [author]);
  /** Applies a change as one undo step. */
  const apply = useCallback((f: (r: Review) => Review) => setH((x) => record(x, f(x.present))), []);
  const undo = useCallback(() => setH(undoStep), []);
  const redo = useCallback(() => setH(redoStep), []);

  return { review, apply, undo, redo, canUndo: h.past.length > 0, canRedo: h.future.length > 0, stamp, state, error, folder, author };
}

export type ReviewApi = ReturnType<typeof useReview>;
