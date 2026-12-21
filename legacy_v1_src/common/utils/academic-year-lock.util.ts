import { BadRequestException } from "@nestjs/common"
import type { PrismaService } from "../../prisma/prisma.service"

const CLOSED_MESSAGE =
  "Academic year is closed and permanently read-only."

export async function assertAcademicYearOpen(
  prisma: PrismaService,
  academicYearId?: string | null,
): Promise<void> {
  if (!academicYearId) return
  const year = await prisma.academicYear.findUnique({
    where: { id: academicYearId },
    select: { id: true, label: true, isClosed: true },
  })
  if (year?.isClosed) {
    throw new BadRequestException(`${CLOSED_MESSAGE} (${year.label})`)
  }
}

export async function assertClassAcademicYearOpen(
  prisma: PrismaService,
  classId?: string | null,
): Promise<void> {
  if (!classId) return
  const cls = await prisma.classGroup.findUnique({
    where: { id: classId },
    select: { academicYear: { select: { label: true, isClosed: true } } },
  })
  if (cls?.academicYear?.isClosed) {
    throw new BadRequestException(`${CLOSED_MESSAGE} (${cls.academicYear.label})`)
  }
}

export async function assertSessionAcademicYearOpen(
  prisma: PrismaService,
  sessionId?: string | null,
): Promise<void> {
  if (!sessionId) return
  const session = await prisma.scheduleSession.findUnique({
    where: { id: sessionId },
    select: {
      schedule: {
        select: {
          classGroup: {
            select: { academicYear: { select: { label: true, isClosed: true } } },
          },
        },
      },
    },
  })
  const year = session?.schedule?.classGroup?.academicYear
  if (year?.isClosed) {
    throw new BadRequestException(`${CLOSED_MESSAGE} (${year.label})`)
  }
}
