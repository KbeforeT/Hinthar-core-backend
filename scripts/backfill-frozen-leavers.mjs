// Backfill Phase 0 of docs/record-and-seal-design.md.
//
// Existing frozen students predate StudentEnrollment.leftAt. This script estimates
// their last active day from real activity (last check-in, last attendance, then
// updatedAt), writes it onto the per-year enrollment, and flags it as estimated so
// staff can correct it on the student page.
//
// Dry run by default. Apply with:  node scripts/backfill-frozen-leavers.mjs --apply

import { PrismaClient } from "@prisma/client"

const APPLY = process.argv.includes("--apply")
const TZ = process.env.TZ?.trim() || "Asia/Yangon"

const ymd = new Intl.DateTimeFormat("en-CA", {
  timeZone: TZ,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
})

function toDateOnly(value) {
  if (!value) return null
  if (typeof value === "string") return value.slice(0, 10)
  return ymd.format(value)
}

function maxDate(values) {
  return values.filter(Boolean).sort().at(-1) ?? null
}

const prisma = new PrismaClient()

try {
  const students = await prisma.student.findMany({
    where: { isFrozen: true, deletedAt: null, academicYearId: { not: null } },
    select: {
      id: true,
      uniqueCode: true,
      name: true,
      academicYearId: true,
      campusId: true,
      levelId: true,
      majorId: true,
      className: true,
      updatedAt: true,
      checkIns: {
        where: { deletedAt: null },
        select: { date: true },
        orderBy: { date: "desc" },
        take: 1,
      },
      studentSessionAttendances: {
        where: { deletedAt: null },
        select: { session: { select: { date: true } } },
        orderBy: { session: { date: "desc" } },
        take: 1,
      },
    },
    orderBy: { uniqueCode: "asc" },
  })

  const yearIds = [...new Set(students.map((s) => s.academicYearId).filter(Boolean))]
  const years = await prisma.academicYear.findMany({
    where: { id: { in: yearIds } },
    select: { id: true, label: true, startDate: true, endDate: true, isClosed: true },
  })
  const yearById = new Map(years.map((y) => [y.id, y]))

  const plan = []
  for (const student of students) {
    const year = yearById.get(student.academicYearId)
    if (!year) continue

    const lastCheckIn = toDateOnly(student.checkIns[0]?.date)
    const lastAttendance = toDateOnly(student.studentSessionAttendances[0]?.session?.date)
    const lastUpdated = toDateOnly(student.updatedAt)

    let estimated = maxDate([lastCheckIn, lastAttendance, lastUpdated])
    const source = lastAttendance === estimated
      ? "attendance"
      : lastCheckIn === estimated
        ? "check-in"
        : "updatedAt"

    // Clamp into the academic year so the record stays inside its own period.
    if (!estimated || estimated < year.startDate) estimated = year.startDate
    if (estimated > year.endDate) estimated = year.endDate

    plan.push({ student, year, estimated, source })
  }

  if (plan.length === 0) {
    console.log("No frozen students need a leave-date backfill.")
  } else {
    console.log(
      `${APPLY ? "APPLYING" : "DRY RUN"} - ${plan.length} frozen student(s) in ${TZ}\n`,
    )
    console.log("code".padEnd(12), "name".padEnd(24), "year".padEnd(12), "leftAt".padEnd(12), "source")
    for (const row of plan) {
      console.log(
        row.student.uniqueCode.padEnd(12),
        (row.student.name || "").slice(0, 23).padEnd(24),
        row.year.label.padEnd(12),
        row.estimated.padEnd(12),
        row.source,
      )
    }
  }

  if (!APPLY) {
    console.log("\nDry run only. Re-run with --apply to write these estimates.")
  } else {
    let updated = 0
    for (const { student, year, estimated } of plan) {
      await prisma.studentEnrollment.upsert({
        where: {
          studentId_academicYearId: {
            studentId: student.id,
            academicYearId: student.academicYearId,
          },
        },
        update: {
          status: "FROZEN",
          leftAt: estimated,
          leftReason: "(not recorded)",
          leftRecordedBy: "migration",
          leftDateEstimated: true,
          deletedAt: null,
        },
        create: {
          studentId: student.id,
          academicYearId: student.academicYearId,
          campusId: student.campusId,
          levelId: student.levelId,
          majorId: student.majorId,
          className: student.className,
          status: "FROZEN",
          leftAt: estimated,
          leftReason: "(not recorded)",
          leftRecordedBy: "migration",
          leftDateEstimated: true,
        },
      })
      updated++
    }
    console.log(`\nUpdated ${updated} enrollment row(s). Staff can correct each date on the student page.`)
  }
} finally {
  await prisma.$disconnect()
}
