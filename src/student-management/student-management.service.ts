import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common"
import { randomUUID } from "crypto"
import * as QRCode from "qrcode"
import { AuditService } from "../audit/audit.service"
import { PrismaService } from "../prisma/prisma.service"
import { setStudentFrozen } from "../common/utils/student-freeze.util"
import { setStudentInactive } from "../common/utils/student-inactive.util"
import { schoolDate } from "../common/utils/date.util"
import {
  buildPaginatedResponse,
  parseOptionalPagination,
  type PaginationQuery,
} from "../common/pagination"
import { CreateStudentDto } from "./dto/create-student.dto"

const STUDENT_INCLUDE = {
  parent: true,
  level: true,
  campus: true,
  academicYearRef: true,
  major: { include: { courses: true } },
  course: true,
  courses: true,
  enrollments: {
    where: { status: "ENROLLED" },
    include: { classGroup: { include: { level: true } } },
  },
  studentEnrollments: {
    where: { deletedAt: null },
    include: {
      academicYear: true,
      campus: true,
      level: true,
      classGroup: true,
      major: true,
    },
    orderBy: { createdAt: "desc" as const },
  },
} as const

@Injectable()
export class StudentManagementService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService?: AuditService,
  ) {}

  async findAll(query: PaginationQuery = {}) {
    const q = query.q?.trim()
    const where = {
      deletedAt: null,
      ...(q
        ? {
            OR: [
              { name: { contains: q, mode: "insensitive" as const } },
              { uniqueCode: { contains: q, mode: "insensitive" as const } },
              { className: { contains: q, mode: "insensitive" as const } },
              { phone: { contains: q, mode: "insensitive" as const } },
              { email: { contains: q, mode: "insensitive" as const } },
            ],
          }
        : {}),
    }

    const pagination = parseOptionalPagination(query)
    if (!pagination) {
      return this.prisma.student.findMany({
        where,
        omit: { qrCodeData: true },
        include: STUDENT_INCLUDE,
        orderBy: { id: "desc" },
      })
    }

    const [items, total] = await Promise.all([
      this.prisma.student.findMany({
        where,
        omit: { qrCodeData: true },
        include: STUDENT_INCLUDE,
        orderBy: { id: "desc" },
        skip: pagination.skip,
        take: pagination.take,
      }),
      this.prisma.student.count({ where }),
    ])

    return buildPaginatedResponse(items, total, pagination)
  }

  async getQr(id: number) {
    const student = await this.prisma.student.findUnique({
      where: { id },
      select: {
        id: true,
        uniqueCode: true,
        name: true,
        checkInToken: true,
        qrCodeData: true,
      },
    })
    if (!student) {
      throw new NotFoundException(`Student ${id} not found.`)
    }

    let qrCodeData = student.qrCodeData
    if (!qrCodeData) {
      qrCodeData = await QRCode.toDataURL(student.checkInToken, {
        width: 320,
        margin: 2,
      })
      await this.prisma.student.update({
        where: { id },
        data: { qrCodeData },
      })
    }

    return {
      id: student.id,
      uniqueCode: student.uniqueCode,
      name: student.name,
      checkInToken: student.checkInToken,
      qrCodeData,
    }
  }

  async getMeta() {
    const [levels, courses, classes, majors, parents, campuses, guides] = await Promise.all([
      this.prisma.academicLevel.findMany({
        include: { _count: { select: { classes: true, students: true } } },
        orderBy: [{ sortOrder: "asc" }, { title: "asc" }],
      }),
      this.prisma.course.findMany({ include: { level: true }, orderBy: { title: "asc" } }),
      this.prisma.classGroup.findMany({
        include: { level: true, academicYear: true, campus: true },
        orderBy: { title: "asc" },
      }),
      this.prisma.major.findMany({
        include: { level: true, courses: { orderBy: { title: "asc" } } },
        orderBy: { title: "asc" },
      }),
      this.prisma.parent.findMany({
        include: {
          students: { select: { id: true, uniqueCode: true, name: true, className: true } },
        },
        orderBy: { parentCode: "asc" },
      }),
      this.prisma.campus.findMany({
        include: {
          _count: {
            select: { classes: true, schedules: true, students: true, checkIns: true, guides: true },
          },
        },
        orderBy: { name: "asc" },
      }),
      this.prisma.guide.findMany({
        include: { campus: true, _count: { select: { attendances: true } } },
        orderBy: { fullName: "asc" },
      }),
    ])
    return { levels, courses, classes, majors, parents, campuses, guides }
  }

  async create(dto: CreateStudentDto) {
    const uniqueCode =
      dto.uniqueCode?.trim().toUpperCase() ||
      "HTS-" + Math.random().toString(36).substring(2, 6).toUpperCase()

    const dupCode = await this.prisma.student.findUnique({ where: { uniqueCode } })
    if (dupCode) throw new ConflictException(`Student ID ${uniqueCode} already exists.`)

    const email = dto.email?.trim().toLowerCase() || null
    if (email) {
      const dupEmail = await this.prisma.student.findUnique({ where: { email } })
      if (dupEmail) throw new ConflictException(`Email ${email} is already linked to another student.`)
    }

    let parentId: string | null = dto.parentId?.trim() || null
    let syncedGuardianContact = dto.guardianContact?.trim() || null
    if (parentId) {
      const linkedParent = await this.prisma.parent.findUnique({ where: { id: parentId } })
      if (linkedParent && !syncedGuardianContact) {
        syncedGuardianContact = linkedParent.phone || linkedParent.name || null
      }
    } else if (dto.parentCode?.trim() || dto.parentName?.trim()) {
      const pCode =
        dto.parentCode?.trim().toUpperCase() ||
        "PAR-" + Math.random().toString(36).substring(2, 8).toUpperCase()

      const existingParent = await this.prisma.parent.findUnique({ where: { parentCode: pCode } })
      if (existingParent) {
        parentId = existingParent.id
      } else {
        const createdParent = await this.prisma.parent.create({
          data: {
            parentCode: pCode,
            name: dto.parentName?.trim() || `Parent (${pCode})`,
            phone: dto.parentPhone?.trim() || null,
          },
        })
        parentId = createdParent.id
      }
    }

    const majorId = dto.majorId?.trim() || null
    const allCourseIds = (await this.resolveCourseIds(majorId, dto.courseIds)) || []
    const matchedClass = await this.resolveClassGroup(dto.classId, dto.className)
    const className = dto.className?.trim() || (matchedClass ? matchedClass.title : null)
    const levelId = dto.levelId?.trim() || matchedClass?.levelId || null
    const resolvedYear = await this.resolveAcademicYear(
      dto.academicYearId,
      dto.academicYear,
      matchedClass?.academicYearId
    )

    const checkInToken = randomUUID()
    const qrCodeData = await QRCode.toDataURL(checkInToken, {
      width: 320,
      margin: 2,
    })

    const student = await this.prisma.student.create({
      data: {
        uniqueCode,
        name: dto.name.trim(),
        phone: dto.phone?.trim() || null,
        email,
        address: dto.address?.trim() || null,
        remark: dto.remark?.trim() || null,
        dateOfBirth: dto.dateOfBirth?.trim() || null,
        enrollmentDate: dto.enrollmentDate?.trim() || null,
        guardianContact: syncedGuardianContact,
        examCandidateNumber: dto.examCandidateNumber?.trim() || null,
        academicYear: resolvedYear.academicYear,
        academicYearId: resolvedYear.academicYearId,
        levelId,
        majorId,
        campusId: dto.campusId?.trim() || matchedClass?.campusId || null,
        className,
        checkInToken,
        qrCodeData,
        isTokenActive: true,
        isFrozen: false,
        accountStatus: "ACTIVE",
        courseId: allCourseIds[0] || null,
        courses: allCourseIds.length > 0 ? { connect: allCourseIds.map((id) => ({ id })) } : undefined,
        parentId,
      },
    })

    if (matchedClass) {
      await this.prisma.classEnrollment.upsert({
        where: { studentId_classId: { studentId: student.id, classId: matchedClass.id } },
        update: { status: "ENROLLED" },
        create: { studentId: student.id, classId: matchedClass.id, status: "ENROLLED" },
      })
    }

    await this.syncStudentEnrollment(student.id, matchedClass?.id || null, allCourseIds)

    return this.prisma.student.findUnique({
      where: { id: student.id },
      include: STUDENT_INCLUDE,
    })
  }

  private async resolveCourseIds(
    majorId: string | null | undefined,
    explicitCourseIds?: unknown
  ): Promise<string[] | undefined> {
    if (Array.isArray(explicitCourseIds)) {
      return Array.from(
        new Set(
          explicitCourseIds
            .map((id) => (typeof id === "string" ? id.trim() : ""))
            .filter(Boolean)
        )
      )
    }

    if (majorId) {
      const major = await this.prisma.major.findUnique({
        where: { id: majorId },
        include: { courses: { select: { id: true } } },
      })
      if (major) {
        return major.courses.map((c) => c.id)
      }
    }

    return undefined
  }

  private async resolveClassGroup(classId?: string | null, className?: string | null) {
    const cleanId = typeof classId === "string" ? classId.trim() : ""
    if (cleanId) {
      const byId = await this.prisma.classGroup.findUnique({
        where: { id: cleanId },
        include: { level: true },
      })
      if (byId) return byId
    }

    const cleanName = typeof className === "string" ? className.trim() : ""
    if (!cleanName) return null

    return this.prisma.classGroup.findFirst({
      where: {
        OR: [
          { title: { equals: cleanName, mode: "insensitive" } },
          { classCode: { equals: cleanName, mode: "insensitive" } },
        ],
      },
      include: { level: true },
    })
  }

  async regenerateQr(id: number) {
    const existing = await this.prisma.student.findUnique({ where: { id } })
    if (!existing) {
      throw new NotFoundException(`Student ${id} not found.`)
    }

    const checkInToken = randomUUID()
    const qrCodeData = await QRCode.toDataURL(checkInToken, {
      width: 320,
      margin: 2,
    })

    return this.prisma.student.update({
      where: { id },
      data: {
        checkInToken,
        qrCodeData,
        isTokenActive: true,
      },
      include: STUDENT_INCLUDE,
    })
  }

  async updateStudent(id: number, body: Record<string, any>) {
    if (body?.regenerateQr || body?.regenerate_qr) {
      return this.regenerateQr(id)
    }

    const existing = await this.prisma.student.findUnique({ where: { id } })
    if (!existing) {
      throw new NotFoundException(`Student ${id} not found.`)
    }

    const hasMajorField = "majorId" in (body || {})
    const nextMajorId = hasMajorField
      ? typeof body.majorId === "string" && body.majorId.trim()
        ? body.majorId.trim()
        : null
      : existing.majorId

    const hasCourseIdsField = Array.isArray(body?.courseIds)
    const shouldAutoSyncMajorCourses =
      !hasCourseIdsField && hasMajorField && nextMajorId !== existing.majorId

    const nextCourseIds = hasCourseIdsField
      ? await this.resolveCourseIds(nextMajorId, body.courseIds)
      : shouldAutoSyncMajorCourses
        ? nextMajorId
          ? await this.resolveCourseIds(nextMajorId, undefined)
          : []
        : undefined

    const hasClassChange = "classId" in (body || {}) || "className" in (body || {})
    const matchedClass = hasClassChange
      ? await this.resolveClassGroup(body?.classId, body?.className)
      : null

    const nextClassName = hasClassChange
      ? typeof body?.className === "string" && body.className.trim()
        ? body.className.trim()
        : matchedClass?.title || null
      : undefined

    const nextLevelId =
      "levelId" in (body || {})
        ? typeof body.levelId === "string" && body.levelId.trim()
          ? body.levelId.trim()
          : null
        : hasClassChange && matchedClass?.levelId
          ? matchedClass.levelId
          : undefined

    const hasYearChange = "academicYearId" in (body || {}) || "academicYear" in (body || {})
    const resolvedNextYear = hasYearChange
      ? await this.resolveAcademicYear(
          typeof body?.academicYearId === "string" ? body.academicYearId : null,
          typeof body?.academicYear === "string" ? body.academicYear : null,
          hasClassChange ? matchedClass?.academicYearId : null
        )
      : hasClassChange && matchedClass?.academicYearId && !existing.academicYearId
        ? await this.resolveAcademicYear(matchedClass.academicYearId, existing.academicYear, null)
        : null

    if (resolvedNextYear?.academicYearId && resolvedNextYear.academicYearId !== existing.academicYearId) {
      const targetYr = await this.prisma.academicYear.findUnique({
        where: { id: resolvedNextYear.academicYearId },
        select: { isClosed: true, label: true },
      })
      if (targetYr?.isClosed) {
        throw new BadRequestException(`Academic year "${targetYr.label}" is closed and strictly read-only.`)
      }
    }

    const updated = await this.prisma.student.update({
      where: { id },
      data: {
        ...(typeof body?.uniqueCode === "string" && body.uniqueCode.trim()
          ? { uniqueCode: body.uniqueCode.trim() }
          : {}),
        ...(typeof body?.name === "string" && body.name.trim()
          ? { name: body.name.trim() }
          : {}),
        ...("email" in (body || {})
          ? { email: typeof body.email === "string" && body.email.trim() ? body.email.trim() : null }
          : {}),
        ...("phone" in (body || {})
          ? { phone: typeof body.phone === "string" && body.phone.trim() ? body.phone.trim() : null }
          : {}),
        ...("address" in (body || {})
          ? { address: typeof body.address === "string" && body.address.trim() ? body.address.trim() : null }
          : {}),
        ...("remark" in (body || {})
          ? { remark: typeof body.remark === "string" && body.remark.trim() ? body.remark.trim() : null }
          : {}),
        ...("dateOfBirth" in (body || {})
          ? {
              dateOfBirth:
                typeof body.dateOfBirth === "string" && body.dateOfBirth.trim()
                  ? body.dateOfBirth.trim()
                  : null,
            }
          : {}),
        ...("enrollmentDate" in (body || {})
          ? {
              enrollmentDate:
                typeof body.enrollmentDate === "string" && body.enrollmentDate.trim()
                  ? body.enrollmentDate.trim()
                  : null,
            }
          : {}),
        ...("guardianContact" in (body || {})
          ? {
              guardianContact:
                typeof body.guardianContact === "string" && body.guardianContact.trim()
                  ? body.guardianContact.trim()
                  : null,
            }
          : {}),
        ...("examCandidateNumber" in (body || {})
          ? {
              examCandidateNumber:
                typeof body.examCandidateNumber === "string" && body.examCandidateNumber.trim()
                  ? body.examCandidateNumber.trim()
                  : null,
            }
          : {}),
        ...(resolvedNextYear
          ? {
              academicYear: resolvedNextYear.academicYear,
              academicYearId: resolvedNextYear.academicYearId,
            }
          : {}),
        ...(hasMajorField ? { majorId: nextMajorId } : {}),
        ...("parentId" in (body || {})
          ? {
              parentId:
                typeof body.parentId === "string" && body.parentId.trim()
                  ? body.parentId.trim()
                  : null,
            }
          : {}),
        ...("campusId" in (body || {})
          ? {
              campusId:
                typeof body.campusId === "string" && body.campusId.trim()
                  ? body.campusId.trim()
                  : null,
            }
          : hasClassChange && matchedClass?.campusId
            ? { campusId: matchedClass.campusId }
            : {}),
        ...(nextLevelId !== undefined ? { levelId: nextLevelId } : {}),
        ...(hasClassChange ? { className: nextClassName } : {}),
        ...(nextCourseIds !== undefined
          ? {
              courseId: nextCourseIds[0] || null,
              courses: { set: nextCourseIds.map((cid) => ({ id: cid })) },
            }
          : {}),
        ...(typeof body?.isFrozen === "boolean"
          ? (() => {
              throw new BadRequestException(
                "Use PATCH /student-management/:id/freeze to freeze or unfreeze a student.",
              )
            })()
          : {}),
        ...(typeof body?.isTokenActive === "boolean"
          ? { isTokenActive: body.isTokenActive }
          : {}),
      },
      include: STUDENT_INCLUDE,
    })

    await this.syncStudentEnrollment(id, matchedClass?.id || null, nextCourseIds)

    if (hasClassChange) {
      await this.prisma.classEnrollment.deleteMany({
        where: {
          studentId: id,
          ...(matchedClass ? { classId: { not: matchedClass.id } } : {}),
        },
      })
      if (matchedClass) {
        await this.prisma.classEnrollment.upsert({
          where: { studentId_classId: { studentId: id, classId: matchedClass.id } },
          update: { status: "ENROLLED" },
          create: { studentId: id, classId: matchedClass.id, status: "ENROLLED" },
        })
      }
    }

    return this.prisma.student.findUnique({
      where: { id },
      include: STUDENT_INCLUDE,
    })
  }

  private async resolveAcademicYear(
    academicYearId?: string | null,
    academicYearLabel?: string | null,
    fallbackYearId?: string | null
  ): Promise<{ academicYearId: string | null; academicYear: string | null }> {
    const targetId = academicYearId?.trim() || fallbackYearId?.trim() || null
    const targetLabel = academicYearLabel?.trim() || null

    if (targetId) {
      const byId = await this.prisma.academicYear.findUnique({ where: { id: targetId } })
      if (byId) {
        return { academicYearId: byId.id, academicYear: byId.label }
      }
    }

    if (targetLabel) {
      const byLabel = await this.prisma.academicYear.findUnique({ where: { label: targetLabel } })
      if (byLabel) {
        return { academicYearId: byLabel.id, academicYear: byLabel.label }
      }
      return { academicYearId: null, academicYear: targetLabel }
    }

    return { academicYearId: null, academicYear: null }
  }

  private async syncStudentEnrollment(
    studentId: number,
    explicitClassId?: string | null,
    explicitCourseIds?: string[],
  ) {
    const st = await this.prisma.student.findUnique({
      where: { id: studentId },
      select: {
        id: true,
        academicYearId: true,
        campusId: true,
        levelId: true,
        majorId: true,
        className: true,
        remark: true,
      },
    })
    if (!st?.academicYearId) return

    const year = await this.prisma.academicYear.findUnique({
      where: { id: st.academicYearId },
      select: { id: true, isClosed: true, startDate: true },
    })
    // Never mutate an archived/closed academic year's enrollment!
    if (!year || year.isClosed) return

    const classMatch = explicitClassId
      ? await this.prisma.classGroup.findUnique({ where: { id: explicitClassId }, select: { id: true, title: true } })
      : st.className
        ? await this.prisma.classGroup.findFirst({
            where: {
              OR: [
                { title: { equals: st.className, mode: "insensitive" } },
                { classCode: { equals: st.className, mode: "insensitive" } },
              ],
            },
            select: { id: true, title: true },
          })
        : null

    const enrollment = await this.prisma.studentEnrollment.upsert({
      where: {
        studentId_academicYearId: {
          studentId: st.id,
          academicYearId: st.academicYearId,
        },
      },
      update: {
        campusId: st.campusId || null,
        levelId: st.levelId || null,
        classId: classMatch?.id || null,
        majorId: st.majorId || null,
        className: st.className || classMatch?.title || null,
        ...(st.remark !== null ? { remark: st.remark } : {}),
        deletedAt: null,
      },
      create: {
        studentId: st.id,
        academicYearId: st.academicYearId,
        campusId: st.campusId || null,
        levelId: st.levelId || null,
        classId: classMatch?.id || null,
        majorId: st.majorId || null,
        className: st.className || classMatch?.title || null,
        remark: st.remark || null,
        status: "ACTIVE",
      },
    })

    if (Array.isArray(explicitCourseIds)) {
      const todayDate = new Date(`${schoolDate()}T00:00:00Z`)
      const activeSubjects = await this.prisma.studentSubjectEnrollment.findMany({
        where: { enrollmentId: enrollment.id, effectiveTo: null, deletedAt: null },
      })
      const activeSet = new Set(activeSubjects.map((r) => r.courseId))
      const desiredSet = new Set(explicitCourseIds)

      for (const row of activeSubjects) {
        if (!desiredSet.has(row.courseId)) {
          await this.prisma.studentSubjectEnrollment.update({
            where: { id: row.id },
            data: {
              effectiveTo: todayDate,
              status: "DROPPED",
              changedBy: "directory",
              reason: "Updated from Student Directory",
            },
          })
        }
      }
      for (const cid of explicitCourseIds) {
        if (!activeSet.has(cid)) {
          await this.prisma.studentSubjectEnrollment.create({
            data: {
              enrollmentId: enrollment.id,
              studentId: st.id,
              courseId: cid,
              classId: classMatch?.id ?? null,
              academicYearId: st.academicYearId,
              campusId: st.campusId || null,
              effectiveFrom: todayDate,
              effectiveTo: null,
              status: "ACTIVE",
              changedBy: "directory",
              reason: "Assigned from Student Directory",
            },
          })
        }
      }
    }
  }

  async promoteStudents(dto: {
    studentIds: number[]
    targetAcademicYearId: string
    targetClassId?: string
    targetLevelId?: string
    targetMajorId?: string
    targetCampusId?: string
    notes?: string
  }) {
    const ids = Array.from(new Set((dto.studentIds || []).map(Number).filter((n) => n > 0)))
    if (ids.length === 0) {
      throw new BadRequestException("Select at least one student to promote.")
    }

    const targetYear = await this.prisma.academicYear.findUnique({
      where: { id: dto.targetAcademicYearId },
    })
    if (!targetYear) throw new NotFoundException("Target academic year not found.")
    if (targetYear.isClosed) {
      throw new BadRequestException("Target academic year is closed.")
    }

    const targetClass = dto.targetClassId
      ? await this.prisma.classGroup.findUnique({ where: { id: dto.targetClassId } })
      : null

    const results = await this.prisma.$transaction(async (tx) => {
      let promotedCount = 0
      let skippedFrozen = 0
      let skippedInactive = 0
      for (const studentId of ids) {
        const student = await tx.student.findUnique({ where: { id: studentId } })
        if (!student || student.deletedAt) continue
        // A frozen student left that academic year; they are not promoted. If they
        // return later they get a new ACTIVE enrollment (record-and-seal-design.md).
        if (student.isFrozen) {
          skippedFrozen++
          continue
        }
        if ((student.accountStatus || "").toUpperCase() === "INACTIVE") {
          skippedInactive++
          continue
        }

        // Only update open years' enrollments; closed years are strictly immutable.
        await tx.studentEnrollment.updateMany({
          where: {
            studentId,
            academicYearId: { not: targetYear.id },
            status: "ACTIVE",
            academicYear: { isClosed: false },
          },
          data: { status: "PROMOTED" },
        })

        const nextLevelId = dto.targetLevelId || targetClass?.levelId || student.levelId || null
        const nextCampusId = dto.targetCampusId || targetClass?.campusId || student.campusId || null
        const nextMajorId = dto.targetMajorId !== undefined ? (dto.targetMajorId || null) : student.majorId
        const nextClassName = targetClass?.title || student.className || null

        await tx.studentEnrollment.upsert({
          where: {
            studentId_academicYearId: {
              studentId,
              academicYearId: targetYear.id,
            },
          },
          update: {
            campusId: nextCampusId,
            levelId: nextLevelId,
            classId: targetClass?.id || null,
            majorId: nextMajorId,
            className: nextClassName,
            status: "ACTIVE",
            notes: dto.notes?.trim() || null,
            deletedAt: null,
          },
          create: {
            studentId,
            academicYearId: targetYear.id,
            campusId: nextCampusId,
            levelId: nextLevelId,
            classId: targetClass?.id || null,
            majorId: nextMajorId,
            className: nextClassName,
            status: "ACTIVE",
            notes: dto.notes?.trim() || null,
          },
        })

        await tx.student.update({
          where: { id: studentId },
          data: {
            academicYearId: targetYear.id,
            academicYear: targetYear.label,
            campusId: nextCampusId,
            levelId: nextLevelId,
            majorId: nextMajorId,
            className: nextClassName,
          },
        })

        if (targetClass) {
          await tx.classEnrollment.updateMany({
            where: { studentId, status: "ENROLLED" },
            data: { status: "PROMOTED" },
          })
          await tx.classEnrollment.upsert({
            where: { studentId_classId: { studentId, classId: targetClass.id } },
            update: { status: "ENROLLED" },
            create: { studentId, classId: targetClass.id, status: "ENROLLED" },
          })
        }

        promotedCount++
      }
      return { promotedCount, skippedFrozen, skippedInactive, targetAcademicYear: targetYear.label }
    })

    return results
  }

  async setFrozen(
    id: number,
    dto: { isFrozen: boolean; leftAt?: string; leftReason?: string; leftNote?: string },
    actorEmail?: string,
  ) {
    await setStudentFrozen(this.prisma, {
      studentId: id,
      isFrozen: dto.isFrozen,
      leftAt: dto.leftAt,
      leftReason: dto.leftReason,
      leftNote: dto.leftNote,
      actorEmail,
    })

    return this.prisma.student.findUniqueOrThrow({
      where: { id },
      include: STUDENT_INCLUDE,
    })
  }

  async setInactive(
    id: number,
    dto: { isInactive: boolean; date?: string; reason: string },
    actor?: {
      actorId?: number | null
      actorEmail?: string | null
      actorRole?: string | null
      campusId?: string | null
      ip?: string | null
    },
  ) {
    await setStudentInactive(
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

    return this.prisma.student.findUniqueOrThrow({
      where: { id },
      include: STUDENT_INCLUDE,
    })
  }

  async remove(id: number) {
    const student = await this.prisma.student.update({
      where: { id },
      data: {
        deletedAt: new Date(),
        isFrozen: true,
        accountStatus: "FROZEN",
        isTokenActive: false,
      },
      include: STUDENT_INCLUDE,
    })

    // Keep the per-year record truthful (only if the year is still open).
    if (student.academicYearId) {
      await this.prisma.studentEnrollment.updateMany({
        where: {
          studentId: id,
          academicYearId: student.academicYearId,
          academicYear: { isClosed: false },
        },
        data: {
          status: "FROZEN",
          leftAt: schoolDate(),
          leftReason: "(student record deleted)",
          leftRecordedBy: "system",
          leftDateEstimated: false,
        },
      })
    }

    return student
  }
}
