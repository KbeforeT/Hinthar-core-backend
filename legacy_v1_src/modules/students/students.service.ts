import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common"
import crypto from "crypto"
import QRCode from "qrcode"
import { AuditService } from "../../audit/audit.service"
import type { RequestScope } from "../../common/guards/scope.guard"
import { setStudentFrozen } from "../../common/utils/student-freeze.util"
import { setStudentInactive } from "../../common/utils/student-inactive.util"
import { PrismaService } from "../../prisma/prisma.service"
import { StudentsRepository } from "./students.repository"
import {
  BulkImportStudentsDto,
  CreateStudentDto,
  FreezeStudentDto,
  InactiveStudentDto,
} from "./dto/students.dto"

@Injectable()
export class StudentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repo: StudentsRepository,
    private readonly auditService?: AuditService,
  ) {}

  private async generateQrData(token: string): Promise<string> {
    return QRCode.toDataURL(token, {
      width: 320,
      margin: 2,
      color: { dark: "#09090b", light: "#ffffff" },
    })
  }

  async findAll(scope?: RequestScope, includeFrozen = true) {
    const students = await this.repo.findAllScoped(scope, includeFrozen)
    return { students }
  }

  async create(dto: CreateStudentDto, scope?: RequestScope) {
    const uniqueCode = dto.uniqueCode.trim().toUpperCase()
    const name = dto.name.trim()
    const className = dto.className?.trim() || null
    const phone = dto.phone?.trim() || null

    const existing = await this.prisma.student.findUnique({ where: { uniqueCode } })
    if (existing) {
      throw new ConflictException(`Student code ${uniqueCode} already exists.`)
    }

    const checkInToken = `tok_${uniqueCode.toLowerCase()}_${crypto.randomBytes(16).toString("hex")}`
    const qrCodeData = await this.generateQrData(checkInToken)
    const campusId = await this.repo.resolveDefaultCampusId(scope)

    const student = await this.prisma.student.create({
      data: {
        uniqueCode,
        name,
        className,
        phone,
        campusId,
        checkInToken,
        qrCodeData,
      },
    })

    return { student }
  }

  async bulkImport(dto: BulkImportStudentsDto, scope?: RequestScope) {
    if (!dto.students || dto.students.length === 0) {
      throw new BadRequestException("No valid student rows provided.")
    }

    const campusId = await this.repo.resolveDefaultCampusId(scope)
    let imported = 0
    for (const row of dto.students) {
      if (!row.uniqueCode || !row.name) continue
      const uniqueCode = row.uniqueCode.trim().toUpperCase()
      const token =
        row.checkInToken?.trim() ||
        `tok_${uniqueCode.toLowerCase()}_${crypto.randomBytes(16).toString("hex")}`
      const qrCodeData = await this.generateQrData(token)

      await this.prisma.student.upsert({
        where: { uniqueCode },
        update: {
          name: row.name.trim(),
          className: row.className?.trim() || null,
          phone: row.phone?.trim() || null,
          checkInToken: token,
          qrCodeData,
          deletedAt: null,
        },
        create: {
          uniqueCode,
          name: row.name.trim(),
          className: row.className?.trim() || null,
          phone: row.phone?.trim() || null,
          campusId,
          checkInToken: token,
          qrCodeData,
        },
      })
      imported++
    }

    return { imported }
  }

  async rotateToken(id: number) {
    const existing = await this.prisma.student.findUnique({ where: { id } })
    if (!existing) {
      throw new NotFoundException("Student not found.")
    }

    const checkInToken = `tok_${existing.uniqueCode.toLowerCase()}_${crypto.randomBytes(16).toString("hex")}`
    const qrCodeData = await this.generateQrData(checkInToken)

    const student = await this.prisma.student.update({
      where: { id },
      data: {
        checkInToken,
        qrCodeData,
        isTokenActive: true,
      },
    })

    return { student }
  }

  async setFrozen(id: number, dto: FreezeStudentDto, actorEmail?: string) {
    const student = await setStudentFrozen(this.prisma, {
      studentId: id,
      isFrozen: dto.isFrozen,
      leftAt: dto.leftAt,
      leftReason: dto.leftReason,
      leftNote: dto.leftNote,
      actorEmail,
    })

    return { student }
  }

  async setInactive(
    id: number,
    dto: InactiveStudentDto,
    actor?: {
      actorId?: number | null
      actorEmail?: string | null
      actorRole?: string | null
      campusId?: string | null
      ip?: string | null
    },
  ) {
    const student = await setStudentInactive(
      this.prisma,
      {
        studentId: id,
        isInactive: dto.isInactive,
        date: dto.date,
        reason: dto.reason,
        actorId: actor?.actorId ?? null,
        actorEmail: actor?.actorEmail ?? null,
        actorRole: actor?.actorRole ?? null,
        campusId: actor?.campusId ?? null,
        ip: actor?.ip ?? null,
      },
      this.auditService ?? null,
    )

    return { student }
  }
}
