import { randomUUID } from 'node:crypto';

/**
 * Log redaction policy.
 *
 * Wallet addresses and transaction signatures are personal-linkable data; URLs
 * may carry RPC/provider API keys. The logger therefore never receives raw
 * error objects, request URLs of upstream calls, cookies or authorization
 * headers. Only allow-listed scalar keys survive.
 */
const ALLOWED_KEYS = new Set([
  'level', 'time', 'msg', 'referenceId', 'operation', 'code', 'statusCode', 'errorType', 'errorCode',
  'route', 'method', 'status', 'durationMs', 'service', 'cluster', 'commitment', 'stage',
  'wallet', 'mint', 'signature', 'intentId', 'capability', 'provider', 'count', 'ageMs',
  'slot', 'state', 'component', 'pid', 'hostname', 'version', 'env', 'feature', 'outcome',
]);

export function createRedactor() {
  return (value: unknown): unknown => {
    if (value === null || typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map(item => createRedactor()(item));
    const source = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(source)) {
      if (!ALLOWED_KEYS.has(key)) {
        // Explicitly drop unknown keys rather than serialising them.
        continue;
      }
      if (item !== null && typeof item === 'object') {
        out[key] = '[object]';
        continue;
      }
      out[key] = item;
    }
    return out;
  };
}

export type LoggerOptions = {
  level?: string;
  write?: (line: string) => void;
  now?: () => number;
};

export type LogFields = Record<string, string | number | boolean | null | undefined>;

/** Minimal structured logger: one JSON object per line, redacted, no raw errors. */
export function createLogger(options: LoggerOptions = {}) {
  const levels = ['trace', 'debug', 'info', 'warn', 'error', 'fatal'] as const;
  const threshold = levels.indexOf((options.level ?? 'info') as (typeof levels)[number]);
  const write = options.write ?? ((line: string) => process.stdout.write(line + '\n'));
  const now = options.now ?? Date.now;
  const emit = (level: (typeof levels)[number], fields: LogFields) => {
    if (level === 'trace' || level === 'debug') {
      if (threshold > levels.indexOf(level)) return;
    } else if (threshold > levels.indexOf(level)) return;
    const payload: Record<string, unknown> = { level, time: now(), msg: fields.msg ?? undefined };
    for (const [key, value] of Object.entries(fields)) {
      if (key === 'msg' || value === undefined) continue;
      if (!ALLOWED_KEYS.has(key)) continue;
      payload[key] = value;
    }
    write(JSON.stringify(payload));
  };
  return {
    trace: (fields: LogFields) => emit('trace', fields),
    debug: (fields: LogFields) => emit('debug', fields),
    info: (fields: LogFields) => emit('info', fields),
    warn: (fields: LogFields) => emit('warn', fields),
    error: (fields: LogFields) => emit('error', fields),
    fatal: (fields: LogFields) => emit('fatal', fields),
    child: (_bindings: LogFields) => createLogger(options),
  };
}
export type Logger = ReturnType<typeof createLogger>;

export function newReferenceId(): string {
  return randomUUID();
}

/**
 * Reduces an uncaught exception to a bounded, non-revealing descriptor.
 *
 * `cause` chains and messages are deliberately excluded: provider errors in
 * this codebase can contain URLs with API keys.
 */
export function safeErrorDescriptor(error: unknown): { errorType: string; errorCode?: string } {
  if (error && typeof error === 'object') {
    const name = 'name' in error && typeof error.name === 'string' ? error.name : 'Error';
    const code = 'code' in error && typeof (error as { code?: unknown }).code === 'string' ? (error as { code: string }).code : undefined;
    return code ? { errorType: name, errorCode: code } : { errorType: name };
  }
  return { errorType: 'NonErrorThrow' };
}
