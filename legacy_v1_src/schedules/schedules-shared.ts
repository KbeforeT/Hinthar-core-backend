import { schoolDate } from "../common/utils/date.util"
import type { PrismaService } from "../prisma/prisma.service"

export const SCHEDULE_INCLUDE = {
  teacher: true,
  course: true,
  classGroup: {
    include: {
      level: true,
      enrollments: {
        where: { status: "ENROLLED" },
        include: { student: true },
      },
    },
  },
} as const

export function todayIsoDate() {
  return schoolDate()
}

export function dayBeforeIso(dateStr: string) {
  const d = new Date(`${dateStr}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() - 1)
  return d.toISOString().slice(0, 10)
}

export function isEffectiveOnDate(
  slot: { effectiveFrom?: string | null; effectiveTo?: string | null; isActive?: boolean },
  dateStr: string,
) {
  if (slot.effectiveFrom && slot.effectiveFrom > dateStr) return false
  if (slot.effectiveTo && slot.effectiveTo < dateStr) return false
  if (!slot.effectiveTo && slot.isActive === false) return false
  return true
}

export async function resolveCourse(
  prisma: PrismaService,
  courseId?: string | null,
  subject?: string | null,
) {
  if (courseId?.trim()) {
    const byId = await prisma.course.findUnique({ where: { id: courseId.trim() } })
    if (byId) return byId
  }
  const label = subject?.trim()
  if (!label) return null
  return prisma.course.findFirst({
    where: {
      OR: [
        { title: { equals: label, mode: "insensitive" } },
        { courseCode: { equals: label, mode: "insensitive" } },
      ],
    },
  })
}

export async function resolveOrCreateTeacher(
  prisma: PrismaService,
  teacherName?: string | null,
) {
  const name = teacherName?.trim()
  if (!name) return null
  let teacher = await prisma.teacher.findFirst({
    where: { fullName: { equals: name, mode: "insensitive" } },
  })
  if (!teacher) {
    const code = "TCH-" + Math.random().toString(36).substring(2, 7).toUpperCase()
    teacher = await prisma.teacher.create({
      data: { teacherCode: code, fullName: name },
    })
  }
  return teacher
}
