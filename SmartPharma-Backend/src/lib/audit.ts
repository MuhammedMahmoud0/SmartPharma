import type { Request } from "express";
import { db } from "../db";
import { auditLogs } from "../db/schema";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export interface AuditEvent {
    action: string;
    actorUserId?: string | null;
    pharmacyId?: string | null;
    entityType?: string | null;
    entityId?: string | null;
    metadata?: Record<string, unknown> | null;
}

export interface AuditContext {
    req?: Request;
    tx?: Transaction;
    ipAddress?: string | null;
    userAgent?: string | null;
}

/**
 * Records a security-relevant event. Never pass tokens, OTP codes,
 * passwords or raw request bodies in `metadata`.
 */
export async function writeAuditLog(
    event: AuditEvent,
    context: AuditContext = {}
): Promise<void> {
    const values = {
        action: event.action,
        actorUserId: event.actorUserId ?? null,
        pharmacyId: event.pharmacyId ?? null,
        entityType: event.entityType ?? null,
        entityId: event.entityId ?? null,
        metadata: event.metadata ?? null,
        ipAddress: context.req?.ip ?? context.ipAddress ?? null,
        userAgent: context.req?.get("user-agent") ?? context.userAgent ?? null,
    };

    if (context.tx) {
        await context.tx.insert(auditLogs).values(values);
        return;
    }

    await db.insert(auditLogs).values(values);
}
