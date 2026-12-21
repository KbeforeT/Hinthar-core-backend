import { BadRequestException } from "@nestjs/common"
import { schoolMonth } from "./date.util"
import { isDateString, isMonthString, lastDayOfMonth } from "./month.util"

export type TeachingHoursMonthMode = "CALENDAR" | "CUTOFF_26_25"

export interface MonthWindowInput {
  from?: string
  to?: string
  month?: string
  monthMode?: TeachingHoursMonthMode
}

export interface MonthWindow {
  month: string | null
  monthMode: TeachingHoursMonthMode
  from: string
  to: string
}

/**
 * Shwe Padauk payroll cutoff rule:
 * For month YYYY-MM, the cutoff runs from the 26th of the previous month
 * to the 25th of YYYY-MM.
 */
export function computePayrollCutoffWindow(month?: string): {
  month: string
  from: string
  to: string
} {
  const target = month && isMonthString(month) ? month : schoolMonth()
  const [yStr, mStr] = target.split("-")
  const year = Number(yStr)
  const mon = Number(mStr)
  if (!Number.isInteger(year) || !Number.isInteger(mon) || mon < 1 || mon > 12) {
    throw new BadRequestException("month must be YYYY-MM")
  }
  const prevYear = mon === 1 ? year - 1 : year
  const prevMon = mon === 1 ? 12 : mon - 1
  const from = `${prevYear}-${String(prevMon).padStart(2, "0")}-26`
  const to = `${year}-${String(mon).padStart(2, "0")}-25`
  return { month: target, from, to }
}

/**
 * Resolves the reporting window. An explicit from/to pair wins over month.
 * Calendar months are the default because that is what the Payroll screen
 * already uses; the 26th-to-25th cutoff remains available as an option.
 */
export function resolveMonthWindow(input: MonthWindowInput = {}): MonthWindow {
  const from = input.from?.trim()
  const to = input.to?.trim()
  const monthMode = input.monthMode ?? "CALENDAR"

  if (monthMode !== "CALENDAR" && monthMode !== "CUTOFF_26_25") {
    throw new BadRequestException("monthMode must be CALENDAR or CUTOFF_26_25")
  }
  if (Boolean(from) !== Boolean(to)) {
    throw new BadRequestException("from and to must be provided together")
  }
  if (from && to) {
    if (!isDateString(from) || !isDateString(to)) {
      throw new BadRequestException("from and to must be valid YYYY-MM-DD dates")
    }
    if (from > to) {
      throw new BadRequestException("from must be on or before to")
    }
    return { month: null, monthMode, from, to }
  }

  const month = input.month?.trim() || schoolMonth()
  if (!isMonthString(month)) {
    throw new BadRequestException("month must be YYYY-MM")
  }
  if (monthMode === "CUTOFF_26_25") {
    const window = computePayrollCutoffWindow(month)
    return { month, monthMode, from: window.from, to: window.to }
  }
  return { month, monthMode: "CALENDAR", from: `${month}-01`, to: lastDayOfMonth(month) }
}
