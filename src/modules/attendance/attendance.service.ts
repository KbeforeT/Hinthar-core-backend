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
import { toLocalDateString } from "../../common/utils/date.util"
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
    const now = new Date()
    const hour = now.getHours()
    const minute = now.getMinutes()
    if (hour < 16 || (hour === 16 && minute < 30)) return

    const today = toLocalDateString(now)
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

    const today = toLocalDateString()
    const alreadyCheckedIn = await this.prisma.checkIn.findUnique({
      where: { studentId_date: { studentId: student.id, date: today } },
    })

    if (alreadyCheckedIn) {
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
    })
    if (!student) {
      throw new NotFoundException("Student not found.")
    }
    if (student.isFrozen && checkInType !== "medical_leave") {
      throw new ForbiddenException("Cannot check in a frozen student account.")
    }

    try {
      const record = await this.prisma.checkIn.create({
        data: {
          studentId: dto.studentId,
          date,
          checkInType,
        },
        include: { student: true },
      })

      // Automatically clean up pending queue entry if present
      await this.prisma.pendingScan.deleteMany({
        where: { studentId: dto.studentId },
      })

      return record
    } catch {
      throw new ConflictException(
        "Student already has an attendance record for this date."
      )
    }
  }

  async getDailyRoll(dateParam?: string) {
    const date = dateParam || toLocalDateString()

    const [students, checkIns] = await Promise.all([
      this.prisma.student.findMany({
        omit: { qrCodeData: true },
        orderBy: { uniqueCode: "asc" },
      }),
      this.prisma.checkIn.findMany({
        where: { date },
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
    await this.prisma.checkIn.deleteMany({ where: { id } })
    return { success: true }
  }

  async bulkDeleteCheckIns(dto: BulkDeleteCheckInsDto) {
    const deleted = await this.prisma.checkIn.deleteMany({
      where: { id: { in: dto.ids } },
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
        where: { deletedAt: null },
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
