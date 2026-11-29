"use client";
import { createContext, useCallback, useContext, useRef, useState } from "react";
import { Dialog } from "./Dialog";
import { Icon } from "./Icon";

type ToastOpts = { tone?: "default" | "bad"; action?: { label: string; onClick: () => void }; duration?: number; onClose?: () => void };
type Toast = ToastOpts & { id: number; message: string };
type ConfirmOpts = { title: string; body?: React.ReactNode; confirmLabel: string; cancelLabel?: string; danger?: boolean };

const Ctx = createContext<{
  toast: (message: string, opts?: ToastOpts) => void;
  confirm: (opts: ConfirmOpts) => Promise<boolean>;
} | null>(null);

/** App-wide toasts + a styled confirm dialog (replaces window.confirm/alert). */
export function UiProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [ask, setAsk] = useState<(ConfirmOpts & { resolve: (v: boolean) => void }) | null>(null);
  const seq = useRef(0);
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());

  const dismiss = useCallback((id: number, fire = true) => {
    const t = timers.current.get(id);
    if (t) clearTimeout(t);
    timers.current.delete(id);
    setToasts((list) => {
      const hit = list.find((x) => x.id === id);
      if (hit && fire) queueMicrotask(() => hit.onClose?.());
      return list.filter((x) => x.id !== id);
    });
  }, []);

  const toast = useCallback(
    (message: string, opts: ToastOpts = {}) => {
      const id = ++seq.current;
      setToasts((list) => [...list.slice(-2), { id, message, ...opts }]);
      timers.current.set(id, setTimeout(() => dismiss(id), opts.duration ?? (opts.action ? 6000 : 3200)));
    },
    [dismiss],
  );

  const confirm = useCallback((opts: ConfirmOpts) => new Promise<boolean>((resolve) => setAsk({ ...opts, resolve })), []);
  const answer = (v: boolean) => {
    ask?.resolve(v);
    setAsk(null);
  };

  return (
    <Ctx.Provider value={{ toast, confirm }}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast${t.tone === "bad" ? " bad" : ""}`}>
            <span className="grow">{t.message}</span>
            {t.action && (
              <button
                className="toast-act"
                onClick={() => {
                  t.action!.onClick();
                  dismiss(t.id, false);
                }}
              >
                {t.action.label}
              </button>
            )}
            <button className="toast-x" onClick={() => dismiss(t.id)} aria-label="Dismiss">
              <Icon name="x" size={16} />
            </button>
          </div>
        ))}
      </div>
      {ask && (
        <Dialog
          title={ask.title}
          onClose={() => answer(false)}
          footer={
            <>
              <button className="btn" onClick={() => answer(false)}>{ask.cancelLabel ?? "Cancel"}</button>
              <button className={`btn ${ask.danger ? "btn-danger-solid" : "btn-primary"}`} onClick={() => answer(true)} data-autofocus>
                {ask.confirmLabel}
              </button>
            </>
          }
        >
          {typeof ask.body === "string" ? <p className="muted">{ask.body}</p> : ask.body}
        </Dialog>
      )}
    </Ctx.Provider>
  );
}

export function useUi() {
  const c = useContext(Ctx);
  if (!c) throw new Error("useUi must be used inside <UiProvider>");
  return c;
}
