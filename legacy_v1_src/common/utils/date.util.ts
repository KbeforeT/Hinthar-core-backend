export const SCHOOL_TIME_ZONE = process.env.TZ?.trim() || "Asia/Yangon"

const ymdFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: SCHOOL_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
})

const timeFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: SCHOOL_TIME_ZONE,
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
})

/** Business calendar date in the school's timezone -> "YYYY-MM-DD" */
export function schoolDate(date = new Date()): string {
  return ymdFormatter.format(date)
}

/** Business calendar month in the school's timezone -> "YYYY-MM" */
export function schoolMonth(date = new Date()): string {
  return schoolDate(date).slice(0, 7)
}

export function toLocalDateString(date = new Date()): string {
  return schoolDate(date)
}

export function getSchoolTimeParts(date = new Date()): {
  date: string
  hour: number
  minute: number
} {
  const parts = timeFormatter.formatToParts(date)
  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? 0) % 24
  const minute = Number(parts.find((p) => p.type === "minute")?.value ?? 0)
  return {
    date: schoolDate(date),
    hour,
    minute,
  }
}
