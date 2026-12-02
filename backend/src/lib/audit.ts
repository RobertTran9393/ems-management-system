import { Request } from 'express';
import { prisma } from './prisma';

export async function recordAuditLog(params: {
  req?: Request;
  userId?: string | null;
  action: string;
  entity: string;
  entityId: string;
  oldData?: any;
  newData?: any;
}) {
  try {
    const ip =
      (params.req?.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() ||
      params.req?.socket?.remoteAddress ||
      null;

    await prisma.auditLog.create({
      data: {
        userId: params.userId ?? params.req?.user?.userId ?? null,
        action: params.action,
        entity: params.entity,
        entityId: params.entityId,
        oldData: params.oldData ?? undefined,
        newData: params.newData ?? undefined,
        ipAddress: ip,
      },
    });
  } catch (err) {
    console.error('[AuditLog] Failed to record audit log:', err);
  }
}
