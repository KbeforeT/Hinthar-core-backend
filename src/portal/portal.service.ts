import { ForbiddenException, Injectable, NotFoundException } from "@nestjs/common"
import type { PortalUserPayload } from "../common/guards/portal-jwt.guard"
import { PrismaService } from "../prisma/prisma.service"

@Injectable()
export class PortalService {
  constructor(private readonly prisma: PrismaService) {}

  async getStudentOverview(studentId: number) {
    const student = await this.prisma.student.findUnique({
      where: { id: studentId },
      include: {
        campus: true,
        level: true,
        major: true,
        parent: { select: { id: true, name: true, phone: true, email: true } },
        courses: { select: { id: true, courseCode: true, title: true } },
        studentEnrollments: {
          where: { deletedAt: null },
          include: { academicYear: true, campus: true, level: true, classGroup: true },
          orderBy: { createdAt: "desc" },
        },
        invoices: {
          where: { deletedAt: null },
          orderBy: { createdAt: "desc" },
        },
        examMarks: {
          include: { exam: { include: { course: true } } },
          orderBy: { updatedAt: "desc" },
        },
      },
    })
    if (!student || student.deletedAt) throw new NotFoundException("Student not found.")

    const attendances = await this.prisma.studentSessionAttendance.findMany({
      where: { studentId },
      include: { session: true },
      orderBy: { markedAt: "desc" },
      take: 100,
    })

    const schedules = student.className
      ? await this.prisma.classSchedule.findMany({
          where: {
            isActive: true,
            status: "ACTIVE",
            classGroup: { title: student.className },
          },
          include: { teacher: { select: { fullName: true } }, course: true, campus: true },
          orderBy: [{ dayOfWeek: "asc" }, { startTime: "asc" }],
        })
      : []

    return { student, attendances, schedules }
  }

  async getGuardianWards(parentId: string) {
    const guardian = await this.prisma.parent.findUnique({
      where: { id: parentId },
      include: {
        students: {
          where: { deletedAt: null },
          include: {
            campus: true,
            level: true,
            major: true,
            invoices: { where: { deletedAt: null }, orderBy: { createdAt: "desc" } },
            examMarks: {
              include: { exam: { include: { course: true } } },
              orderBy: { updatedAt: "desc" },
            },
          },
        },
      },
    })
    if (!guardian || guardian.deletedAt) throw new NotFoundException("Guardian not found.")
    return { guardian, wards: guardian.students }
  }

  async getTeacherOverview(teacherId: string) {
    const teacher = await this.prisma.teacher.findUnique({
      where: { id: teacherId },
      include: {
        schedules: {
          where: { isActive: true, status: "ACTIVE" },
          include: { classGroup: true, course: true, campus: true },
          orderBy: [{ dayOfWeek: "asc" }, { startTime: "asc" }],
        },
      },
    })
    if (!teacher) throw new NotFoundException("Teacher not found.")

    const recentAttendances = await this.prisma.teacherSessionAttendance.findMany({
      where: { teacherId },
      include: { session: true },
      orderBy: { markedAt: "desc" },
      take: 50,
    })

    return { teacher, schedules: teacher.schedules, recentAttendances }
  }

  assertRole(user: PortalUserPayload | undefined, expected: "STUDENT" | "GUARDIAN" | "TEACHER") {
    if (!user || user.portalRole !== expected) {
      throw new ForbiddenException(`Portal ${expected} access required.`)
    }
  }
}
