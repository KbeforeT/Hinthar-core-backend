import { Injectable } from "@nestjs/common"
import { BaseScopedRepository } from "../../common/repositories/base-scoped.repository"
import type { RequestScope } from "../../common/guards/scope.guard"
import { PrismaService } from "../../prisma/prisma.service"

@Injectable()
export class StudentsRepository extends BaseScopedRepository {
  constructor(private readonly prisma: PrismaService) {
    super()
  }

  findAllScoped(scope?: RequestScope, includeFrozen = true) {
    return this.prisma.student.findMany({
      where: this.activeStudentWhere(scope, { includeFrozen }),
      omit: { qrCodeData: true },
      orderBy: { uniqueCode: "asc" },
    })
  }

  async resolveDefaultCampusId(scope?: RequestScope): Promise<string | null> {
    const fromScope = this.stampCreateCampus(scope)
    if (fromScope) return fromScope
    const sp = await this.prisma.campus.findFirst({
      where: { deletedAt: null, OR: [{ campusCode: "CMP-SP" }, { name: "Shwe Padauk" }] },
      select: { id: true },
    })
    return sp?.id ?? null
  }
}
