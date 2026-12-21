import { randomBytes } from "node:crypto"
import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common"
import { assertCampusAccess, resolveCreateCampusId, type RequestScope } from "../common/guards/scope.guard"
import { toLocalDateString } from "../common/utils/date.util"
import { PrismaService } from "../prisma/prisma.service"

/**
 * Returns the exact UTC [start, end) instant range for a Yangon (+06:30) calendar month YYYY-MM.
 */
export function yangonMonthUtcRange(month: string): { start: Date; end: Date } {
  const [yStr, mStr] = month.split("-")
  const year = Number(yStr)
  const mon = Number(mStr)
  const nextYear = mon === 12 ? year + 1 : year
  const nextMon = mon === 12 ? 1 : mon + 1
  const nextMonth = `${nextYear}-${String(nextMon).padStart(2, "0")}`
  return {
    start: new Date(`${month}-01T00:00:00+06:30`),
    end: new Date(`${nextMonth}-01T00:00:00+06:30`),
  }
}

@Injectable()
export class FinanceService {
  constructor(private readonly prisma: PrismaService) {}

  listFeeStructures(campusId?: string) {
    return this.prisma.feeStructure.findMany({
      where: {
        deletedAt: null,
        ...(campusId ? { OR: [{ campusId }, { campusId: null }] } : {}),
      },
      include: { campus: true, academicYear: true, level: true },
      orderBy: { createdAt: "desc" },
    })
  }

  createFeeStructure(
    dto: {
      title: string
      amountMmk: number
      frequency?: string
      campusId?: string
      academicYearId?: string
      levelId?: string
    },
    scope?: RequestScope,
  ) {
    if (!dto.title?.trim()) throw new BadRequestException("Fee title is required.")
    const amountMmk = Math.round(Number(dto.amountMmk || 0))
    if (amountMmk <= 0) throw new BadRequestException("Amount (MMK) must be positive.")

    return this.prisma.feeStructure.create({
      data: {
        title: dto.title.trim(),
        amountMmk,
        frequency: dto.frequency?.trim() || "MONTHLY",
        campusId: resolveCreateCampusId(scope, dto.campusId),
        academicYearId: dto.academicYearId?.trim() || null,
        levelId: dto.levelId?.trim() || null,
      },
      include: { campus: true, academicYear: true, level: true },
    })
  }

  async deleteFeeStructure(id: string, scope?: RequestScope) {
    const existing = await this.prisma.feeStructure.findUnique({ where: { id } })
    if (!existing || existing.deletedAt) throw new NotFoundException("Fee structure not found.")
    assertCampusAccess(scope, existing.campusId)
    return this.prisma.feeStructure.update({
      where: { id },
      data: { deletedAt: new Date() },
    })
  }

  listInvoices(filters: { campusId?: string; status?: string; studentId?: number }) {
    const where: Record<string, any> = { deletedAt: null }
    if (filters.campusId) where.campusId = filters.campusId
    if (filters.status) where.status = filters.status
    if (filters.studentId) where.studentId = filters.studentId

    return this.prisma.studentInvoice.findMany({
      where,
      include: {
        student: { select: { id: true, uniqueCode: true, name: true, className: true } },
        campus: true,
        academicYear: true,
        payments: { orderBy: { paidAt: "desc" } },
      },
      orderBy: { createdAt: "desc" },
    })
  }

  async createInvoice(
    dto: {
      studentId: number
      title: string
      totalMmk: number
      campusId?: string
      academicYearId?: string
      dueDate?: string
      notes?: string
    },
    scope?: RequestScope,
  ) {
    const student = await this.prisma.student.findUnique({ where: { id: Number(dto.studentId) } })
    if (!student || student.deletedAt) throw new NotFoundException("Student not found.")
    if ((student.accountStatus || "").toUpperCase() === "INACTIVE") {
      throw new BadRequestException("Cannot create new invoices for an Inactive student (left school).")
    }
    assertCampusAccess(scope, student.campusId)

    const totalMmk = Math.round(Number(dto.totalMmk || 0))
    if (totalMmk <= 0) throw new BadRequestException("Invoice total (MMK) must be positive.")

    const ym = toLocalDateString().slice(0, 7).replace("-", "")
    const suffix = randomBytes(4).toString("hex").toUpperCase()
    const invoiceNo = `INV-${ym}-${suffix}`
    const effectiveCampusId = resolveCreateCampusId(scope, dto.campusId || student.campusId)

    return this.prisma.studentInvoice.create({
      data: {
        invoiceNo,
        studentId: student.id,
        campusId: effectiveCampusId,
        academicYearId: dto.academicYearId?.trim() || student.academicYearId || null,
        title: dto.title.trim(),
        totalMmk,
        paidMmk: 0,
        dueDate: dto.dueDate?.trim() || null,
        status: "UNPAID",
        notes: dto.notes?.trim() || null,
      },
      include: {
        student: { select: { id: true, uniqueCode: true, name: true, className: true } },
        campus: true,
        academicYear: true,
        payments: true,
      },
    })
  }

  async recordPayment(
    invoiceId: string,
    dto: { amountMmk: number; method?: string; reference?: string; note?: string },
    recordedBy?: string | null,
    scope?: RequestScope,
  ) {
    const amountMmk = Math.round(Number(dto.amountMmk || 0))
    if (amountMmk <= 0) throw new BadRequestException("Payment amount (MMK) must be positive.")

    return this.prisma.$transaction(async (tx) => {
      const inv = await tx.studentInvoice.findUnique({ where: { id: invoiceId } })
      if (!inv || inv.deletedAt) throw new NotFoundException("Invoice not found.")
      assertCampusAccess(scope, inv.campusId)
      if (inv.status === "VOID") throw new BadRequestException("Cannot record payment on a VOID invoice.")

      await tx.invoicePayment.create({
        data: {
          invoiceId: inv.id,
          amountMmk,
          method: dto.method?.trim() || "CASH",
          reference: dto.reference?.trim() || null,
          note: dto.note?.trim() || null,
          recordedBy: recordedBy || null,
        },
      })

      const agg = await tx.invoicePayment.aggregate({
        where: { invoiceId: inv.id },
        _sum: { amountMmk: true },
      })
      const paidMmk = Math.max(0, agg._sum.amountMmk || 0)
      const status =
        paidMmk >= inv.totalMmk ? "PAID" : paidMmk > 0 ? "PARTIAL" : "UNPAID"

      return tx.studentInvoice.update({
        where: { id: inv.id },
        data: { paidMmk, status },
        include: {
          student: { select: { id: true, uniqueCode: true, name: true, className: true } },
          campus: true,
          academicYear: true,
          payments: { orderBy: { paidAt: "desc" } },
        },
      })
    })
  }

  listExpenses(filters: { month?: string; campusId?: string }) {
    const where: Record<string, any> = { deletedAt: null }
    if (filters.month) where.month = filters.month
    if (filters.campusId) where.campusId = filters.campusId

    return this.prisma.schoolExpense.findMany({
      where,
      include: { campus: true },
      orderBy: [{ spentAt: "desc" }, { createdAt: "desc" }],
    })
  }

  createExpense(
    dto: {
      month?: string
      campusId?: string
      category?: string
      title: string
      amountMmk: number
      note?: string
      spentAt?: string
    },
    recordedBy?: string | null,
    scope?: RequestScope,
  ) {
    if (!dto.title?.trim()) throw new BadRequestException("Expense title is required.")
    const amountMmk = Math.round(Number(dto.amountMmk || 0))
    if (amountMmk <= 0) throw new BadRequestException("Expense amount (MMK) must be positive.")
    const spentAt = dto.spentAt?.trim() || toLocalDateString()
    const month = dto.month?.trim() || spentAt.slice(0, 7)

    return this.prisma.schoolExpense.create({
      data: {
        month,
        campusId: resolveCreateCampusId(scope, dto.campusId),
        category: dto.category?.trim() || "OPERATIONS",
        title: dto.title.trim(),
        amountMmk,
        note: dto.note?.trim() || null,
        spentAt,
        recordedBy: recordedBy || null,
      },
      include: { campus: true },
    })
  }

  async deleteExpense(id: string, scope?: RequestScope) {
    const existing = await this.prisma.schoolExpense.findUnique({ where: { id } })
    if (!existing || existing.deletedAt) throw new NotFoundException("Expense not found.")
    assertCampusAccess(scope, existing.campusId)
    return this.prisma.schoolExpense.update({
      where: { id },
      data: { deletedAt: new Date() },
    })
  }

  listPayrollLocks(month?: string, campusId?: string) {
    const where: Record<string, any> = {}
    if (month) where.month = month
    if (campusId) where.campusId = campusId
    return this.prisma.payrollLock.findMany({
      where: Object.keys(where).length ? where : undefined,
      include: { campus: true },
      orderBy: [{ month: "desc" }, { lockedAt: "desc" }],
    })
  }

  async lockPayroll(
    dto: { month: string; campusId?: string | null; totalMmk: number; note?: string },
    lockedBy?: string | null,
    scope?: RequestScope,
  ) {
    if (!/^\d{4}-\d{2}$/.test(dto.month || "")) {
      throw new BadRequestException("Month must be YYYY-MM.")
    }
    const campusId = resolveCreateCampusId(scope, dto.campusId)
    const existing = await this.prisma.payrollLock.findFirst({
      where: { month: dto.month, campusId },
    })
    if (existing) {
      return this.prisma.payrollLock.update({
        where: { id: existing.id },
        data: {
          totalMmk: Math.round(Number(dto.totalMmk || 0)),
          isLocked: true,
          lockedBy: lockedBy || null,
          lockedAt: new Date(),
          note: dto.note?.trim() || existing.note,
        },
        include: { campus: true },
      })
    }
    return this.prisma.payrollLock.create({
      data: {
        month: dto.month,
        campusId,
        totalMmk: Math.round(Number(dto.totalMmk || 0)),
        lockedBy: lockedBy || null,
        note: dto.note?.trim() || null,
        isLocked: true,
      },
      include: { campus: true },
    })
  }

  async getMonthlySummary(month: string, campusId?: string) {
    const { start, end } = yangonMonthUtcRange(month)

    const [invoices, allOpenInvoices, payments, expenses, payrollLocks] = await Promise.all([
      this.prisma.studentInvoice.findMany({
        where: {
          deletedAt: null,
          createdAt: { gte: start, lt: end },
          ...(campusId ? { campusId } : {}),
        },
        select: { totalMmk: true, paidMmk: true, status: true },
      }),
      this.prisma.studentInvoice.findMany({
        where: {
          deletedAt: null,
          ...(campusId ? { campusId } : {}),
        },
        select: { totalMmk: true, paidMmk: true },
      }),
      this.prisma.invoicePayment.findMany({
        where: {
          paidAt: { gte: start, lt: end },
          invoice: campusId ? { campusId, deletedAt: null } : { deletedAt: null },
        },
        select: { amountMmk: true },
      }),
      this.prisma.schoolExpense.findMany({
        where: {
          deletedAt: null,
          month,
          ...(campusId ? { campusId } : {}),
        },
        select: { amountMmk: true },
      }),
      this.prisma.payrollLock.findMany({
        where: {
          month,
          ...(campusId ? { campusId } : {}),
        },
        include: { campus: true },
      }),
    ])

    const totalCollectedMmk = payments.reduce((s, p) => s + p.amountMmk, 0)
    const totalExpensesMmk = expenses.reduce((s, e) => s + e.amountMmk, 0)
    const lockedPayrollMmk = payrollLocks.reduce((s, l) => s + l.totalMmk, 0)
    const outstandingMmk = invoices.reduce(
      (s, i) => s + Math.max(0, i.totalMmk - i.paidMmk),
      0,
    )
    const allTimeOutstandingMmk = allOpenInvoices.reduce(
      (s, i) => s + Math.max(0, i.totalMmk - i.paidMmk),
      0,
    )

    return {
      month,
      campusId: campusId || null,
      totalCollectedMmk,
      totalExpensesMmk,
      lockedPayrollMmk,
      outstandingMmk,
      allTimeOutstandingMmk,
      netMmk: totalCollectedMmk - totalExpensesMmk - lockedPayrollMmk,
      payrollLocks,
    }
  }
}
