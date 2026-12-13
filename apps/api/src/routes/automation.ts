import { z } from 'zod';
import { eq, and, desc } from 'drizzle-orm';
import type { AppContext } from '../app.js';
import { AppError } from '../errors.js';
import { requireUser } from '../http/context.js';
import { automationConfigs, automationEvents, limitOrders, notifications } from '../db/schema.js';
import { address } from '@solana/kit';
import { capabilityState } from '../release/controls.js';

const automationBody = z.object({
  kind: z.enum(['limit_order', 'sniper', 'copy_trading', 'strategy']),
  name: z.string().min(2).max(80),
  config: z.record(z.string(), z.unknown()),
});

/**
 * Automation configuration surface (limit orders, sniper, copy trading, strategies).
 *
 * Design boundaries, deliberately narrower than the capability name suggests:
 * - Configurations can be created, listed, paused, resumed, cancelled and
 *   emergency-disabled. They are persisted with `draft` status.
 * - No executor exists. Activation requires the corresponding capability gate,
 *   which is closed because no monitors, executors or execution logs are
 *   implemented.
 * - Creating or activating a configuration never signs or submits a transaction.
 */
export function registerAutomationRoutes(context: AppContext): void {
  const { app, database, env, audit, health } = context;

  function requireDb() {
    if (!database.db) throw new AppError('SERVICE_NOT_CONFIGURED', { details: { dependency: 'database' } });
    return database.db;
  }

  async function capabilityEnabled(kind: string) {
    const mapping: Record<string, 'limitOrders' | 'sniper' | 'copyTrading'> = {
      limit_order: 'limitOrders', sniper: 'sniper', copy_trading: 'copyTrading',
    };
    const capability = mapping[kind];
    if (!capability) return false;
    const readiness = await health.tradingReadiness();
    const state = capabilityState(capability, env, { ready: readiness.ready });
    return state.enabled;
  }

  app.get('/v1/automation', async (request) => {
    const user = requireUser(request);
    const db = requireDb();
    const rows = await db.select().from(automationConfigs)
      .where(eq(automationConfigs.userId, user.userId))
      .orderBy(desc(automationConfigs.createdAt)).limit(100);
    return {
      cluster: 'mainnet-beta',
      configurations: rows.map(row => ({
        id: row.id,
        kind: row.kind,
        name: row.name,
        status: row.status,
        paused: row.emergencyDisabledAt !== null,
        createdAt: row.createdAt.toISOString(),
      })),
      executor: { available: false, note: 'No automation executor is implemented. Configurations cannot place orders.' },
    };
  });

  app.post('/v1/automation', async (request) => {
    const user = requireUser(request);
    const db = requireDb();
    const body = automationBody.parse(request.body ?? {});
    // Config validation for mint addresses is strict because a typo would point
    // an eventually-activated strategy at the wrong asset.
    for (const [key, value] of Object.entries(body.config)) {
      if (typeof value === 'string' && /mint/i.test(key)) {
        try { address(value); } catch { throw new AppError('TOKEN_MINT_INVALID', { details: { field: key } }); }
      }
    }
    const rows = await db.insert(automationConfigs).values({
      userId: user.userId, kind: body.kind, name: body.name, status: 'draft', config: body.config,
    }).returning({ id: automationConfigs.id, status: automationConfigs.status });
    const row = rows[0];
    if (!row) throw new AppError('INTERNAL_ERROR');
    await audit.record({ actor: { type: 'user', id: user.userId }, action: 'automation.create', target: row.id, outcome: 'success', metadata: { kind: body.kind } });
    return {
      id: row.id,
      status: row.status,
      cluster: 'mainnet-beta',
      note: 'Saved as a draft. It cannot execute: automated trading is not implemented and its release gates are closed.',
    };
  });

  app.post<{ Params: { id: string } }>('/v1/automation/:id/activate', async (request) => {
    const user = requireUser(request);
    const db = requireDb();
    const rows = await db.select().from(automationConfigs)
      .where(and(eq(automationConfigs.id, request.params.id), eq(automationConfigs.userId, user.userId))).limit(1);
    const row = rows[0];
    if (!row) throw new AppError('INTENT_NOT_FOUND');
    if (!(await capabilityEnabled(row.kind))) {
      throw new AppError('AUTOMATION_DISABLED', { details: { capability: row.kind, reason: 'release_gates_closed' } });
    }
    throw new AppError('AUTOMATION_DISABLED', { details: { reason: 'executor_not_implemented' } });
  });

  app.post<{ Params: { id: string } }>('/v1/automation/:id/emergency-disable', async (request) => {
    const user = requireUser(request);
    const db = requireDb();
    const rows = await db.update(automationConfigs).set({ emergencyDisabledAt: new Date(), status: 'paused', updatedAt: new Date() })
      .where(and(eq(automationConfigs.id, request.params.id), eq(automationConfigs.userId, user.userId)))
      .returning({ id: automationConfigs.id });
    if (!rows[0]) throw new AppError('INTENT_NOT_FOUND');
    await db.insert(automationEvents).values({ configId: rows[0].id, type: 'emergency_disabled', detail: { by: 'user' } }).catch(() => {});
    await audit.record({ actor: { type: 'user', id: user.userId }, action: 'automation.emergency_disable', target: rows[0].id, outcome: 'success' });
    return { id: rows[0].id, status: 'paused', note: 'Emergency stop recorded. No execution was running, and none can start while gates are closed.' };
  });

  app.delete<{ Params: { id: string } }>('/v1/automation/:id', async (request) => {
    const user = requireUser(request);
    const db = requireDb();
    const rows = await db.update(automationConfigs).set({ status: 'cancelled', updatedAt: new Date() })
      .where(and(eq(automationConfigs.id, request.params.id), eq(automationConfigs.userId, user.userId)))
      .returning({ id: automationConfigs.id });
    if (!rows[0]) throw new AppError('INTENT_NOT_FOUND');
    return { id: rows[0].id, status: 'cancelled' };
  });

  // Limit orders have their own surface so the schema is exercised honestly:
  // rows can be recorded, listed and cancelled, but nothing executes them.
  app.get('/v1/limit-orders', async (request) => {
    const user = requireUser(request);
    const db = requireDb();
    const rows = await db.select().from(limitOrders).where(eq(limitOrders.userId, user.userId))
      .orderBy(desc(limitOrders.createdAt)).limit(100);
    return {
      cluster: 'mainnet-beta',
      orders: rows.map(row => ({
        id: row.id, inputMint: row.inputMint, outputMint: row.outputMint, amountIn: row.amountIn,
        limitPrice: row.limitPrice, status: row.status, expiresAt: row.expiresAt?.toISOString() ?? null,
        createdAt: row.createdAt.toISOString(),
      })),
      execution: { available: false, note: 'The order engine and executor are not implemented; orders cannot fill.' },
    };
  });

  app.post('/v1/limit-orders', async (request) => {
    const user = requireUser(request);
    const db = requireDb();
    const body = z.object({
      inputMint: z.string().min(32).max(44),
      outputMint: z.string().min(32).max(44),
      amountIn: z.string().regex(/^\d+$/),
      limitPrice: z.string().regex(/^\d+(\.\d+)?$/),
      expiresAt: z.string().datetime().optional(),
    }).parse(request.body ?? {});
    for (const mint of [body.inputMint, body.outputMint]) {
      try { address(mint); } catch { throw new AppError('TOKEN_MINT_INVALID'); }
    }
    if (!(await capabilityEnabled('limit_order'))) {
      throw new AppError('AUTOMATION_DISABLED', { details: { capability: 'limitOrders', reason: 'release_gates_closed' } });
    }
    const rows = await db.insert(limitOrders).values({
      userId: user.userId, walletAddress: user.wallet, inputMint: body.inputMint, outputMint: body.outputMint,
      amountIn: body.amountIn, limitPrice: body.limitPrice, status: 'draft',
      expiresAt: body.expiresAt ? new Date(body.expiresAt) : null,
    }).returning({ id: limitOrders.id });
    return { id: rows[0]?.id, status: 'draft' };
  });

  app.get('/v1/notifications', async (request) => {
    const user = requireUser(request);
    const db = requireDb();
    const rows = await db.select().from(notifications).where(eq(notifications.userId, user.userId))
      .orderBy(desc(notifications.createdAt)).limit(50);
    return {
      cluster: 'mainnet-beta',
      notifications: rows.map(row => ({
        id: row.id, kind: row.kind, title: row.title, body: row.body,
        read: row.readAt !== null, createdAt: row.createdAt.toISOString(),
      })),
    };
  });
}
