import { ConflictException, Injectable } from "@nestjs/common"
import { DeliveryMode } from "@prisma/client"
import { PrismaService } from "../prisma/prisma.service"
import { CreateClassDto } from "./dto/create-class.dto"

@Injectable()
export class ClassesService {
  constructor(private readonly prisma: PrismaService) {}

  findAll() {
    return this.prisma.classGroup.findMany({
      where: { deletedAt: null },
      include: {
        level: true,
        academicYear: true,
        enrollments: {
          where: { status: "ENROLLED", deletedAt: null },
          include: {
            student: {
              include: { major: true, level: true },
            },
          },
        },
        _count: { select: { enrollments: true, schedules: true } },
      },
      orderBy: [{ level: { sortOrder: "asc" } }, { title: "asc" }],
    })
  }

  async getMeta() {
    const [levels, majors, students] = await Promise.all([
      this.prisma.academicLevel.findMany({ orderBy: [{ sortOrder: "asc" }, { title: "asc" }] }),
      this.prisma.major.findMany({ orderBy: { title: "asc" } }),
      this.prisma.student.findMany({
        include: {
          major: true,
          level: true,
          enrollments: { where: { status: "ENROLLED" }, include: { classGroup: true } },
        },
        orderBy: { uniqueCode: "asc" },
      }),
    ])
    return { levels, majors, students }
  }

  async create(dto: CreateClassDto) {
    const classCode =
      dto.classCode?.trim().toUpperCase() ||
      "CLS-" + Math.random().toString(36).substring(2, 7).toUpperCase()

    const dupCode = await this.prisma.classGroup.findUnique({ where: { classCode } })
    if (dupCode) throw new ConflictException(`Class code ${classCode} already exists.`)

    let campusId = dto.campusId?.trim() || null
    if (!campusId && dto.room) {
      const low = dto.room.toLowerCase()
      const matchedName = low.includes("hinthar")
        ? "Shwe Hinthar"
        : low.includes("ywama")
          ? "Ywama"
          : low.includes("padauk")
            ? "Shwe Padauk"
            : null
      if (matchedName) {
        const c = await this.prisma.campus.findFirst({ where: { name: matchedName, deletedAt: null } })
        if (c) campusId = c.id
      }
    }

    return this.prisma.classGroup.create({
      data: {
        classCode,
        title: dto.title.trim(),
        levelId: dto.levelId || null,
        room: dto.room?.trim() || null,
        academicYearId: dto.academicYearId || null,
        campusId,
        deliveryMode: dto.deliveryMode ?? DeliveryMode.IN_PERSON,
      },
      include: {
        level: true,
        academicYear: true,
        campus: true,
        enrollments: {
          where: { status: "ENROLLED" },
          include: { student: { include: { major: true, level: true } } },
        },
        _count: { select: { enrollments: true, schedules: true } },
      },
    })
  }

  async assignStudents(classId: string, studentIds: number[]) {
    const cls = await this.prisma.classGroup.findUnique({
      where: { id: classId },
      include: { level: true },
    })
    if (!cls) throw new ConflictException("Class not found.")

    const displayClassName = cls.level ? `${cls.level.title} - ${cls.title}` : cls.title

    for (const studentId of studentIds) {
      await this.prisma.classEnrollment.upsert({
        where: { studentId_classId: { studentId, classId } },
        update: { status: "ENROLLED", deletedAt: null },
        create: { studentId, classId, status: "ENROLLED" },
      })
      await this.prisma.student.update({
        where: { id: studentId },
        data: { className: displayClassName },
      })
    }

    return { assignedCount: studentIds.length }
  }

  async removeStudent(classId: string, studentId: number) {
    await this.prisma.classEnrollment.updateMany({
      where: { classId, studentId, deletedAt: null },
      data: { status: "WITHDRAWN", deletedAt: new Date() },
    })

    const remaining = await this.prisma.classEnrollment.findFirst({
      where: { studentId, status: "ENROLLED", deletedAt: null },
      include: { classGroup: { include: { level: true } } },
    })

    const nextClassName = remaining
      ? remaining.classGroup.level
        ? `${remaining.classGroup.level.title} - ${remaining.classGroup.title}`
        : remaining.classGroup.title
      : null

    await this.prisma.student.update({
      where: { id: studentId },
      data: { className: nextClassName },
    })

    return { removed: true }
  }
  private async resolveOrCreateLevelId(levelId?: string | null, levelTitle?: string | null): Promise<string | null> {
    if (levelId) {
      const byId = await this.prisma.academicLevel.findUnique({ where: { id: levelId } });
      if (byId) return byId.id;
    }
    const raw = (levelTitle || "").trim();
    if (!raw) return null;

    const aliases = [raw];
    if (/igcse|o\s*level/i.test(raw)) aliases.push("O Level", "IGCSE", "IGCSE (O Level)");
    if (/ial|a\s*level/i.test(raw)) aliases.push("IAL", "A Level", "IAL (A Level)");

    const existing = await this.prisma.academicLevel.findFirst({
      where: { OR: aliases.map((t) => ({ title: { equals: t, mode: "insensitive" } })) },
    });
    if (existing) return existing.id;

    const yearMatch = raw.match(/year\s*(\d+)/i);
    const sortOrder = yearMatch ? parseInt(yearMatch[1], 10) : 50;
    const baseCode = raw.replace(/[^A-Z0-9]/gi, "").toUpperCase().slice(0, 10) || "LVL";
    const levelCode = `${baseCode}-${Date.now().toString().slice(-4)}`;

    const created = await this.prisma.academicLevel.create({
      data: {
        title: raw,
        levelCode,
        sortOrder,
      },
    });
    return created.id;
  }





  async update(id: string, dto: Partial<CreateClassDto>) {
    const existing = await this.prisma.classGroup.findUnique({ where: { id } });
    if (!existing) throw new ConflictException("Class not found.");

    const nextCode = dto.classCode?.trim().toUpperCase();
    if (nextCode && nextCode !== existing.classCode) {
      const dup = await this.prisma.classGroup.findUnique({ where: { classCode: nextCode } });
      if (dup) throw new ConflictException(`Class code ${nextCode} already exists.`);
    }

    const hasLevelChange = dto.levelId !== undefined || dto.levelTitle !== undefined;
    const resolvedLevelId = hasLevelChange
      ? await this.resolveOrCreateLevelId(dto.levelId, dto.levelTitle)
      : existing.levelId;

    const updated = await this.prisma.classGroup.update({
      where: { id },
      data: {
        ...(nextCode ? { classCode: nextCode } : {}),
        ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
        levelId: resolvedLevelId,
        ...(dto.campusId !== undefined ? { campusId: dto.campusId?.trim() || null } : {}),
        room: dto.room && dto.room.trim() ? dto.room.trim() : null,
      },
      include: {
        level: true,
        campus: true,
        enrollments: {
          where: { status: "ENROLLED" },
          include: { student: { include: { major: true, level: true } } },
        },
        _count: { select: { enrollments: true, schedules: true } },
      },
    });

    const displayClassName = updated.level ? `${updated.level.title} - ${updated.title}` : updated.title;
    const enrolledIds = updated.enrollments.map((e) => e.studentId);
    if (enrolledIds.length > 0) {
      await this.prisma.student.updateMany({
        where: { id: { in: enrolledIds } },
        data: {
          className: displayClassName,
          ...(updated.levelId ? { levelId: updated.levelId } : {}),
        },
      });
    }

    return updated;
  }

  remove(id: string) {
    return this.prisma.classGroup.update({
      where: { id },
      data: { deletedAt: new Date(), status: "ARCHIVED" },
    })
  }
}
