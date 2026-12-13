import type { MintObservation } from '../wallet/mint.js';
import type { TokenMarket } from '../market/types.js';
import type { HolderDistribution } from '../market/types.js';
import { TOKEN_2022_PROGRAM } from '../solana/constants.js';

export const ANALYZER_VERSION = '1.0.0';

export type RiskSeverity = 'info' | 'low' | 'medium' | 'high' | 'critical';

export type RiskIndicator = {
  code: string;
  severity: RiskSeverity;
  /** Human sentence describing the observed evidence. */
  detail: string;
};

export type RiskCategory = 'unknown' | 'low_information' | 'elevated' | 'high' | 'critical';

export type RiskAssessment = {
  mint: string;
  score: number;
  category: RiskCategory;
  indicators: RiskIndicator[];
  limitations: string[];
  analyzerVersion: string;
  analyzedAt: string;
  /** Explicitly restates that a low score is not a safety guarantee. */
  disclaimer: string;
};

export type RiskInput = {
  mint: MintObservation | null;
  market: TokenMarket | null;
  holders: HolderDistribution | null;
  knownMalicious: boolean;
};

const SEVERITY_WEIGHT: Record<RiskSeverity, number> = { info: 0, low: 3, medium: 10, high: 22, critical: 40 };

const SUSPICIOUS_EXTENSIONS = new Set([
  'transferHook', 'permanentDelegate', 'nonTransferable', 'defaultAccountState', 'confidentialTransferMint',
  'transferFeeConfig', 'interestBearingConfig', 'mintCloseAuthority',
]);

/**
 * Deterministic, evidence-first risk scoring.
 *
 * Design rules:
 * - Missing data lowers confidence, not risk. A token with no observable data is
 *   `unknown`/`low_information`, never `low`.
 * - "low" is never returned, because risk tooling cannot prove a token is safe.
 *   The lowest positive category is `low_information` at score 0 with an explicit
 *   note that absence of indicators is not evidence of safety.
 * - Every score is accompanied by the exact indicators that produced it.
 */
export function assessToken(input: RiskInput): RiskAssessment {
  const indicators: RiskIndicator[] = [];
  const limitations: string[] = [
    'On-chain state is a point-in-time observation from a single RPC; it can change after analysis.',
    'Holder concentration is derived from RPC largest-account data and may include program-owned vaults.',
    'No analysis can guarantee a token is not a scam, honeypot or rug pull.',
  ];

  if (input.knownMalicious) {
    indicators.push({ code: 'KNOWN_MALICIOUS', severity: 'critical', detail: 'This mint appears on a maintained list of addresses implicated in abuse.' });
  }

  const mint = input.mint;
  if (!mint) {
    indicators.push({ code: 'MINT_UNOBSERVED', severity: 'medium', detail: 'The mint account could not be read from Mainnet, so authority state is unknown.' });
    limitations.push('Mint authority, freeze authority and extensions could not be verified.');
  } else {
    if (mint.mintAuthority) {
      indicators.push({ code: 'MINT_AUTHORITY_ACTIVE', severity: 'high', detail: 'The mint authority is still present and can mint new supply.' });
    } else {
      indicators.push({ code: 'MINT_AUTHORITY_DISABLED', severity: 'info', detail: 'The mint authority is disabled; no further supply can be minted by the current authority.' });
    }
    if (mint.freezeAuthority) {
      indicators.push({ code: 'FREEZE_AUTHORITY_ACTIVE', severity: 'high', detail: 'The freeze authority can freeze token accounts, blocking holders from transferring.' });
    } else {
      indicators.push({ code: 'FREEZE_AUTHORITY_DISABLED', severity: 'info', detail: 'The freeze authority is disabled.' });
    }
    if (!mint.metadata) {
      indicators.push({ code: 'METADATA_ABSENT', severity: 'medium', detail: 'No Metaplex metadata account was found; name and symbol are unverified off-chain claims.' });
      limitations.push('Token name and symbol are unverified and may not match any legitimate project.');
    }
    for (const extension of mint.extensions) {
      if (SUSPICIOUS_EXTENSIONS.has(extension)) {
        indicators.push({ code: `TOKEN_EXTENSION_${extension.toUpperCase()}`, severity: extension === 'permanentDelegate' || extension === 'transferHook' ? 'high' : 'medium', detail: `Token-2022 extension "${extension}" can alter transfer behaviour or account control.` });
      }
    }
    if (mint.program === TOKEN_2022_PROGRAM && mint.extensions.length === 0) {
      indicators.push({ code: 'TOKEN_2022_NO_EXTENSIONS', severity: 'info', detail: 'Token-2022 mint with no extensions observed.' });
    }
  }

  const market = input.market;
  if (!market) {
    indicators.push({ code: 'MARKET_DATA_MISSING', severity: 'medium', detail: 'No market pair data was returned; liquidity and trading activity cannot be evaluated.' });
    limitations.push('Liquidity, volume and price history are unavailable from the configured providers.');
  } else {
    const liquidity = market.liquidityUsd === null ? null : Number(market.liquidityUsd);
    if (liquidity === null || !Number.isFinite(liquidity)) {
      indicators.push({ code: 'LIQUIDITY_UNKNOWN', severity: 'medium', detail: 'Liquidity could not be determined from provider data.' });
    } else if (liquidity < 5_000) {
      indicators.push({ code: 'LIQUIDITY_VERY_LOW', severity: 'critical', detail: `Observed liquidity is about $${liquidity.toFixed(0)}; exiting a position may be impossible without severe slippage.` });
    } else if (liquidity < 25_000) {
      indicators.push({ code: 'LIQUIDITY_LOW', severity: 'high', detail: `Observed liquidity is about $${liquidity.toFixed(0)}, which is small for safe position sizing.` });
    } else {
      indicators.push({ code: 'LIQUIDITY_OBSERVED', severity: 'info', detail: `Provider reports about $${liquidity.toFixed(0)} of liquidity across observed pairs.` });
    }
    if (market.freshness === 'stale') {
      indicators.push({ code: 'MARKET_DATA_STALE', severity: 'medium', detail: 'The latest market observation is outside the freshness window.' });
      limitations.push('Market figures may no longer reflect current prices.');
    }
    const change = market.priceChange24hPct === null ? null : Number(market.priceChange24hPct);
    if (change !== null && Number.isFinite(change) && Math.abs(change) > 60) {
      indicators.push({ code: 'PRICE_VOLATILITY_EXTREME', severity: 'medium', detail: `The 24h price change was ${change.toFixed(1)}%, indicating unstable pricing.` });
    }
  }

  const holders = input.holders;
  if (holders && holders.topHolders.length > 0) {
    const top = holders.topHolders[0];
    const topShare = Number(top.sharePct);
    if (Number.isFinite(topShare)) {
      if (topShare > 50) {
        indicators.push({ code: 'HOLDER_CONCENTRATION_EXTREME', severity: 'critical', detail: `The largest observed account holds ${topShare.toFixed(1)}% of supply.` });
      } else if (topShare > 20) {
        indicators.push({ code: 'HOLDER_CONCENTRATION_HIGH', severity: 'high', detail: `The largest observed account holds ${topShare.toFixed(1)}% of supply.` });
      } else if (topShare > 10) {
        indicators.push({ code: 'HOLDER_CONCENTRATION_ELEVATED', severity: 'medium', detail: `The largest observed account holds ${topShare.toFixed(1)}% of supply.` });
      } else {
        indicators.push({ code: 'HOLDER_CONCENTRATION_OBSERVED', severity: 'info', detail: `The largest observed account holds ${topShare.toFixed(1)}% of supply.` });
      }
    }
    const top10 = holders.topHolders.slice(0, 10).reduce((total, holder) => total + Number(holder.sharePct), 0);
    if (Number.isFinite(top10) && top10 > 80) {
      indicators.push({ code: 'TOP10_CONCENTRATION', severity: 'high', detail: `The ten largest observed accounts hold about ${top10.toFixed(1)}% of supply.` });
    }
    limitations.push(...holders.limitations);
  } else {
    indicators.push({ code: 'HOLDER_DATA_UNAVAILABLE', severity: 'low', detail: 'Holder distribution could not be observed; concentration risk is unknown.' });
  }

  const score = Math.min(100, indicators.filter(indicator => indicator.severity !== 'info').reduce((total, indicator) => total + SEVERITY_WEIGHT[indicator.severity], 0));
  const severeCount = indicators.filter(indicator => indicator.severity === 'critical' || indicator.severity === 'high').length;
  const observedSources = [mint, market, holders].filter(Boolean).length;

  // Insufficient observation coverage caps confidence: an unobserved token is
  // reported as low-information/unknown even if the numeric score is non-zero,
  // because the score would otherwise imply a precision the data cannot support.
  const category: RiskCategory = observedSources === 0
    ? 'unknown'
    : observedSources < 2
      ? 'low_information'
      : score >= 60 || indicators.some(indicator => indicator.severity === 'critical')
        ? 'critical'
        : score >= 35 || severeCount >= 2
          ? 'high'
          : score >= 15
            ? 'elevated'
            : 'low_information';

  return {
    mint: input.mint?.mint ?? 'unknown',
    score,
    category,
    indicators,
    limitations: [...new Set(limitations)],
    analyzerVersion: ANALYZER_VERSION,
    analyzedAt: new Date().toISOString(),
    disclaimer: 'VYRO risk scores describe observed on-chain and market indicators only. A low score is not a safety guarantee and never means a token is safe.',
  };
}

export function riskCategoryLabel(category: RiskCategory): string {
  switch (category) {
    case 'critical': return 'Critical indicators observed';
    case 'high': return 'High risk indicators';
    case 'elevated': return 'Elevated risk indicators';
    case 'low_information': return 'Limited information';
    default: return 'Unknown';
  }
}
