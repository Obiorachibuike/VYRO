'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ArrowDownUp, Check, Loader2, Lock, RefreshCw, ShieldCheck } from 'lucide-react';
import { api, ApiRequestError, type MarketToken, type Portfolio, type SwapIntent } from '../lib/api';
import { formatCompactUsd, shortenAddress } from '../lib/format';
import { useWallet } from './wallet-provider';
import { Card, CardHead, ErrorState, Labeled, Skeleton, StatRow, StatusBadge, useToast } from './ui';
import { STATUS_LABEL } from '../lib/format';

import { NATIVE_SOL_MINT as SOL_MINT, USDC_MINT } from '../lib/constants';
const PRESETS = [25, 50, 75, 100] as const;

type Readiness = { trading: { enabled: boolean; missing: string[] }; blockers: string[] };

/**
 * Swap lifecycle: quote → review → sign (wallet) → record → submit → confirm.
 *
 * Two independent safety properties are enforced here and re-verified by the API:
 * the release gate must be open, and the exact reviewed bytes must be the bytes
 * that get signed. If submission is ambiguous the UI reconciles, never retries.
 */
export function TradePanel({ initialInput, initialOutput }: { initialInput?: string; initialOutput?: string } = {}) {
  const wallet = useWallet();
  const toast = useToast();
  const [inputMint, setInputMint] = useState(initialInput ?? SOL_MINT);
  const [outputMint, setOutputMint] = useState(initialOutput ?? USDC_MINT);
  const [amount, setAmount] = useState('');
  const [slippage, setSlippage] = useState(50);
  const [readiness, setReadiness] = useState<Readiness | null>(null);
  const [market, setMarket] = useState<Record<'input' | 'output', MarketToken | null>>({ input: null, output: null });
  const [intent, setIntent] = useState<SwapIntent | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [failure, setFailure] = useState<ApiRequestError | null>(null);
  const [result, setResult] = useState<{ signature: string; status: string } | null>(null);
  const [portfolio, setPortfolio] = useState<Portfolio | null>(null);

  useEffect(() => {
    api.get<Readiness>('/v1/trading/readiness').then(setReadiness).catch(() => setReadiness({ trading: { enabled: false, missing: ['readiness unavailable'] }, blockers: ['Could not read the trading readiness endpoint.'] }));
  }, []);

  useEffect(() => {
    if (!wallet.address) { setPortfolio(null); return; }
    api.get<Portfolio>(`/v1/wallets/${wallet.address}/portfolio`).then(setPortfolio).catch(() => setPortfolio(null));
  }, [wallet.address]);

  useEffect(() => {
    let cancelled = false;
    const load = async (mint: string, slot: 'input' | 'output') => {
      if (mint.length < 32) return;
      try {
        const token = await api.get<MarketToken>(`/v1/tokens/${mint}`);
        if (!cancelled) setMarket(previous => ({ ...previous, [slot]: token }));
      } catch { if (!cancelled) setMarket(previous => ({ ...previous, [slot]: null })); }
    };
    void load(inputMint, 'input');
    void load(outputMint, 'output');
    return () => { cancelled = true; };
  }, [inputMint, outputMint]);

  const inputDecimals = inputMint === SOL_MINT ? 9 : inputMint === USDC_MINT ? 6 : market.input?.mint === inputMint ? 0 : 9;
  const inputBalance = useMemo(() => {
    if (!portfolio) return null;
    if (inputMint === SOL_MINT) return portfolio.sol.uiAmount;
    const position = portfolio.positions.find(entry => entry.mint === inputMint);
    return position?.uiAmount ?? null;
  }, [portfolio, inputMint]);

  const rawAmountIn = useMemo(() => {
    const trimmed = amount.trim();
    if (!/^\d*\.?\d*$/.test(trimmed) || trimmed === '' || trimmed === '.') return null;
    const [whole, fraction = ''] = trimmed.split('.');
    if (fraction.length > inputDecimals) return 'too-precise';
    return `${whole || '0'}${fraction.padEnd(inputDecimals, '0')}`.replace(/^0+(?=\d)/, '');
  }, [amount, inputDecimals]);

  const gateOpen = readiness?.trading.enabled === true;

  const quote = useCallback(async () => {
    if (!wallet.authenticated) {
      setFailure(new ApiRequestError(401, { code: 'AUTH_REQUIRED', message: 'Verify wallet ownership before requesting a quote.', operation: 'trading.quote', timestamp: new Date().toISOString(), referenceId: 'client', recovery: 'Sign in with the connected wallet.' }, ''));
      return;
    }
    if (rawAmountIn === null || rawAmountIn === 'too-precise' || rawAmountIn === '0') {
      setFailure(new ApiRequestError(400, { code: 'INVALID_AMOUNT', message: rawAmountIn === 'too-precise' ? `Amount has more than ${inputDecimals} decimals for this mint.` : 'Enter a positive amount.', operation: 'trading.quote', timestamp: new Date().toISOString(), referenceId: 'client', recovery: 'Correct the amount and retry.' }, ''));
      return;
    }
    setBusy('quote');
    setFailure(null);
    setResult(null);
    try {
      const created = await api.post<SwapIntent>('/v1/trading/quote', { inputMint, outputMint, amountIn: rawAmountIn, slippageBps: slippage });
      setIntent(created);
      toast.push({ tone: 'ok', title: 'Quote received', body: `Minimum out ${created.quote?.minimumOutAmount ?? '—'} raw units` });
    } catch (error) {
      setFailure(error as ApiRequestError);
    } finally {
      setBusy(null);
    }
  }, [wallet.authenticated, rawAmountIn, inputDecimals, inputMint, outputMint, slippage, toast]);

  const prepare = useCallback(async () => {
    if (!intent) return;
    setBusy('prepare');
    setFailure(null);
    try {
      const prepared = await api.post<SwapIntent>(`/v1/trading/intents/${intent.id}/prepare`);
      setIntent(prepared);
    } catch (error) {
      setFailure(error as ApiRequestError);
    } finally {
      setBusy(null);
    }
  }, [intent]);

  const signAndSubmit = useCallback(async () => {
    if (!intent?.preparedTransaction) return;
    setBusy('sign');
    setFailure(null);
    try {
      // 1. Sign the exact bytes returned by the server.
      const signedTransaction = await wallet.signTransaction(intent.preparedTransaction);
      // 2. Record the signed transaction; the API re-decodes and compares fingerprints.
      const recorded = await api.post<SwapIntent & { signature: string }>(`/v1/trading/intents/${intent.id}/signed`, { signedTransaction });
      setIntent(recorded);
      setResult({ signature: recorded.signature, status: recorded.status });
      toast.push({ tone: 'ok', title: 'Signed transaction recorded', body: 'VYRO will now submit exactly these bytes once.' });
    } catch (error) {
      const ui = error as ApiRequestError;
      setFailure(ui);
      if (ui instanceof ApiRequestError && ui.code === 'WALLET_SIGNATURE_REJECTED') {
        toast.push({ tone: 'bad', title: 'Signature declined', body: 'Nothing was submitted on-chain.' });
      }
    } finally {
      setBusy(null);
    }
  }, [intent, wallet, toast]);

  const submit = useCallback(async () => {
    if (!intent) return;
    setBusy('submit');
    setFailure(null);
    try {
      const result = await api.post<{ intent: SwapIntent; submitted: boolean }>(`/v1/trading/intents/${intent.id}/submit`);
      setIntent(result.intent);
      if (result.intent.failureCode === 'TRANSACTION_SIMULATION_FAILED') {
        toast.push({ tone: 'bad', title: 'Simulation failed — nothing was sent', body: 'The transaction would have failed on-chain, so VYRO refused to broadcast it.' });
      } else if (result.submitted) {
        toast.push({ tone: 'ok', title: 'Broadcast once', body: 'Confirming against Mainnet. Confirmation is not instant.' });
      }
    } catch (error) {
      setFailure(error as ApiRequestError);
      const ui = error as ApiRequestError;
      // A transport failure after a signature exists is genuinely ambiguous: the
      // request may have reached the API, which may have reached the cluster.
      const definitelyNotSent = ui.status === 0 && !intent.submittedSignature;
      toast.push({
        tone: 'bad',
        title: definitelyNotSent ? 'Could not reach the API' : 'Submission outcome unknown',
        body: definitelyNotSent
          ? 'The request never reached the server, so no transaction was broadcast. Retry when the connection recovers.'
          : 'A transaction may have reached the cluster. Reconcile before retrying.',
      });
    } finally {
      setBusy(null);
    }
  }, [intent, toast]);

  const confirm = useCallback(async () => {
    if (!intent) return;
    setBusy('confirm');
    try {
      const result = await api.post<{ intent: SwapIntent }>(`/v1/trading/intents/${intent.id}/confirm`);
      setIntent(result.intent);
      if (result.intent.status === 'confirmed') toast.push({ tone: 'ok', title: 'Confirmed on Mainnet', body: `Commitment: ${result.intent.confirmationStatus ?? 'confirmed'}` });
      else if (result.intent.status === 'failed') toast.push({ tone: 'bad', title: 'Transaction failed on-chain' });
      else toast.push({ tone: 'info', title: 'Not yet confirmed', body: 'Still pending. Re-check in a few seconds.' });
    } catch (error) {
      setFailure(error as ApiRequestError);
    } finally {
      setBusy(null);
    }
  }, [intent, toast]);

  const reconcile = useCallback(async () => {
    if (!intent) return;
    setBusy('reconcile');
    try {
      const next = await api.post<SwapIntent>(`/v1/trading/intents/${intent.id}/reconcile`);
      setIntent(next);
      toast.push({ tone: 'ok', title: 'Reconciled against Mainnet', body: `Status: ${STATUS_LABEL[next.status] ?? next.status}` });
    } catch (error) {
      setFailure(error as ApiRequestError);
    } finally {
      setBusy(null);
    }
  }, [intent, toast]);

  const cancel = useCallback(async () => {
    if (!intent) return;
    setBusy('cancel');
    try {
      const next = await api.post<SwapIntent>(`/v1/trading/intents/${intent.id}/cancel`, { reason: 'user_cancelled' });
      setIntent(next);
    } catch (error) {
      setFailure(error as ApiRequestError);
    } finally {
      setBusy(null);
    }
  }, [intent]);

  const reset = () => { setIntent(null); setResult(null); setFailure(null); };
  const swapSides = () => { setInputMint(outputMint); setOutputMint(inputMint); reset(); };

  if (!wallet.connected) {
    return (
      <Card>
        <CardHead kicker="EXECUTION" title="Swap" subtitle="Connect a Wallet Standard Mainnet wallet to begin." />
        <div className="card-pad"><div className="state"><div className="state-icon"><Lock size={17} /></div><strong>Wallet required</strong><p>Use the Connect wallet button in the header. VYRO never asks for a seed phrase or private key.</p></div></div>
      </Card>
    );
  }

  return (
    <Card>
      <CardHead
        kicker="EXECUTION"
        title="Swap"
        subtitle="Quote → validate → construct → simulate → sign → submit → confirm → reconcile."
        action={readiness && <StatusBadge tone={gateOpen ? 'ok' : 'locked'}>{gateOpen ? 'Gate open' : 'Gate closed'}</StatusBadge>}
      />
      <div className="card-pad stack">
        {!gateOpen && (
          <div className="alert warn">
            <Lock size={15} style={{ flex: 'none', marginTop: 1 }} />
            <div>
              <div className="alert-title">Trading is release-gated</div>
              <div>The API refuses every quote and submission until security review, monitoring and explicit approval are recorded for this deployment.</div>
              {readiness && readiness.blockers.length > 0 && <div className="alert-meta">{readiness.blockers.slice(0, 3).join(' · ')}</div>}
            </div>
          </div>
        )}

        <div className="field">
          <label htmlFor="input-mint">You pay</label>
          <input id="input-mint" className="input" value={inputMint} onChange={event => { setInputMint(event.target.value.trim()); reset(); }} spellCheck={false} />
          {market.input && <div className="tiny dim">{market.input.symbol ?? 'Unknown'} · {formatCompactUsd(market.input.priceUsd) ?? 'unpriced'}</div>}
        </div>

        <div className="field">
          <label htmlFor="amount">Amount</label>
          <input id="amount" className="input" placeholder="0.00" inputMode="decimal" value={amount} onChange={event => { setAmount(event.target.value); reset(); }} aria-describedby="amount-help" />
          <div className="row" id="amount-help">
            <span className="tiny dim">{inputBalance !== null ? `Balance ${inputBalance}` : 'Balance unavailable'}</span>
            <span className="spacer" />
            {PRESETS.map(preset => (
              <button key={preset} className="btn ghost sm" disabled={inputBalance === null} onClick={() => {
                if (inputBalance === null) return;
                // String-based percentage to avoid floating-point financial math.
                const [whole, fraction = ''] = inputBalance.split('.');
                const digits = `${whole}${fraction}`.replace(/^0+/, '') || '0';
                const scaled = BigInt(digits) * BigInt(preset) / 100n;
                const base = 10n ** BigInt(fraction.length);
                const wholePart = scaled / base;
                const fracPart = (scaled % base).toString().padStart(fraction.length, '0');
                setAmount(fraction.length ? `${wholePart}.${fracPart}` : wholePart.toString());
                reset();
              }}>{preset}%</button>
            ))}
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'center', margin: '-4px 0' }}>
          <button className="btn ghost sm" onClick={swapSides} aria-label="Swap input and output mints"><ArrowDownUp size={14} /></button>
        </div>

        <div className="field">
          <label htmlFor="output-mint">You receive</label>
          <input id="output-mint" className="input" value={outputMint} onChange={event => { setOutputMint(event.target.value.trim()); reset(); }} spellCheck={false} />
          {market.output && <div className="tiny dim">{market.output.symbol ?? 'Unknown'} · {formatCompactUsd(market.output.priceUsd) ?? 'unpriced'}</div>}
        </div>

        <div className="field">
          <label htmlFor="slippage">Slippage tolerance</label>
          <div className="row" id="slippage">
            <div className="pill-group">
              {[10, 50, 100, 300].map(bps => (
                <button key={bps} className={slippage === bps ? 'active' : ''} onClick={() => { setSlippage(bps); reset(); }}>{bps / 100}%</button>
              ))}
            </div>
            <input className="input" style={{ width: 96 }} inputMode="numeric" value={String(slippage)} onChange={event => { setSlippage(Number(event.target.value.replace(/\D/g, '')) || 0); reset(); }} aria-label="Slippage in basis points" />
            <span className="tiny dim">bps</span>
          </div>
        </div>

        {failure && (
          <div className="alert error" role="alert">
            <AlertTriangle size={15} style={{ flex: 'none', marginTop: 1 }} />
            <div>
              <div className="alert-title">{failure.message || 'Request failed'}</div>
              {failure.body?.recovery && <div>{failure.body.recovery}</div>}
              <div className="alert-meta">{failure.code}{failure.referenceId ? ` · ref ${failure.referenceId.slice(0, 8)}` : ''}</div>
            </div>
          </div>
        )}

        {result && (
          <div className="alert success">
            <Check size={15} style={{ flex: 'none' }} />
            <div>
              <div className="alert-title">Submitted · {STATUS_LABEL[result.status] ?? result.status}</div>
              <div className="mono tiny break">{result.signature}</div>
              <div className="tiny" style={{ marginTop: 4 }}>Confirmation is not instant. Reconcile before treating it as final.</div>
            </div>
          </div>
        )}

        {!intent && (
          <button className="btn primary block" disabled={busy !== null || !gateOpen || rawAmountIn === null || rawAmountIn === 'too-precise' || rawAmountIn === '0'} onClick={() => void quote()}>
            {busy === 'quote' ? <><Loader2 size={14} className="spin" /> Requesting quote…</> : 'Review quote'}
          </button>
        )}

        {intent && (
          <QuoteReview
            intent={intent}
            onPrepare={() => void prepare()}
            onSign={() => void signAndSubmit()}
            onSubmit={() => void submit()}
            onConfirm={() => void confirm()}
            onReconcile={() => void reconcile()}
            onCancel={() => void cancel()}
            onReset={reset}
            busy={busy}
            gateOpen={gateOpen}
            authenticated={wallet.authenticated}
          />
        )}
      </div>
    </Card>
  );
}

function QuoteReview({ intent, onPrepare, onSign, onSubmit, onConfirm, onReconcile, onCancel, onReset, busy, gateOpen, authenticated }: {
  intent: SwapIntent; onPrepare: () => void; onSign: () => void; onSubmit: () => void; onConfirm: () => void;
  onReconcile: () => void; onCancel: () => void; onReset: () => void; busy: string | null; gateOpen: boolean; authenticated: boolean;
}) {
  const status = intent.status;
  return (
    <div className="stack">
      <hr className="sep" style={{ margin: '2px 0' }} />
      <div className="row between"><span className="kicker">INTENT {intent.id.slice(0, 8)}</span><StatusBadge tone={['confirmed'].includes(status) ? 'ok' : ['failed', 'expired', 'rejected'].includes(status) ? 'bad' : 'plain'}>{STATUS_LABEL[status] ?? status}</StatusBadge></div>
      {intent.quote && (
        <>
          <StatRow label="You pay (raw)" value={intent.amountIn} />
          <StatRow label="Expected out (raw)" value={intent.quote.outAmount} />
          <StatRow label="Minimum out (raw)" value={intent.quote.minimumOutAmount} />
          <StatRow label="Price impact" value={`${intent.quote.priceImpactPct}%`} />
          <StatRow label="Quote provider" value={intent.quote.provider} />
          <StatRow label="Quote age" value={`${intent.quote.freshForSeconds}s window`} />
        </>
      )}
      {intent.review && (
        <>
          <StatRow label="Fee payer" value={shortenAddress(intent.review.feePayer, 6, 6)} />
          <StatRow label="Instruction count" value={intent.review.instructionCount} />
          <StatRow label="Programs" value={intent.review.programs.map(program => shortenAddress(program, 4, 4)).join(' · ')} />
          <StatRow label="Message size" value={`${intent.review.messageBytes} bytes`} />
        </>
      )}

      {intent.preparedTransaction && ['prepared', 'reviewed'].includes(status) && (
        <div className="alert info">
          <ShieldCheck size={15} style={{ flex: 'none' }} />
          <div>VYRO verified that the transaction builds only on Jupiter swap and fee instructions and fits the 1232-byte limit. Signing sends nothing; submission happens only after you approve in the next step.</div>
        </div>
      )}

      <div className="row wrap" style={{ gap: 8 }}>
        {['created', 'quoted', 'reviewed'].includes(status) && !intent.preparedTransaction && (
          <button className="btn primary block" onClick={onPrepare} disabled={busy !== null || !gateOpen}>
            {busy === 'prepare' ? <><Loader2 size={14} /> Building transaction…</> : 'Build transaction for review'}
          </button>
        )}
        {intent.preparedTransaction && ['prepared', 'reviewed'].includes(status) && (
          <>
            <button className="btn primary block" onClick={onSign} disabled={busy !== null || !gateOpen || !authenticated}>
              {busy === 'sign' ? <><Loader2 size={14} /> Awaiting wallet…</> : 'Sign in wallet'}
            </button>
            <button className="btn ghost block" onClick={onCancel} disabled={busy !== null}>Cancel intent</button>
          </>
        )}
        {status === 'wallet_submitting' && (
          <>
            <div className="alert info">
              <ShieldCheck size={15} style={{ flex: 'none' }} />
              <div>Your signature is recorded. Broadcasting is a separate step performed once by the server after a preflight simulation; VYRO never resends an ambiguous transaction.</div>
            </div>
            <button className="btn primary block" onClick={onSubmit} disabled={busy !== null}>
              {busy === 'submit' ? <><Loader2 size={14} /> Re-simulating &amp; broadcasting…</> : 'Simulate & submit once'}
            </button>
            <button className="btn ghost block" onClick={onReconcile} disabled={busy !== null}>Reconcile instead</button>
          </>
        )}
        {status === 'submitted' && (
          <>
            <div className="alert warn">
              <AlertTriangle size={15} style={{ flex: 'none' }} />
              <div>Submitted, not confirmed. An unconfirmed transaction is never treated as successful. Confirmation status: {intent.confirmationStatus ?? 'unknown'}.</div>
            </div>
            <button className="btn primary block" onClick={onConfirm} disabled={busy !== null}>
              {busy === 'confirm' ? <><RefreshCw size={14} className="spin" /> Reading cluster…</> : 'Check confirmation'}
            </button>
            <button className="btn ghost block" onClick={onReconcile} disabled={busy !== null}>Reconcile history</button>
          </>
        )}
        {['confirmed', 'failed', 'expired', 'rejected'].includes(status) && (
          <button className="btn block" onClick={onReset}>Start a new swap</button>
        )}
        {intent.submittedSignature && (
          <a className="btn ghost block" href={`https://solscan.io/tx/${intent.submittedSignature}`} target="_blank" rel="noreferrer noopener">View on Solscan</a>
        )}
      </div>
    </div>
  );
}
