export const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
]

export function lastDayOfMonth(yyyyMm: string): string {
  const [y, m] = yyyyMm.split("-").map(Number)
  const d = new Date(Date.UTC(y, m, 0))
  return `${y}-${String(m).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`
}

export function isScheduleEffectiveOnDate(
  slot: { effectiveFrom?: string | null; effectiveTo?: string | null; isActive?: boolean },
  dateStr: string
): boolean {
  if (slot.effectiveFrom && slot.effectiveFrom > dateStr) return false
  if (slot.effectiveTo && slot.effectiveTo < dateStr) return false
  if (!slot.effectiveTo && slot.isActive === false) return false
  return true
}

export function formatMonthLabel(yyyyMm: string): string {
  const [y, m] = yyyyMm.split("-").map(Number)
  const name = MONTH_NAMES[(m ?? 1) - 1] ?? yyyyMm
  return `${name} ${y}`
}

export function eachDateBetween(start: string, end: string): Array<{ date: string; isoDay: number }> {
  if (start > end) return []
  const cur = new Date(`${start}T00:00:00Z`)
  const stop = new Date(`${end}T00:00:00Z`)
  const out: Array<{ date: string; isoDay: number }> = []
  let guard = 0
  while (cur <= stop && guard < 1200) {
    guard += 1
    const y = cur.getUTCFullYear()
    const m = String(cur.getUTCMonth() + 1).padStart(2, "0")
    const d = String(cur.getUTCDate()).padStart(2, "0")
    const jsDay = cur.getUTCDay()
    out.push({ date: `${y}-${m}-${d}`, isoDay: jsDay === 0 ? 7 : jsDay })
    cur.setUTCDate(cur.getUTCDate() + 1)
  }
  return out
}

export function enumerateMonths(startDate: string, endDate: string, extraDates: string[] = []): Array<{ value: string; label: string }> {
  const set = new Set<string>()
  const [sy, sm] = startDate.split("-").map(Number)
  const [ey, em] = endDate.split("-").map(Number)
  if (sy && sm && ey && em) {
    let y = sy
    let m = sm
    let guard = 0
    while ((y < ey || (y === ey && m <= em)) && guard < 60) {
      guard += 1
      set.add(`${y}-${String(m).padStart(2, "0")}`)
      m += 1
      if (m > 12) {
        m = 1
        y += 1
      }
    }
  }
  for (const dt of extraDates) {
    if (dt.length >= 7) set.add(dt.slice(0, 7))
  }
  return [...set].sort().map((value) => ({ value, label: formatMonthLabel(value) }))
}

export function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number)
  return h * 60 + m
}

export function formatExactDuration(minutes: number): string {
  const m = Math.max(0, Math.round(minutes))
  const h = Math.floor(m / 60)
  const rem = m % 60
  if (h > 0 && rem > 0) return `${h}h ${rem}m`
  if (h > 0) return `${h}h`
  return `${rem}m`
}

export function statusToScore(status: string): number {
  if (status === "PRESENT" || status === "SUBSTITUTED") return 1
  if (status === "LEAVE" || status === "EXCUSED" || status === "LATE") return 0.5
  return 0
}

export function statusBucket(status: string): "present" | "leave" | "absent" {
  const score = statusToScore(status)
  if (score === 1) return "present"
  if (score === 0.5) return "leave"
  return "absent"
}

export const CORE_CAMPUSES = ["Shwe Padauk", "Shwe Hinthar", "Ywama"] as const

export function normalizeCampus(room?: string | null): string {
  const raw = (room || "").trim()
  const low = raw.toLowerCase()
  if (!low || low.includes("padauk") || low.includes("paduk")) return "Shwe Padauk"
  if (low.includes("hinthar")) return "Shwe Hinthar"
  if (low.includes("ywama")) return "Ywama"
  // Online is a deliveryMode inside a host campus, never a standalone campus.
  if (low.includes("online")) return "Shwe Padauk"
  return raw
}

export type StudentCourseHolder = {
  courseId?: string | null
  courses?: { id: string }[]
  major?: { title?: string | null; courses?: { id: string }[] } | null
}

export function getStudentCourseIds(student: StudentCourseHolder): string[] {
  if (student.courses && student.courses.length > 0) return student.courses.map((c) => c.id)
  if (student.courseId) return [student.courseId]
  if (student.major?.courses?.length) return student.major.courses.map((c) => c.id)
  return []
}

export function studentTakesCourse(student: StudentCourseHolder, courseId: string): boolean {
  return getStudentCourseIds(student).includes(courseId)
}
