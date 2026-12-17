import { BadRequestException, NotFoundException } from "@nestjs/common"
import type { PrismaService } from "../../prisma/prisma.service"

/**
 * Phase 0 of docs/record-and-seal-design.md.
 *
 * There is exactly one freeze write path. Freeze means "left the school for this
 * academic year", so the truth is stored on the per-year StudentEnrollment row.
 * Student.isFrozen stays for backward compatibility (check-in / portal) but is
 * no longer the record source.
 */
export interface FreezeStudentInput {
  studentId: number
  isFrozen: boolean
  leftAt?: string
  leftReason?: string
  leftNote?: string
  actorEmail?: string | null
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/

function isValidDateOnly(value: string): boolean {
  if (!DATE_ONLY.test(value)) return false
  const parsed = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}

export async function setStudentFrozen(prisma: PrismaService, input: FreezeStudentInput) {
  const student = await prisma.student.findUnique({
    where: { id: input.studentId },
    select: {
      id: true,
      deletedAt: true,
      isFrozen: true,
      academicYearId: true,
      campusId: true,
      levelId: true,
      majorId: true,
      className: true,
    },
  })
  if (!student || student.deletedAt) {
    throw new NotFoundException("Student not found.")
  }

  const enrollment = student.academicYearId
    ? await prisma.studentEnrollment.findUnique({
        where: {
          studentId_academicYearId: {
            studentId: student.id,
            academicYearId: student.academicYearId,
          },
        },
        select: {
          id: true,
          status: true,
          academicYear: {
            select: { label: true, isClosed: true, startDate: true, endDate: true },
          },
        },
      })
    : null

  const year =
    enrollment?.academicYear ??
    (student.academicYearId
      ? await prisma.academicYear.findUnique({
          where: { id: student.academicYearId },
          select: { label: true, isClosed: true, startDate: true, endDate: true },
        })
      : null)

  if (year?.isClosed) {
    throw new BadRequestException(
      `Academic year is closed (read-only). Reopen the year as SUPER_ADMIN to make changes. (${year.label})`,
    )
  }

  let leftAt: string | null = null
  let leftReason: string | null = null
  let leftNote: string | null = null

  if (input.isFrozen) {
    const rawDate = (input.leftAt || "").trim()
    const rawReason = (input.leftReason || "").trim()
    if (!isValidDateOnly(rawDate)) {
      throw new BadRequestException("leftAt must be a real date in YYYY-MM-DD format.")
    }
    if (year) {
      if (rawDate < year.startDate || rawDate > year.endDate) {
        throw new BadRequestException(
          `leftAt must fall inside the academic year (${year.startDate} to ${year.endDate}).`,
        )
      }
    }
    if (!rawReason) {
      throw new BadRequestException("leftReason is required when freezing a student.")
    }
    leftAt = rawDate
    leftReason = rawReason.slice(0, 500)
    leftNote = (input.leftNote || "").trim().slice(0, 500) || null
  }

  return prisma.$transaction(async (tx) => {
    const updated = await tx.student.update({
      where: { id: student.id },
      data: {
        isFrozen: input.isFrozen,
        accountStatus: input.isFrozen ? "FROZEN" : "ACTIVE",
      },
    })

    if (enrollment) {
      await tx.studentEnrollment.update({
        where: { id: enrollment.id },
        data: input.isFrozen
          ? {
              status: "FROZEN",
              leftAt,
              leftReason,
              leftRecordedBy: input.actorEmail || null,
              leftNote,
              leftDateEstimated: false,
            }
          : {
              status: "ACTIVE",
              leftAt: null,
              leftReason: null,
              leftRecordedBy: null,
              leftNote: null,
              leftDateEstimated: false,
            },
      })
    } else if (input.isFrozen && student.academicYearId) {
      // A frozen student must still have a record for that year.
      await tx.studentEnrollment.create({
        data: {
          studentId: student.id,
          academicYearId: student.academicYearId,
          campusId: student.campusId,
          levelId: student.levelId,
          majorId: student.majorId,
          className: student.className,
          status: "FROZEN",
          leftAt,
          leftReason,
          leftRecordedBy: input.actorEmail || null,
          leftNote,
          leftDateEstimated: false,
        },
      })
    }

    return updated
  })
}
