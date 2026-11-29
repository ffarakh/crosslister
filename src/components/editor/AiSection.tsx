"use client";
import { useEffect, useState } from "react";
import { Icon } from "../ui/Icon";
import { useEditor } from "./context";

export type AiRun = { busy: boolean; startedAt: number | null; error: string };

const STEPS = [
  { at: 0, label: "Reading your photos" },
  { at: 9, label: "Looking up the RRP and shop prices" },
  { at: 32, label: "Writing the title, description and details" },
];

export function AiSection({ enabled, run, onRun, notes, setNotes, uploading }: { enabled: boolean | null; run: AiRun; onRun: () => void; notes: string; setNotes: (s: string) => void; uploading: number }) {
  const { draft } = useEditor();
  const ai = draft.ai;
  const hasPhotos = draft.photos.length > 0;

  if (enabled === false)
    return (
      <p className="small muted" style={{ marginTop: "1rem" }}>
        AI drafting is off because no Anthropic API key is set. Fill the details in yourself, or add <code>ANTHROPIC_API_KEY</code> in Vercel to turn it on.
      </p>
    );
  if (enabled === null) return null;

  return (
    <>
      {!run.busy && (
        <div className="ai-bar">
          <label className="sr-only" htmlFor="ai-notes">Facts the photos don&apos;t show</label>
          <input
            id="ai-notes"
            placeholder="Anything the photos don't show? e.g. men's, size UK 9, still sealed"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && hasPhotos && !uploading && onRun()}
          />
          <button className={`btn ${ai.generatedAt ? "" : "btn-primary"}`} disabled={!hasPhotos || uploading > 0} onClick={onRun}>
            <Icon name="sparkle" />
            {ai.generatedAt ? "Redraft with AI" : "Draft listing with AI"}
          </button>
        </div>
      )}
      {!hasPhotos && !run.busy && <p className="tiny muted" style={{ marginTop: "0.5rem" }}>Add at least one photo to draft with AI.</p>}
      {ai.generatedAt && !run.busy && <p className="tiny muted" style={{ marginTop: "0.5rem" }}>Redrafting keeps anything you&apos;ve typed or confirmed.</p>}
      {run.busy && <Progress startedAt={run.startedAt} />}
      {run.error && !run.busy && (
        <div className="note note-bad" style={{ marginTop: "1rem" }} role="alert">
          <Icon name="alert" />
          <div className="grow">
            <strong>The AI draft didn&apos;t finish.</strong>
            <div className="small">{run.error}</div>
          </div>
          <button className="btn btn-sm" onClick={onRun}>Try again</button>
        </div>
      )}
      {ai.generatedAt && !run.busy && <Findings />}
    </>
  );
}

function Progress({ startedAt }: { startedAt: number | null }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const secs = startedAt ? Math.max(0, Math.floor((now - startedAt) / 1000)) : 0;
  const step = STEPS.reduce((acc, s, i) => (secs >= s.at ? i : acc), 0);
  // An honest estimate, not real progress: eases towards 92% over about a minute.
  const pct = Math.min(92, Math.round(100 * (1 - Math.exp(-secs / 28))));
  return (
    <div className="ai-progress" role="status" aria-live="polite">
      <div className="row between">
        <strong className="row" style={{ gap: "0.5rem" }}><span className="spinner" />Drafting your listing</strong>
        <span className="small muted num">{secs}s</span>
      </div>
      <ol className="ai-steps">
        {STEPS.map((s, i) => (
          <li key={s.label} className={i < step ? "done" : i === step ? "on" : ""}>
            <span className="ico">{i < step ? <Icon name="check" size={16} /> : i === step ? <span className="dot dot-warn" /> : <span className="dot" />}</span>
            {s.label}
          </li>
        ))}
      </ol>
      <div className="ai-bar-track" aria-hidden><span style={{ width: `${pct}%` }} /></div>
      <p className="tiny muted" style={{ marginTop: "0.5rem" }}>Usually 30 to 60 seconds. You can keep editing while it works.</p>
    </div>
  );
}

function Findings() {
  const { draft } = useEditor();
  const ai = draft.ai;
  const pf = ai.photoFeedback;
  const verdict = pf ? { good: "Photos look good", ok: "Photos are usable, but could be better", poor: "Worth reshooting these photos" }[pf.verdict] : null;
  const toCheck = [...ai.questions, ...ai.uncertainties.map((u) => `Not sure about: ${u}`)];
  return (
    <div className="findings">
      {ai.itemType && <p className="looks-like">The AI sees <strong>{ai.itemType}</strong>.</p>}
      {pf && (
        <div className={`verdict ${pf.verdict}`}>
          <span className="verdict-mark"><Icon name={pf.verdict === "good" ? "check" : pf.verdict === "ok" ? "camera" : "alert"} /></span>
          <div>
            <strong>{verdict}</strong>
            {pf.notes.length > 0 && <ul>{pf.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
          </div>
        </div>
      )}
      {toCheck.length > 0 && (
        <div className="note note-warn">
          <Icon name="info" />
          <div>
            <strong>Check {toCheck.length === 1 ? "this" : "these"} before publishing</strong>
            <ul>{toCheck.map((q) => <li key={q}>{q}</li>)}</ul>
            <p className="tiny muted" style={{ marginTop: "0.35rem" }}>Fix the details below, or type the answer in the box above and redraft.</p>
          </div>
        </div>
      )}
      {ai.visibleDefects.length > 0 && (
        <div className="note note-bad">
          <Icon name="alert" />
          <div>
            <strong>Visible marks or damage</strong>
            <ul>{ai.visibleDefects.map((q) => <li key={q}>{q}</li>)}</ul>
            <p className="tiny muted" style={{ marginTop: "0.35rem" }}>If this isn&apos;t brand new, change the condition. The AI never sets condition for you.</p>
          </div>
        </div>
      )}
    </div>
  );
}
