import { ConflictException, Injectable, NotFoundException } from "@nestjs/common"
import { randomUUID } from "crypto"
import * as QRCode from "qrcode"
import { PrismaService } from "../prisma/prisma.service"
import { CreateStudentDto } from "./dto/create-student.dto"

const STUDENT_INCLUDE = {
  parent: true,
  level: true,
  major: { include: { courses: true } },
  course: true,
  courses: true,
  enrollments: {
    where: { status: "ENROLLED" },
    include: { classGroup: { include: { level: true } } },
  },
} as const

@Injectable()
export class StudentManagementService {
  constructor(private readonly prisma: PrismaService) {}

  findAll() {
    return this.prisma.student.findMany({
      include: STUDENT_INCLUDE,
      orderBy: { id: "desc" },
    })
  }

  async getMeta() {
    const [levels, courses, classes, majors, parents] = await Promise.all([
      this.prisma.academicLevel.findMany({ orderBy: [{ sortOrder: "asc" }, { title: "asc" }] }),
      this.prisma.course.findMany({ orderBy: { title: "asc" } }),
      this.prisma.classGroup.findMany({ include: { level: true }, orderBy: { title: "asc" } }),
      this.prisma.major.findMany({ include: { courses: { orderBy: { title: "asc" } } }, orderBy: { title: "asc" } }),
      this.prisma.parent.findMany({ orderBy: { parentCode: "asc" } }),
    ])
    return { levels, courses, classes, majors, parents }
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

    let parentId: string | null = null
    if (dto.parentCode?.trim() || dto.parentName?.trim()) {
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

    const allCourseIds = Array.from(new Set((dto.courseIds || []).filter(Boolean)))

    let className: string | null = null
    if (dto.classId) {
      const cls = await this.prisma.classGroup.findUnique({
        where: { id: dto.classId },
        include: { level: true },
      })
      if (cls) {
        className = cls.level ? `${cls.level.title} - ${cls.title}` : cls.title
      }
    }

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
        academicYear: dto.academicYear?.trim() || null,
        levelId: dto.levelId || null,
        majorId: dto.majorId || null,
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

    if (dto.classId) {
      await this.prisma.classEnrollment.upsert({
        where: { studentId_classId: { studentId: student.id, classId: dto.classId } },
        update: { status: "ENROLLED" },
        create: { studentId: student.id, classId: dto.classId, status: "ENROLLED" },
      })
    }

    return this.prisma.student.findUnique({
      where: { id: student.id },
      include: STUDENT_INCLUDE,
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

    return this.prisma.student.update({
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
        ...("academicYear" in (body || {})
          ? {
              academicYear:
                typeof body.academicYear === "string" && body.academicYear.trim()
                  ? body.academicYear.trim()
                  : null,
            }
          : {}),
        ...("className" in (body || {})
          ? {
              className:
                typeof body.className === "string" && body.className.trim()
                  ? body.className.trim()
                  : null,
            }
          : {}),
        ...(typeof body?.isFrozen === "boolean"
          ? {
              isFrozen: body.isFrozen,
              accountStatus: body.isFrozen ? "FROZEN" : "ACTIVE",
            }
          : {}),
        ...(typeof body?.isTokenActive === "boolean"
          ? { isTokenActive: body.isTokenActive }
          : {}),
      },
      include: STUDENT_INCLUDE,
    })
  }

  async setFrozen(id: number, isFrozen: boolean) {
    return this.prisma.student.update({
      where: { id },
      data: {
        isFrozen,
        accountStatus: isFrozen ? "FROZEN" : "ACTIVE",
      },
      include: STUDENT_INCLUDE,
    })
  }

  remove(id: number) {
    return this.prisma.student.delete({ where: { id } })
  }
}
