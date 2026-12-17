import { BadRequestException, NotFoundException } from "@nestjs/common"
import type { AuditService } from "../../audit/audit.service"
import type { PrismaService } from "../../prisma/prisma.service"
import { schoolDate } from "./date.util"

/**
 * Separate write path for INACTIVE ("left school") status.
 * Strictly separate from Frozen Students (student-freeze.util.ts is NOT changed).
 */
export interface SetStudentInactiveInput {
  studentId: number
  isInactive: boolean
  date?: string
  reason?: string
  actorId?: number | null
  actorEmail?: string | null
  actorRole?: string | null
  campusId?: string | null
  ip?: string | null
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/

function isValidDateOnly(value: string): boolean {
  if (!DATE_ONLY.test(value)) return false
  const parsed = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}

export async function setStudentInactive(
  prisma: PrismaService,
  input: SetStudentInactiveInput,
  auditService?: Pick<AuditService, "record"> | null,
) {
  const student = await prisma.student.findUnique({
    where: { id: input.studentId },
    select: {
      id: true,
      uniqueCode: true,
      name: true,
      deletedAt: true,
      isFrozen: true,
      accountStatus: true,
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

  if (student.isFrozen) {
    throw new BadRequestException(
      "Student is currently Frozen. Keep Frozen Students separate — unfreeze first if you intend to mark them as Inactive (left school).",
    )
  }

  const rawReason = (input.reason || "").trim()
  if (!rawReason) {
    throw new BadRequestException(
      input.isInactive
        ? "A reason is required when marking a student as Inactive."
        : "A reason is required when reactivating an Inactive student.",
    )
  }
  const cleanReason = rawReason.slice(0, 500)

  const rawDate = (input.date || (input.isInactive ? "" : schoolDate())).trim()
  if (!isValidDateOnly(rawDate)) {
    throw new BadRequestException("date must be a valid date in YYYY-MM-DD format.")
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
          classId: true,
          campusId: true,
          academicYearId: true,
          academicYear: {
            select: { id: true, label: true, isClosed: true, startDate: true, endDate: true },
          },
        },
      })
    : null

  const year =
    enrollment?.academicYear ??
    (student.academicYearId
      ? await prisma.academicYear.findUnique({
          where: { id: student.academicYearId },
          select: { id: true, label: true, isClosed: true, startDate: true, endDate: true },
        })
      : null)

  if (year?.isClosed) {
    throw new BadRequestException(
      `Academic year "${year.label}" is closed and strictly read-only.`,
    )
  }

  if (!input.isInactive && student.accountStatus !== "INACTIVE") {
    throw new BadRequestException("Student is not currently marked as Inactive.")
  }

  const now = new Date()
  const actorEmail = input.actorEmail || "admin"
  const effectiveDateObj = new Date(`${rawDate}T00:00:00Z`)

  const updated = await prisma.$transaction(async (tx) => {
    const updatedStudent = await tx.student.update({
      where: { id: student.id },
      data: input.isInactive
        ? {
            accountStatus: "INACTIVE",
            isTokenActive: false,
            statusChangedAt: now,
            statusReason: cleanReason,
            statusChangedBy: actorEmail,
          }
        : {
            accountStatus: "ACTIVE",
            isTokenActive: true,
            statusChangedAt: now,
            statusReason: cleanReason,
            statusChangedBy: actorEmail,
          },
    })

    let targetEnrollmentId = enrollment?.id ?? null

    if (enrollment) {
      await tx.studentEnrollment.update({
        where: { id: enrollment.id },
        data: input.isInactive
          ? {
              status: "INACTIVE",
              inactiveAt: rawDate,
              inactiveReason: cleanReason,
              statusChangedAt: now,
              statusChangedBy: actorEmail,
            }
          : {
              status: "ACTIVE",
              inactiveAt: null,
              inactiveReason: null,
              statusChangedAt: now,
              statusChangedBy: actorEmail,
            },
      })
    } else if (student.academicYearId && year && !year.isClosed) {
      const createdEnrollment = await tx.studentEnrollment.create({
        data: {
          studentId: student.id,
          academicYearId: student.academicYearId,
          campusId: student.campusId,
          levelId: student.levelId,
          majorId: student.majorId,
          className: student.className,
          status: input.isInactive ? "INACTIVE" : "ACTIVE",
          inactiveAt: input.isInactive ? rawDate : null,
          inactiveReason: input.isInactive ? cleanReason : null,
          statusChangedAt: now,
          statusChangedBy: actorEmail,
        },
      })
      targetEnrollmentId = createdEnrollment.id
    }

    if (targetEnrollmentId && student.academicYearId) {
      if (input.isInactive) {
        // Close currently active subject rows while keeping history intact
        await tx.studentSubjectEnrollment.updateMany({
          where: {
            enrollmentId: targetEnrollmentId,
            effectiveTo: null,
            deletedAt: null,
          },
          data: {
            effectiveTo: effectiveDateObj,
            status: "ENDED_INACTIVE",
            changedBy: actorEmail,
            reason: `Marked Inactive: ${cleanReason}`,
          },
        })
      } else {
        // Reactivate: restore the subjects that were active when marked inactive as new open history rows
        const endedOnInactive = await tx.studentSubjectEnrollment.findMany({
          where: {
            enrollmentId: targetEnrollmentId,
            status: "ENDED_INACTIVE",
            deletedAt: null,
          },
          orderBy: { effectiveTo: "desc" },
        })
        const latestEnd = endedOnInactive[0]?.effectiveTo?.getTime() ?? null
        const toRestore =
          latestEnd !== null
            ? endedOnInactive.filter((r) => r.effectiveTo?.getTime() === latestEnd)
            : []

        const seenCourses = new Set<string>()
        for (const row of toRestore) {
          if (seenCourses.has(row.courseId)) continue
          seenCourses.add(row.courseId)
          const alreadyOpen = await tx.studentSubjectEnrollment.findFirst({
            where: {
              enrollmentId: targetEnrollmentId,
              courseId: row.courseId,
              effectiveTo: null,
              deletedAt: null,
            },
          })
          if (!alreadyOpen) {
            await tx.studentSubjectEnrollment.create({
              data: {
                enrollmentId: targetEnrollmentId,
                studentId: student.id,
                courseId: row.courseId,
                classId: enrollment?.classId ?? row.classId ?? null,
                academicYearId: student.academicYearId,
                campusId: enrollment?.campusId ?? student.campusId ?? null,
                effectiveFrom: effectiveDateObj,
                effectiveTo: null,
                status: "ACTIVE",
                changedBy: actorEmail,
                reason: `Reactivated: ${cleanReason}`,
              },
            })
          }
        }
      }
    }

    return updatedStudent
  })

  if (auditService) {
    await auditService.record({
      actorId: input.actorId ?? null,
      actorEmail,
      actorRole: input.actorRole ?? null,
      campusId: input.campusId ?? student.campusId ?? null,
      method: "PATCH",
      path: `/api/v1/student-management/${student.id}/${input.isInactive ? "inactive" : "reactivate"}`,
      entity: "students",
      entityId: String(student.id),
      action: input.isInactive ? "MARK_INACTIVE" : "REACTIVATE_STUDENT",
      payloadJson: JSON.stringify({
        studentCode: student.uniqueCode,
        studentName: student.name,
        previousStatus: student.accountStatus,
        newStatus: input.isInactive ? "INACTIVE" : "ACTIVE",
        date: rawDate,
        reason: cleanReason,
      }),
      ip: input.ip ?? null,
    })
  }

  return updated
}
