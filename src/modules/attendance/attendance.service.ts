import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from "@nestjs/common"
import { PrismaService } from "../../prisma/prisma.service"
import { getSchoolTimeParts, toLocalDateString } from "../../common/utils/date.util"
import {
  ArchiveDailyDto,
  BulkDeleteCheckInsDto,
  CommitCheckInDto,
  EnqueueScanDto,
} from "./dto/attendance.dto"

@Injectable()
export class AttendanceService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AttendanceService.name)
  private archiveTimer: NodeJS.Timeout | null = null
  private lastAutoArchivedDate = ""

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit() {
    this.archiveTimer = setInterval(() => {
      void this.runAutoArchiveCheck()
    }, 60_000)
  }

  onModuleDestroy() {
    if (this.archiveTimer) {
      clearInterval(this.archiveTimer)
      this.archiveTimer = null
    }
  }

  private async runAutoArchiveCheck() {
    const { date: today, hour, minute } = getSchoolTimeParts(new Date())
    if (hour < 16 || (hour === 16 && minute < 30)) return

    if (this.lastAutoArchivedDate === today) return

    try {
      const existing = await this.prisma.dailyArchive.findUnique({
        where: { date: today },
        select: { id: true },
      })
      if (existing) {
        this.lastAutoArchivedDate = today
        return
      }
      await this.createArchive({ date: today })
      this.lastAutoArchivedDate = today
      this.logger.log(`Auto-archived 4:30 PM DailyArchive for ${today}`)
    } catch (err) {
      this.logger.warn(`Auto-archive check failed for ${today}: ${String(err)}`)
    }
  }

  // ==========================================
  // STATION 1 & 2: KIOSK -> PENDING QUEUE (POSTGRES-BACKED)
  // ==========================================
  async getPendingQueue() {
    const scans = await this.prisma.pendingScan.findMany({
      include: { student: true },
      orderBy: { scannedAt: "desc" },
    })

    const pending = scans.map((s) => ({
      id: s.id,
      studentId: String(s.studentId),
      studentName: s.student.name,
      studentCode: s.student.uniqueCode,
      checkInType: s.checkInType,
      scannedAt: s.scannedAt.toISOString(),
    }))

    return { pending }
  }

  async enqueueScan(dto: EnqueueScanDto) {
    const checkInToken = dto.check_in_token?.trim()
    const uniqueCode = dto.unique_code?.trim()

    if (!checkInToken && !uniqueCode) {
      throw new BadRequestException("Missing QR token or student code.")
    }

    const student = checkInToken
      ? await this.prisma.student.findUnique({ where: { checkInToken } })
      : await this.prisma.student.findFirst({
          where: { uniqueCode: { equals: uniqueCode, mode: "insensitive" } },
        })

    if (!student) {
      throw new NotFoundException("Student not found.")
    }

    if (!student.isTokenActive) {
      throw new ForbiddenException("QR check-in is disabled for this student.")
    }

    if (student.isFrozen) {
      throw new ForbiddenException(
        `${student.name}'s account is frozen. Please contact Admin.`
      )
    }

    if ((student.accountStatus || "").toUpperCase() === "INACTIVE") {
      throw new ForbiddenException(
        `${student.name} is marked Inactive (left school).`
      )
    }

    const today = toLocalDateString()
    const alreadyCheckedIn = await this.prisma.checkIn.findUnique({
      where: { studentId_date: { studentId: student.id, date: today } },
    })

    if (alreadyCheckedIn && !alreadyCheckedIn.deletedAt) {
      throw new ConflictException(`${student.name} is already checked in today.`)
    }

    const existingPending = await this.prisma.pendingScan.findUnique({
      where: { studentId: student.id },
      include: { student: true },
    })

    if (existingPending) {
      return {
        message: `${student.name} is already waiting in Pending.`,
        item: {
          id: existingPending.id,
          studentId: String(existingPending.studentId),
          studentName: existingPending.student.name,
          studentCode: existingPending.student.uniqueCode,
          checkInType: existingPending.checkInType,
          scannedAt: existingPending.scannedAt.toISOString(),
        },
      }
    }

    const created = await this.prisma.pendingScan.create({
      data: {
        studentId: student.id,
        checkInType: checkInToken ? "qr" : "manual",
      },
      include: { student: true },
    })

    const item = {
      id: created.id,
      studentId: String(created.studentId),
      studentName: created.student.name,
      studentCode: created.student.uniqueCode,
      checkInType: created.checkInType,
      scannedAt: created.scannedAt.toISOString(),
    }

    return {
      message: `${item.studentName} sent to Pending Screen`,
      item,
    }
  }

  async removePending(id: string) {
    await this.prisma.pendingScan.deleteMany({ where: { id } })
    return { success: true }
  }

  // ==========================================
  // STATION 2 & 3: COMMIT CHECK-IN & ADMIN ROLL
  // ==========================================
  async commitCheckIn(dto: CommitCheckInDto) {
    const date = dto.date || toLocalDateString()
    const checkInType = dto.checkInType || "manual"

    const student = await this.prisma.student.findUnique({
      where: { id: dto.studentId },
      include: { campus: true },
    })
    if (!student || student.deletedAt) {
      throw new NotFoundException("Student not found.")
    }
    if (student.isFrozen && checkInType !== "medical_leave") {
      throw new ForbiddenException("Cannot check in a frozen student account.")
    }
    if ((student.accountStatus || "").toUpperCase() === "INACTIVE") {
      throw new ForbiddenException("Cannot check in an Inactive student who left school.")
    }

    const existing = await this.prisma.checkIn.findUnique({
      where: { studentId_date: { studentId: dto.studentId, date } },
    })
    if (existing && !existing.deletedAt) {
      throw new ConflictException("Student already has an attendance record for this date.")
    }

    const now = new Date()
    const record = await this.prisma.$transaction(async (tx) => {
      const saved = existing
        ? await tx.checkIn.update({
            where: { id: existing.id },
            data: {
              checkInType,
              campusId: student.campusId,
              timestamp: now,
              deletedAt: null,
            },
            include: { student: true },
          })
        : await tx.checkIn.create({
            data: {
              studentId: dto.studentId,
              date,
              checkInType,
              campusId: student.campusId,
              timestamp: now,
            },
            include: { student: true },
          })

      await tx.pendingScan.deleteMany({
        where: { studentId: dto.studentId },
      })

      if (student.parentId && checkInType !== "medical_leave") {
        const campusLabel = student.campus?.name || "Shwe Padauk"
        const timeLabel = now.toLocaleTimeString("en-US", {
          hour: "2-digit",
          minute: "2-digit",
          timeZone: "Asia/Yangon",
        })
        await tx.notification.create({
          data: {
            type: "GATE_ARRIVAL",
            title: "Student Arrived at Campus",
            body: `${student.name} arrived at ${campusLabel} Campus at ${timeLabel}.`,
            parentId: student.parentId,
            studentId: student.id,
            dataJson: JSON.stringify({
              studentId: student.id,
              studentName: student.name,
              uniqueCode: student.uniqueCode,
              campus: campusLabel,
              date,
              timestamp: now.toISOString(),
            }),
          },
        })
      }

      return saved
    })

    return record
  }

  async getDailyRoll(dateParam?: string) {
    const date = dateParam || toLocalDateString()

    const [students, checkIns] = await Promise.all([
      this.prisma.student.findMany({
        where: { deletedAt: null, accountStatus: { not: "INACTIVE" } },
        omit: { qrCodeData: true },
        orderBy: { uniqueCode: "asc" },
      }),
      this.prisma.checkIn.findMany({
        where: { date, deletedAt: null },
        include: { student: { omit: { qrCodeData: true } } },
        orderBy: { timestamp: "desc" },
      }),
    ])

    const checkInByStudent = new Map(checkIns.map((c) => [c.studentId, c]))

    const roll = students.map((s) => ({
      studentId: s.id,
      uniqueCode: s.uniqueCode,
      name: s.name,
      className: s.className,
      checkInToken: s.checkInToken,
      isFrozen: s.isFrozen,
      checkIn: checkInByStudent.get(s.id) ?? null,
    }))

    return { date, roll, logs: checkIns }
  }

  async deleteCheckIn(id: number) {
    await this.prisma.checkIn.updateMany({
      where: { id, deletedAt: null },
      data: { deletedAt: new Date() },
    })
    return { success: true }
  }

  async bulkDeleteCheckIns(dto: BulkDeleteCheckInsDto) {
    const deleted = await this.prisma.checkIn.updateMany({
      where: { id: { in: dto.ids }, deletedAt: null },
      data: { deletedAt: new Date() },
    })
    return { deletedCount: deleted.count }
  }

  // ==========================================
  // 4:30 PM DAILY HISTORY ARCHIVE
  // ==========================================
  async getArchives() {
    const archives = await this.prisma.dailyArchive.findMany({
      orderBy: { date: "desc" },
    })
    return { archives }
  }

  async createArchive(dto: ArchiveDailyDto) {
    const date = dto.date || toLocalDateString()

    const [students, checkIns] = await Promise.all([
      this.prisma.student.findMany({
        where: { deletedAt: null, accountStatus: { not: "INACTIVE" } },
        orderBy: { uniqueCode: "asc" },
      }),
      this.prisma.checkIn.findMany({ where: { date, deletedAt: null } }),
    ])

    const checkInByStudent = new Map(checkIns.map((c) => [c.studentId, c]))

    let arrivedCount = 0
    let medicalLeaveCount = 0
    let frozenCount = 0
    let missingCount = 0

    const snapshot = students.map((s) => {
      const ci = checkInByStudent.get(s.id)
      let status: "ARRIVED" | "MEDICAL_LEAVE" | "FROZEN" | "MISSING" = "MISSING"

      if (ci?.checkInType === "medical_leave") {
        status = "MEDICAL_LEAVE"
        medicalLeaveCount++
      } else if (ci) {
        status = "ARRIVED"
        arrivedCount++
      } else if (s.isFrozen) {
        status = "FROZEN"
        frozenCount++
      } else {
        status = "MISSING"
        missingCount++
      }

      return {
        studentId: s.id,
        uniqueCode: s.uniqueCode,
        name: s.name,
        className: s.className,
        status,
        checkInType: ci?.checkInType || null,
        timestamp: ci?.timestamp || null,
      }
    })

    const archive = await this.prisma.dailyArchive.upsert({
      where: { date },
      update: {
        savedAt: new Date(),
        totalStudents: students.length,
        arrivedCount,
        medicalLeaveCount,
        frozenCount,
        missingCount,
        snapshotJson: JSON.stringify(snapshot),
      },
      create: {
        date,
        totalStudents: students.length,
        arrivedCount,
        medicalLeaveCount,
        frozenCount,
        missingCount,
        snapshotJson: JSON.stringify(snapshot),
      },
    })

    return { archive }
  }
}
