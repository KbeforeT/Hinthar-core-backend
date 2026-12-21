import { Injectable } from "@nestjs/common"
import { PrismaService } from "../prisma/prisma.service"

export interface RecordAuditInput {
  actorId?: number | null
  actorEmail?: string | null
  actorRole?: string | null
  campusId?: string | null
  method: string
  path: string
  entity: string
  entityId?: string | null
  action: string
  payloadJson?: string | null
  ip?: string | null
}

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async record(input: RecordAuditInput) {
    try {
      await this.prisma.auditLog.create({
        data: {
          actorId: input.actorId ?? null,
          actorEmail: input.actorEmail ?? null,
          actorRole: input.actorRole ?? null,
          campusId: input.campusId ?? null,
          method: input.method,
          path: input.path,
          entity: input.entity,
          entityId: input.entityId ?? null,
          action: input.action,
          payloadJson: input.payloadJson ?? null,
          ip: input.ip ?? null,
        },
      })
    } catch {
      // Never fail a user request if audit logging hits a transient error
    }
  }

  async findRecent(query: { entity?: string; limit?: number }) {
    const take = Math.min(200, Math.max(1, Number(query.limit || 50)))
    return this.prisma.auditLog.findMany({
      where: query.entity ? { entity: query.entity } : undefined,
      orderBy: { createdAt: "desc" },
      take,
    })
  }
}
