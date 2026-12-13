import type { Database } from '../db/client.js';
import { auditEvents } from '../db/schema.js';

export type AuditActor = { type: 'user' | 'system' | 'anonymous'; id?: string };

export type AuditEntry = {
  actor: AuditActor;
  action: string;
  target?: string;
  outcome: 'success' | 'failure' | 'denied';
  metadata?: Record<string, unknown>;
};

export interface AuditSink {
  record(entry: AuditEntry): Promise<void>;
}

/**
 * Audit trail for security-relevant actions (sign-in, quote, prepare, submit,
 * cancellation, rejections). Writes are best-effort: an audit failure must not
 * break the request, but it is logged so operators can detect gaps.
 */
export function createAuditSink(db: Database | undefined, onError?: (entry: AuditEntry) => void): AuditSink {
  return {
    async record(entry) {
      if (!db) return;
      try {
        await db.insert(auditEvents).values({
          actorType: entry.actor.type,
          actorId: entry.actor.id ?? null,
          action: entry.action.slice(0, 64),
          target: entry.target?.slice(0, 120) ?? null,
          outcome: entry.outcome,
          metadata: sanitizeMetadata(entry.metadata),
        });
      } catch {
        onError?.(entry);
      }
    },
  };
}

const FORBIDDEN_KEYS = /signature|signed|message|token|cookie|secret|authorization|key/i;

/** Audit metadata is allow-list-shaped: no signatures, no signed payloads, no cookies. */
export function sanitizeMetadata(metadata: Record<string, unknown> | undefined): Record<string, unknown> | null {
  if (!metadata) return null;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(metadata)) {
    if (FORBIDDEN_KEYS.test(key)) continue;
    if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) out[key] = typeof value === 'string' ? value.slice(0, 200) : value;
  }
  return Object.keys(out).length > 0 ? out : null;
}

export function createNoopAudit(): AuditSink {
  return { async record() {} };
}
