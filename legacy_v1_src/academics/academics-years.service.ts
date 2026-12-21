import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common"
import { PrismaService } from "../prisma/prisma.service"
import { inspectAcademicYearDateWarnings } from "./academics-sheets.service"
import { CreateAcademicYearDto, CreateTermDto } from "./dto/academics.dto"

@Injectable()
export class AcademicsYearsService {
  constructor(private readonly prisma: PrismaService) {}

  // ---- Academic years & terms ----
  async listYears() {
    const years = await this.prisma.academicYear.findMany({
      include: {
        terms: { where: { deletedAt: null }, orderBy: { startDate: "asc" } },
        classes: {
          where: { deletedAt: null },
          include: {
            level: true,
            _count: { select: { enrollments: true, studentEnrollments: true, schedules: true } },
          },
          orderBy: [{ sortOrder: "asc" }, { title: "asc" }],
        },
        _count: {
          select: {
            studentEnrollments: true,
            enrollmentSnapshots: true,
          },
        },
      },
      orderBy: { startDate: "desc" },
    })

    return years.map((y) => ({
      ...y,
      dateWarnings: inspectAcademicYearDateWarnings(y.label, y.startDate, y.endDate),
    }))
  }

  async createYear(dto: CreateAcademicYearDto) {
    if (dto.startDate >= dto.endDate) throw new BadRequestException("End date must be after start date.")
    return this.prisma.$transaction(async (tx) => {
      if (dto.isCurrent) {
        await tx.academicYear.updateMany({
          where: { isCurrent: true },
          data: { isCurrent: false },
        })
      }
      return tx.academicYear.create({
        data: {
          label: dto.label.trim(),
          batchSeries: dto.batchSeries?.trim() || null,
          startDate: dto.startDate,
          endDate: dto.endDate,
          isCurrent: dto.isCurrent ?? false,
        },
      })
    })
  }

  async setCurrentYear(id: string) {
    const year = await this.prisma.academicYear.findUnique({ where: { id } })
    if (!year) throw new NotFoundException("Academic year not found")
    if (year.isClosed) {
      throw new BadRequestException("Cannot set a closed academic year as the current active year.")
    }
    await this.prisma.$transaction([
      this.prisma.academicYear.updateMany({
        where: { isCurrent: true },
        data: { isCurrent: false },
      }),
      this.prisma.academicYear.update({ where: { id }, data: { isCurrent: true } }),
    ])
    return { id, isCurrent: true }
  }

  async updateYear(id: string, body: { label?: string; batchSeries?: string | null; startDate?: string; endDate?: string }) {
    const year = await this.prisma.academicYear.findUnique({ where: { id } })
    if (!year) throw new NotFoundException("Academic year not found")
    if (year.isClosed) {
      throw new BadRequestException(`Academic year "${year.label}" is closed and permanently read-only.`)
    }
    const startDate = body.startDate ?? year.startDate
    const endDate = body.endDate ?? year.endDate
    if (startDate >= endDate) throw new BadRequestException("End date must be after start date.")
    const updated = await this.prisma.academicYear.update({
      where: { id },
      data: {
        ...(body.label !== undefined ? { label: body.label.trim() } : {}),
        ...(body.batchSeries !== undefined ? { batchSeries: body.batchSeries?.trim() || null } : {}),
        startDate,
        endDate,
      },
      include: {
        terms: { where: { deletedAt: null }, orderBy: { startDate: "asc" } },
        classes: { where: { deletedAt: null }, include: { level: true }, orderBy: [{ sortOrder: "asc" }, { title: "asc" }] },
      },
    })
    if (body.label !== undefined && updated.label !== year.label) {
      await this.prisma.student.updateMany({
        where: { academicYearId: id },
        data: { academicYear: updated.label },
      })
    }
    return {
      ...updated,
      dateWarnings: inspectAcademicYearDateWarnings(updated.label, updated.startDate, updated.endDate),
    }
  }

  async setYearClosed(_id: string, isClosed: boolean) {
    if (!isClosed) {
      throw new ForbiddenException(
        "Closed academic years are permanently read-only and cannot be reopened.",
      )
    }
    throw new BadRequestException(
      "Use AcademicsSheetsService.closeAcademicYear to snapshot and close an academic year.",
    )
  }

  async createTerm(yearId: string, dto: CreateTermDto) {
    const year = await this.prisma.academicYear.findUnique({ where: { id: yearId } })
    if (!year) throw new NotFoundException("Academic year not found")
    if (year.isClosed) throw new BadRequestException("Academic year is closed (read-only).")
    if (dto.startDate >= dto.endDate) throw new BadRequestException("End date must be after start date.")
    return this.prisma.term.create({ data: { ...dto, academicYearId: yearId } })
  }

  async updateTerm(termId: string, body: { name?: string; startDate?: string; endDate?: string }) {
    const term = await this.prisma.term.findUnique({
      where: { id: termId },
      include: { academicYear: true },
    })
    if (!term) throw new NotFoundException("Term not found")
    if (term.academicYear?.isClosed) throw new BadRequestException("Academic year is closed (read-only).")
    const startDate = body.startDate ?? term.startDate
    const endDate = body.endDate ?? term.endDate
    if (startDate >= endDate) throw new BadRequestException("End date must be after start date.")
    return this.prisma.term.update({
      where: { id: termId },
      data: {
        ...(body.name !== undefined ? { name: body.name.trim() } : {}),
        startDate,
        endDate,
      },
    })
  }

  async deleteTerm(termId: string) {
    const term = await this.prisma.term.findUnique({
      where: { id: termId },
      include: { academicYear: true },
    })
    if (!term || term.deletedAt) throw new NotFoundException("Term not found")
    if (term.academicYear?.isClosed) throw new BadRequestException("Academic year is closed (read-only).")
    return this.prisma.term.update({
      where: { id: termId },
      data: { deletedAt: new Date() },
    })
  }

  async assignClassAcademicYear(classId: string, academicYearId: string | null) {
    const cls = await this.prisma.classGroup.findUnique({
      where: { id: classId },
      include: { academicYear: true },
    })
    if (!cls) throw new NotFoundException("Cohort not found")
    if (cls.academicYear?.isClosed) {
      throw new BadRequestException(`Academic year "${cls.academicYear.label}" is closed (read-only).`)
    }
    if (academicYearId) {
      const year = await this.prisma.academicYear.findUnique({ where: { id: academicYearId } })
      if (!year) throw new NotFoundException("Academic year not found")
      if (year.isClosed) {
        throw new BadRequestException(`Academic year "${year.label}" is closed (read-only).`)
      }
    }
    return this.prisma.classGroup.update({
      where: { id: classId },
      data: { academicYearId: academicYearId || null },
      include: { level: true, academicYear: true },
    })
  }

}
