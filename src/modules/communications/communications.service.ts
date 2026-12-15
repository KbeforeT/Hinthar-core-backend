import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from "@nestjs/common"
import {
  AnnouncementAudience,
  AnnouncementCategory,
  AnnouncementStatus,
  NoticeSeverity,
  Prisma,
  StudentNoticeCategory,
  StudentNoticeStatus,
} from "@prisma/client"
import { PrismaService } from "../../prisma/prisma.service"
import {
  buildPaginatedResponse,
  parseOptionalPagination,
  type PaginationQuery,
} from "../../common/pagination"
import {
  assertCampusAccess,
  resolveCreateCampusId,
  resolveScopedCampusId,
  type RequestScope,
} from "../../common/guards/scope.guard"
import {
  CreateAnnouncementDto,
  CreateStudentNoticeDto,
  UpdateAnnouncementDto,
  UpdateStudentNoticeStatusDto,
} from "./dto/communications.dto"

@Injectable()
export class CommunicationsService {
  constructor(private readonly prisma: PrismaService) {}

  async listAnnouncements(
    scope?: RequestScope,
    status?: string,
    requestedCampusId?: string,
    query: PaginationQuery = {},
  ) {
    const campusId = resolveScopedCampusId(scope, requestedCampusId)
    const q = query.q?.trim()
    const where: Prisma.AnnouncementWhereInput = {
      deletedAt: null,
      ...(campusId ? { campusId } : {}),
      ...(status && Object.values(AnnouncementStatus).includes(status as AnnouncementStatus)
        ? { status: status as AnnouncementStatus }
        : {}),
      ...(q
        ? {
            OR: [
              { title: { contains: q, mode: "insensitive" } },
              { body: { contains: q, mode: "insensitive" } },
            ],
          }
        : {}),
    }

    const pagination = parseOptionalPagination(query)
    const include = {
      campus: { select: { id: true, name: true } },
      level: { select: { id: true, title: true } },
      classGroup: { select: { id: true, title: true, classCode: true } },
    }
    if (!pagination) {
      return this.prisma.announcement.findMany({
        where,
        orderBy: [{ createdAt: "desc" }],
        include,
      })
    }

    const [items, total] = await Promise.all([
      this.prisma.announcement.findMany({
        where,
        orderBy: [{ createdAt: "desc" }],
        include,
        skip: pagination.skip,
        take: pagination.take,
      }),
      this.prisma.announcement.count({ where }),
    ])
    return buildPaginatedResponse(items, total, pagination)
  }

  async createAnnouncement(dto: CreateAnnouncementDto, scope?: RequestScope) {
    const audienceType = dto.audienceType ?? AnnouncementAudience.ALL_CAMPUS
    if (audienceType === AnnouncementAudience.LEVEL && !dto.levelId) {
      throw new BadRequestException("levelId is required when audienceType is LEVEL.")
    }
    if (audienceType === AnnouncementAudience.CLASS && !dto.classId) {
      throw new BadRequestException("classId is required when audienceType is CLASS.")
    }

    const campusId = resolveCreateCampusId(scope, dto.campusId)
    return this.prisma.announcement.create({
      data: {
        title: dto.title.trim(),
        body: dto.body.trim(),
        category: dto.category ?? AnnouncementCategory.GENERAL,
        audienceType,
        campusId,
        levelId: audienceType === AnnouncementAudience.LEVEL ? dto.levelId ?? null : null,
        classId: audienceType === AnnouncementAudience.CLASS ? dto.classId ?? null : null,
        targetRoles: dto.targetRoles?.length ? dto.targetRoles : ["STUDENT", "PARENT"],
        eventDate: dto.eventDate?.trim() || null,
        status: AnnouncementStatus.DRAFT,
        createdById: scope?.actorId ?? null,
        createdByName: scope?.email ?? null,
      },
      include: {
        campus: { select: { id: true, name: true } },
        level: { select: { id: true, title: true } },
        classGroup: { select: { id: true, title: true, classCode: true } },
      },
    })
  }

  async updateAnnouncement(
    id: string,
    dto: UpdateAnnouncementDto,
    scope?: RequestScope,
  ) {
    const existing = await this.prisma.announcement.findFirst({
      where: { id, deletedAt: null },
    })
    if (!existing) throw new NotFoundException("Announcement not found.")
    assertCampusAccess(scope, existing.campusId)

    const nextAudience = dto.audienceType ?? existing.audienceType
    const nextLevelId =
      nextAudience === AnnouncementAudience.LEVEL
        ? dto.levelId !== undefined
          ? dto.levelId
          : existing.levelId
        : null
    const nextClassId =
      nextAudience === AnnouncementAudience.CLASS
        ? dto.classId !== undefined
          ? dto.classId
          : existing.classId
        : null

    if (nextAudience === AnnouncementAudience.LEVEL && !nextLevelId) {
      throw new BadRequestException("levelId is required when audienceType is LEVEL.")
    }
    if (nextAudience === AnnouncementAudience.CLASS && !nextClassId) {
      throw new BadRequestException("classId is required when audienceType is CLASS.")
    }

    return this.prisma.announcement.update({
      where: { id },
      data: {
        ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
        ...(dto.body !== undefined ? { body: dto.body.trim() } : {}),
        ...(dto.category !== undefined ? { category: dto.category } : {}),
        audienceType: nextAudience,
        levelId: nextLevelId,
        classId: nextClassId,
        ...(dto.targetRoles !== undefined ? { targetRoles: dto.targetRoles } : {}),
        ...(dto.eventDate !== undefined ? { eventDate: dto.eventDate?.trim() || null } : {}),
      },
      include: {
        campus: { select: { id: true, name: true } },
        level: { select: { id: true, title: true } },
        classGroup: { select: { id: true, title: true, classCode: true } },
      },
    })
  }

  async publishAnnouncement(id: string, scope?: RequestScope) {
    const existing = await this.prisma.announcement.findFirst({
      where: { id, deletedAt: null },
    })
    if (!existing) throw new NotFoundException("Announcement not found.")
    assertCampusAccess(scope, existing.campusId)
    if (existing.status === AnnouncementStatus.PUBLISHED) {
      throw new BadRequestException("Announcement is already published.")
    }

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.announcement.update({
        where: { id },
        data: {
          status: AnnouncementStatus.PUBLISHED,
          publishedAt: new Date(),
        },
        include: {
          campus: { select: { id: true, name: true } },
          level: { select: { id: true, title: true } },
          classGroup: { select: { id: true, title: true, classCode: true } },
        },
      })

      const roles = new Set(existing.targetRoles)
      const notificationRows: Prisma.NotificationCreateManyInput[] = []
      const payload = JSON.stringify({
        type: "ANNOUNCEMENT",
        announcementId: existing.id,
        category: existing.category,
        eventDate: existing.eventDate,
      })

      if (roles.has("STUDENT") || roles.has("PARENT")) {
        const studentWhere: Prisma.StudentWhereInput = {
          deletedAt: null,
          isFrozen: false,
          ...(existing.campusId ? { campusId: existing.campusId } : {}),
          ...(existing.audienceType === AnnouncementAudience.LEVEL && existing.levelId
            ? { levelId: existing.levelId }
            : {}),
          ...(existing.audienceType === AnnouncementAudience.CLASS && existing.classId
            ? { enrollments: { some: { classId: existing.classId, deletedAt: null } } }
            : {}),
        }

        const students = await tx.student.findMany({
          where: studentWhere,
          select: { id: true, parentId: true },
        })

        const notifiedParents = new Set<string>()
        for (const s of students) {
          if (roles.has("STUDENT")) {
            notificationRows.push({
              type: "ANNOUNCEMENT",
              title: existing.title,
              body: existing.body,
              dataJson: payload,
              studentId: s.id,
            })
          }
          if (roles.has("PARENT") && s.parentId && !notifiedParents.has(s.parentId)) {
            notifiedParents.add(s.parentId)
            notificationRows.push({
              type: "ANNOUNCEMENT",
              title: existing.title,
              body: existing.body,
              dataJson: payload,
              parentId: s.parentId,
            })
          }
        }
      }

      if (roles.has("TEACHER")) {
        const teachers = await tx.teacher.findMany({
          where: {
            deletedAt: null,
            status: "ACTIVE",
            ...(existing.campusId ? { campusId: existing.campusId } : {}),
          },
          select: { id: true },
        })
        for (const t of teachers) {
          notificationRows.push({
            type: "ANNOUNCEMENT",
            title: existing.title,
            body: existing.body,
            dataJson: payload,
            teacherId: t.id,
          })
        }
      }

      if (notificationRows.length > 0) {
        await tx.notification.createMany({ data: notificationRows })
      }

      return {
        announcement: updated,
        notifiedCount: notificationRows.length,
      }
    })
  }

  async deleteAnnouncement(id: string, scope?: RequestScope) {
    const existing = await this.prisma.announcement.findFirst({
      where: { id, deletedAt: null },
    })
    if (!existing) throw new NotFoundException("Announcement not found.")
    assertCampusAccess(scope, existing.campusId)

    await this.prisma.announcement.update({
      where: { id },
      data: { deletedAt: new Date() },
    })
    return { deleted: true, id }
  }

  async listStudentNotices(
    scope?: RequestScope,
    studentId?: number,
    status?: string,
    requestedCampusId?: string,
    query: PaginationQuery = {},
  ) {
    const campusId = resolveScopedCampusId(scope, requestedCampusId)
    const q = query.q?.trim()
    const where: Prisma.StudentNoticeWhereInput = {
      deletedAt: null,
      ...(campusId ? { campusId } : {}),
      ...(studentId ? { studentId } : {}),
      ...(status && Object.values(StudentNoticeStatus).includes(status as StudentNoticeStatus)
        ? { status: status as StudentNoticeStatus }
        : {}),
      ...(q
        ? {
            OR: [
              { title: { contains: q, mode: "insensitive" } },
              { message: { contains: q, mode: "insensitive" } },
              { student: { name: { contains: q, mode: "insensitive" } } },
              { student: { uniqueCode: { contains: q, mode: "insensitive" } } },
            ],
          }
        : {}),
    }

    const pagination = parseOptionalPagination(query)
    const include = {
      student: {
        select: {
          id: true,
          uniqueCode: true,
          name: true,
          className: true,
          parent: { select: { id: true, name: true, phone: true } },
        },
      },
    }
    if (!pagination) {
      return this.prisma.studentNotice.findMany({
        where,
        orderBy: [{ createdAt: "desc" }],
        include,
      })
    }

    const [items, total] = await Promise.all([
      this.prisma.studentNotice.findMany({
        where,
        orderBy: [{ createdAt: "desc" }],
        include,
        skip: pagination.skip,
        take: pagination.take,
      }),
      this.prisma.studentNotice.count({ where }),
    ])
    return buildPaginatedResponse(items, total, pagination)
  }

  async createStudentNotice(dto: CreateStudentNoticeDto, scope?: RequestScope) {
    const student = await this.prisma.student.findFirst({
      where: { id: dto.studentId, deletedAt: null },
      select: {
        id: true,
        uniqueCode: true,
        name: true,
        campusId: true,
        parentId: true,
      },
    })
    if (!student) throw new NotFoundException("Student not found.")
    assertCampusAccess(scope, student.campusId)

    const campusId = student.campusId ?? resolveCreateCampusId(scope, null)
    const category = dto.category ?? StudentNoticeCategory.GENERAL
    const severity = dto.severity ?? NoticeSeverity.WARNING
    const cleanTitle = dto.title.trim()
    const cleanMessage = dto.message.trim()

    return this.prisma.$transaction(async (tx) => {
      // Confirmed policy: direct student notices always notify BOTH Student and Parent.
      const notice = await tx.studentNotice.create({
        data: {
          studentId: student.id,
          campusId,
          category,
          severity,
          title: cleanTitle,
          message: cleanMessage,
          notifiedParent: true,
          status: StudentNoticeStatus.SENT,
          createdById: scope?.actorId ?? null,
          createdByName: scope?.email ?? null,
        },
        include: {
          student: {
            select: {
              id: true,
              uniqueCode: true,
              name: true,
              className: true,
              parent: { select: { id: true, name: true, phone: true } },
            },
          },
        },
      })

      const payload = JSON.stringify({
        type: "STUDENT_NOTICE",
        noticeId: notice.id,
        studentId: student.id,
        studentName: student.name,
        category,
        severity,
      })

      // 1. Always notify the Student
      await tx.notification.create({
        data: {
          type: "STUDENT_NOTICE",
          title: cleanTitle,
          body: cleanMessage,
          dataJson: payload,
          studentId: student.id,
        },
      })

      // 2. Always notify the linked Parent when present
      if (student.parentId) {
        await tx.notification.create({
          data: {
            type: "STUDENT_NOTICE",
            title: `[${student.name}] ${cleanTitle}`,
            body: cleanMessage,
            dataJson: payload,
            studentId: student.id,
            parentId: student.parentId,
          },
        })
      }

      return {
        notice,
        notifiedStudent: true,
        notifiedParent: Boolean(student.parentId),
      }
    })
  }

  async updateStudentNoticeStatus(
    id: string,
    dto: UpdateStudentNoticeStatusDto,
    scope?: RequestScope,
  ) {
    const existing = await this.prisma.studentNotice.findFirst({
      where: { id, deletedAt: null },
    })
    if (!existing) throw new NotFoundException("Student notice not found.")
    assertCampusAccess(scope, existing.campusId)

    return this.prisma.studentNotice.update({
      where: { id },
      data: {
        status: dto.status,
        ...(dto.resolvedNote !== undefined ? { resolvedNote: dto.resolvedNote.trim() || null } : {}),
        resolvedAt: dto.status === StudentNoticeStatus.RESOLVED ? new Date() : null,
      },
      include: {
        student: {
          select: {
            id: true,
            uniqueCode: true,
            name: true,
            className: true,
            parent: { select: { id: true, name: true, phone: true } },
          },
        },
      },
    })
  }

  async deleteStudentNotice(id: string, scope?: RequestScope) {
    const existing = await this.prisma.studentNotice.findFirst({
      where: { id, deletedAt: null },
    })
    if (!existing) throw new NotFoundException("Student notice not found.")
    assertCampusAccess(scope, existing.campusId)

    await this.prisma.studentNotice.update({
      where: { id },
      data: { deletedAt: new Date() },
    })
    return { deleted: true, id }
  }
}
