'use client';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Info, Lock, X } from 'lucide-react';
import type { ApiRequestError } from '../lib/api';

/* --------------------------------------------------------------- async state */
export type AsyncState<T> =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'success'; data: T }
  | { status: 'error'; error: ApiRequestError };

/**
 * Runs an async loader with a cancellable, race-guarded lifecycle so a slow
 * response can never overwrite a newer one.
 */
export function useAsync<T>(loader: () => Promise<T>, deps: unknown[]) {
  const [state, setState] = useState<AsyncState<T>>({ status: 'idle' });
  const generation = useRef(0);

  const run = useCallback(async () => {
    const current = ++generation.current;
    setState({ status: 'loading' });
    try {
      const data = await loader();
      if (current === generation.current) setState({ status: 'success', data });
    } catch (error) {
      if (current === generation.current) setState({ status: 'error', error: error as ApiRequestError });
    }
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { void run(); }, [run]);
  return { state, reload: run };
}

/* --------------------------------------------------------------- surfaces */
export function Labeled({ label, children }: { label: string; children: ReactNode }) {
  return <div><div className="kicker" style={{ marginBottom: 4 }}>{label}</div>{children}</div>;
}

export function Card({ children, className = '', style }: { children: ReactNode; className?: string; style?: React.CSSProperties }) {
  return <section className={`card ${className}`} style={style}>{children}</section>;
}

export function CardHead({ title, subtitle, action, kicker }: { title: string; subtitle?: string; action?: ReactNode; kicker?: string }) {
  return (
    <div className="card-head">
      <div>
        {kicker && <div className="kicker">{kicker}</div>}
        <h2 style={kicker ? { marginTop: 6 } : undefined}>{title}</h2>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}

export function Skeleton({ rows = 3 }: { rows?: number }) {
  return <div aria-busy="true" aria-label="Loading">{Array.from({ length: rows }).map((_, index) => <div key={index} className="skeleton skeleton-row" />)}</div>;
}

export function EmptyState({ icon, title, description, action }: { icon?: ReactNode; title: string; description: string; action?: ReactNode }) {
  return (
    <div className="state">
      <div className="state-icon">{icon ?? <Info size={18} />}</div>
      <strong>{title}</strong>
      <p>{description}</p>
      {action}
    </div>
  );
}

/**
 * Every failure carries code, human message, reference id and recovery guidance.
 *
 * The fallback text intentionally says nothing about transaction state: this
 * component is used for read failures, and claiming "nothing was submitted
 * on-chain" from a failed price lookup is both confusing and untrue.
 */
export function ErrorState({ error, onRetry }: { error: ApiRequestError; onRetry?: () => void }) {
  const isTransport = error.status === 0;
  return (
    <div className="state" role="alert">
      <div className="state-icon" style={{ color: 'var(--red)', borderColor: 'rgba(255,92,102,0.4)' }}><AlertTriangle size={18} /></div>
      <strong>{error.message}</strong>
      <p>{error.recovery ?? 'Retry the request. This view reads data only; it does not place orders.'}</p>
      <div className="tiny dim mono">
        {error.code}{error.referenceId ? ` · ref ${error.referenceId.slice(0, 8)}` : ''}
      </div>
      {isTransport && (
        <a className="tiny dim" href="/status/api" target="_blank" rel="noreferrer" style={{ textDecoration: 'underline' }}>
          Run deployment diagnostics
        </a>
      )}
      {onRetry && <button className="btn sm" onClick={onRetry}>Retry</button>}
    </div>
  );
}

/* --------------------------------------------------------------- data display */
export function StatusBadge({ tone, children }: { tone: 'ok' | 'warn' | 'bad' | 'locked' | 'critical' | 'plain'; children: ReactNode }) {
  return <span className={`badge ${tone === 'plain' ? '' : tone}`}>{children}</span>;
}

export function LockedNotice({ capability, reason }: { capability: string; reason: string }) {
  return (
    <div className="alert warn">
      <Lock size={15} style={{ flex: 'none', marginTop: 1 }} />
      <div>
        <div className="alert-title">{capability} is disabled for this release</div>
        <div>{reason}</div>
      </div>
    </div>
  );
}

export function Metric({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: ReactNode; tone?: 'up' | 'down' }) {
  return (
    <div className="card metric">
      <div className="label">{label}</div>
      <div className={`value ${tone ?? ''}`}>{value}</div>
      {hint && <div className="hint">{hint}</div>}
    </div>
  );
}

export function StatRow({ label, value }: { label: string; value: ReactNode }) {
  return <div className="stat-row"><span className="k">{label}</span><span className="v">{value}</span></div>;
}

/* --------------------------------------------------------------- dialogs */
export function Modal({ title, onClose, children, footer, labelledBy = 'modal-title' }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; labelledBy?: string }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby={labelledBy}>
        <div className="modal-head">
          <h3 id={labelledBy}>{title}</h3>
          <button className="btn ghost sm" onClick={onClose} aria-label="Close dialog"><X size={15} /></button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

/* --------------------------------------------------------------- toasts */
type Toast = { id: number; tone: 'ok' | 'bad' | 'info'; title: string; body?: string };
const ToastContext = createContext<{ push: (toast: Omit<Toast, 'id'>) => void }>({ push: () => {} });

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((toast: Omit<Toast, 'id'>) => {
    const id = Date.now() + Math.random();
    setToasts(previous => [...previous.slice(-3), { ...toast, id }]);
    setTimeout(() => setToasts(previous => previous.filter(item => item.id !== id)), 7000);
  }, []);
  const value = useMemo(() => ({ push }), [push]);
  return (
    <ToastContext.Provider value={value}>
      {children}
      <div style={{ position: 'fixed', bottom: 20, right: 20, display: 'flex', flexDirection: 'column', gap: 8, zIndex: 200, maxWidth: 380 }} aria-live="polite">
        {toasts.map(toast => (
          <div key={toast.id} className={`alert ${toast.tone === 'ok' ? 'success' : toast.tone === 'bad' ? 'error' : 'info'}`} style={{ boxShadow: '0 18px 40px rgba(0,0,0,0.5)', background: 'var(--surface)' }}>
            {toast.tone === 'ok' ? <CheckCircle2 size={15} style={{ flex: 'none', marginTop: 1 }} /> : <Info size={15} style={{ flex: 'none', marginTop: 1 }} />}
            <div>
              <div className="alert-title">{toast.title}</div>
              {toast.body && <div>{toast.body}</div>}
            </div>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}

/* --------------------------------------------------------------- helpers */
export function CopyButton({ value, label = 'Copy' }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      className="btn ghost sm"
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        } catch { /* clipboard unavailable */ }
      }}
      aria-label={`${label} ${value}`}
    >
      {copied ? 'Copied' : label}
    </button>
  );
}

export function PercentText({ value }: { value: string | null }) {
  if (value === null) return <span className="dim">—</span>;
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return <span className="dim">—</span>;
  const tone = numeric > 0 ? 'up' : numeric < 0 ? 'down' : 'muted';
  return <span className={tone}>{`${numeric > 0 ? '+' : ''}${numeric.toFixed(2)}%`}</span>;
}

export function DataAge({ iso, staleAfterSeconds = 120 }: { iso: string | null; staleAfterSeconds?: number }) {
  const [, force] = useState(0);
  useEffect(() => {
    // Tick at a rate that keeps second-level ages honest without re-rendering constantly.
    const timer = setInterval(() => force(value => value + 1), 1_000);
    return () => clearInterval(timer);
  }, []);
  if (!iso) return <span className="dim">no timestamp</span>;
  const seconds = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  const text = seconds < 60 ? `${seconds}s ago` : seconds < 3600 ? `${Math.floor(seconds / 60)}m ago` : `${Math.floor(seconds / 3600)}h ago`;
  return <span className={seconds > staleAfterSeconds ? 'amber' : 'dim'}>{text}</span>;
}

/* --------------------------------------------------------------- live data */

export type LiveState = 'connecting' | 'live' | 'stale' | 'offline';

/**
 * Polls a loader on an interval without ever flashing a loading state after the
 * first success. Stale data stays on screen and is labelled, rather than being
 * replaced by a spinner or an error page: a provider hiccup must not destroy a
 * dashboard the user is reading.
 */
export function useLive<T>(
  loader: () => Promise<T>,
  deps: unknown[],
  options: { intervalMs?: number; enabled?: boolean } = {},
) {
  const { intervalMs = 15_000, enabled = true } = options;
  const [state, setState] = useState<AsyncState<T>>({ status: 'idle' });
  const [lastSuccessAt, setLastSuccessAt] = useState<string | null>(null);
  const [consecutiveFailures, setConsecutiveFailures] = useState(0);
  const [lastError, setLastError] = useState<ApiRequestError | null>(null);
  const generation = useRef(0);
  const loaderRef = useRef(loader);
  loaderRef.current = loader;

  const load = useCallback(async (mode: 'initial' | 'refresh') => {
    const current = ++generation.current;
    if (mode === 'initial') setState(previous => previous.status === 'success' ? previous : { status: 'loading' });
    try {
      const data = await loaderRef.current();
      if (current !== generation.current) return;
      setState({ status: 'success', data });
      setLastSuccessAt(new Date().toISOString());
      setConsecutiveFailures(0);
      setLastError(null);
    } catch (error) {
      if (current !== generation.current) return;
      const apiError = error as ApiRequestError;
      setLastError(apiError);
      setConsecutiveFailures(count => count + 1);
      // Keep showing the last good data; only surface an error screen when there
      // is nothing to show at all.
      setState(previous => previous.status === 'success' ? previous : { status: 'error', error: apiError });
    }
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    void load(state.status === 'success' ? 'refresh' : 'initial');

    const schedule = () => {
      if (cancelled) return;
      // Back off while failing so a provider outage is not hammered.
      const delay = Math.min(intervalMs * Math.max(1, 2 ** Math.min(consecutiveFailures, 4)), intervalMs * 16);
      timer = setTimeout(tick, delay);
    };
    const tick = () => {
      if (cancelled) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        // Do not poll a tab nobody is looking at; resume immediately on focus.
        timer = setTimeout(tick, intervalMs);
        return;
      }
      void load('refresh').finally(schedule);
    };
    let timer = setTimeout(tick, intervalMs);

    const onVisible = () => { if (document.visibilityState === 'visible') void load('refresh'); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { cancelled = true; clearTimeout(timer); document.removeEventListener('visibilitychange', onVisible); };
  }, [load, intervalMs, enabled, consecutiveFailures, state.status]);

  const liveState: LiveState = state.status === 'error'
    ? 'offline'
    : consecutiveFailures > 0
      ? 'stale'
      : state.status === 'success'
        ? 'live'
        : 'connecting';

  return {
    state,
    liveState,
    lastSuccessAt,
    lastError,
    stale: consecutiveFailures > 0,
    refresh: () => load('refresh'),
    reload: () => load('initial'),
  };
}

/** The LIVE / STALE / OFFLINE indicator, with the age of the last good sample. */
export function LiveIndicator({ state, lastUpdatedAt }: { state: LiveState; lastUpdatedAt: string | null }) {
  const label = state === 'live' ? 'LIVE' : state === 'connecting' ? 'CONNECTING' : state === 'stale' ? 'STALE' : 'OFFLINE';
  const tone = state === 'live' ? 'ok' : state === 'connecting' ? 'plain' : state === 'stale' ? 'warn' : 'bad';
  return (
    <span className="row" style={{ gap: 8, alignItems: 'center' }}>
      <span className={`badge ${tone}`} style={{ gap: 6 }}>
        <span className="live-dot" data-state={state} aria-hidden="true" />
        {label}
      </span>
      <span className="tiny dim">
        {lastUpdatedAt ? <DataAge iso={lastUpdatedAt} /> : 'waiting for first sample'}
      </span>
    </span>
  );
}

/**
 * Shown above data that is no longer being refreshed. States plainly that the
 * numbers are old, so stale values are never mistaken for live ones.
 */
export function StaleBanner({ lastUpdatedAt, error, onRetry }: { lastUpdatedAt: string | null; error: ApiRequestError | null; onRetry?: () => void }) {
  return (
    <div className="alert warn" role="status" style={{ marginBottom: 12 }}>
      <AlertTriangle size={15} style={{ flex: 'none', marginTop: 1 }} />
      <div style={{ flex: 1 }}>
        <div className="alert-title">Showing the last successful reading</div>
        <div>
          {error?.code === 'MARKET_PROVIDER_RATE_LIMITED'
            ? 'The market provider is rate limiting VYRO. Values below are not current.'
            : 'Live refresh is failing, so these values are not current.'}
          {lastUpdatedAt ? <> Last updated <DataAge iso={lastUpdatedAt} staleAfterSeconds={0} />.</> : null}
        </div>
      </div>
      {onRetry && <button className="btn ghost sm" onClick={onRetry}>Retry now</button>}
    </div>
  );
}
