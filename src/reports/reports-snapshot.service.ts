import { createHash } from "node:crypto"
import { Injectable } from "@nestjs/common"
import type { Prisma } from "@prisma/client"
import { PrismaService } from "../prisma/prisma.service"

function sortKeysDeep(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeysDeep)
  if (value && typeof value === "object" && !(value instanceof Date)) {
    const out: Record<string, unknown> = {}
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      out[key] = sortKeysDeep((value as Record<string, unknown>)[key])
    }
    return out
  }
  return value
}

export function computeSnapshotHash(payload: unknown): string {
  const canonical = JSON.stringify(sortKeysDeep(payload ?? {}))
  return createHash("sha256").update(canonical, "utf8").digest("hex")
}

@Injectable()
export class ReportsSnapshotService {
  constructor(private readonly prisma: PrismaService) {}

  async createSnapshot(input: {
    type: string
    academicYearId?: string | null
    entityId: string
    title: string
    payload: unknown
    issuedBy: string
  }) {
    const sha256Hash = computeSnapshotHash(input.payload)
    return this.prisma.reportSnapshot.create({
      data: {
        type: input.type,
        academicYearId: input.academicYearId ?? null,
        entityId: input.entityId,
        title: input.title,
        payloadJson: input.payload as Prisma.InputJsonValue,
        sha256Hash,
        issuedBy: input.issuedBy,
      },
      select: {
        id: true,
        type: true,
        academicYearId: true,
        entityId: true,
        title: true,
        sha256Hash: true,
        issuedBy: true,
        issuedAt: true,
      },
    })
  }

  async listSnapshots(params: { academicYearId?: string; type?: string }) {
    return this.prisma.reportSnapshot.findMany({
      where: {
        ...(params.academicYearId ? { academicYearId: params.academicYearId } : {}),
        ...(params.type ? { type: params.type } : {}),
      },
      orderBy: { issuedAt: "desc" },
      take: 100,
      select: {
        id: true,
        type: true,
        academicYearId: true,
        entityId: true,
        title: true,
        sha256Hash: true,
        issuedBy: true,
        issuedAt: true,
      },
    })
  }
}
