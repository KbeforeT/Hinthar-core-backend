import "dotenv/config"
import fs from "fs"
import path from "path"
import crypto from "crypto"
import QRCode from "qrcode"
import { PrismaClient } from "@prisma/client"

const prisma = new PrismaClient()

const DEFAULT_DATA_PATH =
  "C:\\Users\\D3LL\\.gemini\\antigravity\\brain\\c9f2ea77-5763-4834-8e3c-b71d75877882\\scratch\\real-data.json"

type TeacherInput = {
  fullName: string
  specialty: string | null
}

type StudentInput = {
  batch: "K" | "L"
  cohort: string
  name: string
  phone: string | null
  remark: string | null
  status: "ACTIVE" | "INACTIVE"
  subjects: string[]
  majorCode: string
}

type ScheduleInput = {
  teacherName: string
  cohort: string
  dayOfWeek: number
  startTime: string
  endTime: string
  courseTitle: string
  subjectLabel: string
  room: string
  source: string
}

type TimetableHint = {
  teacherName: string
  cohort: string
  dayOfWeek: number
  startTime: string
  endTime: string
  courseTitle: string
  period: number
}

type AttendanceLogInput = {
  sourceRow: number
  date: string
  period: number
  courseTitle: string
  cohort: string
  studentName: string
  status: "PRESENT" | "ABSENT"
}

type RealDataPayload = {
  teachers: TeacherInput[]
  students: StudentInput[]
  schedules: ScheduleInput[]
  kTimetableHints: TimetableHint[]
  attendanceLogs: AttendanceLogInput[]
}

const PERIOD_DEFAULT_TIMES: Record<number, { startTime: string; endTime: string }> = {
  1: { startTime: "08:30", endTime: "10:00" },
  2: { startTime: "10:30", endTime: "12:00" },
  3: { startTime: "13:00", endTime: "14:30" },
  4: { startTime: "14:45", endTime: "16:15" },
  5: { startTime: "14:45", endTime: "16:15" },
}

function makeCourseCode(title: string): string {
  const custom: Record<string, string> = {
    ESL: "ESL",
    EFL: "EFL",
    "English Language B": "ENG-B",
    "Maths A": "MATH-A",
    "Maths B": "MATH-B",
    "FP Maths": "FP-MATH",
    "Further Pure Maths": "FP-MATH-IAL",
    "Pure Maths 2": "P2-IAL",
    "Pure Maths 3": "P3-IAL",
    "Pure Maths 4": "P4-IAL",
    Physics: "PHYS",
    Chemistry: "CHEM",
    Biology: "BIO",
    "Human Biology": "HUM-BIO",
    ICT: "ICT",
    IT: "IT-IAL",
    "Computer Science": "CS",
    Python: "PY",
    "3D": "ART-3D",
    "Fine Arts": "FINE-ART",
    Arts: "ARTS",
    Business: "BUS",
    Accounting: "ACC",
    Commerce: "COMM",
    Economics: "ECON",
    Geography: "GEOG",
    History: "HIST",
    "Global Citizenship": "GC",
    Politics: "POL",
    Psychology: "PSYCH",
    German: "GER",
    "HSK 1": "HSK-1",
    "HSK 2": "HSK-2",
    "Chinese Foundation": "CHN-FND",
    Statistics: "STAT",
    Mechanics: "MECH",
    "Decision Maths": "DEC-MATH",
  }
  if (custom[title]) return custom[title]
  return title
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 16)
}

function makeClassCode(title: string): string {
  return title
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
}

function isoDayOfDate(dateStr: string): number {
  const jsDay = new Date(`${dateStr}T00:00:00Z`).getUTCDay()
  return jsDay === 0 ? 7 : jsDay
}

async function main() {
  const argIdx = process.argv.indexOf("--data")
  const dataPath = path.resolve(
    (argIdx !== -1 && process.argv[argIdx + 1]) || process.env.REAL_DATA_JSON || DEFAULT_DATA_PATH,
  )
  if (!fs.existsSync(dataPath)) {
    throw new Error(`Real data JSON not found at ${dataPath}`)
  }

  const raw = JSON.parse(fs.readFileSync(dataPath, "utf8")) as RealDataPayload
  console.log(`Loaded JSON from ${dataPath}`)

  // Ensure admin StaffUser stays intact
  const staffCount = await prisma.staffUser.count()
  if (staffCount === 0) {
    throw new Error("No StaffUser found! Run `npx tsx prisma/seed.ts` first to keep admin login.")
  }

  console.log("1/7 Clearing test/sample data (preserving StaffUser)...")
  await prisma.$transaction([
    prisma.studentSessionAttendance.deleteMany(),
    prisma.teacherSessionAttendance.deleteMany(),
    prisma.importBatch.deleteMany(),
    prisma.scheduleSession.deleteMany(),
    prisma.classSchedule.deleteMany(),
    prisma.classSubject.deleteMany(),
    prisma.subject.deleteMany(),
    prisma.teacherAttendance.deleteMany(),
    prisma.checkIn.deleteMany(),
    prisma.pendingScan.deleteMany(),
    prisma.dailyArchive.deleteMany(),
    prisma.classEnrollment.deleteMany(),
    prisma.student.deleteMany(),
    prisma.parent.deleteMany(),
    prisma.classGroup.deleteMany(),
    prisma.teacher.deleteMany(),
    prisma.major.deleteMany(),
    prisma.course.deleteMany(),
    prisma.academicLevel.deleteMany(),
    prisma.term.deleteMany(),
    prisma.academicYear.deleteMany(),
  ])
  await prisma.$executeRawUnsafe(
    `SELECT setval(pg_get_serial_sequence('"Student"', 'id'), 1, false)`,
  )

  console.log("2/7 Seeding Academic Years & Terms...")
  const yearK = await prisma.academicYear.create({
    data: {
      label: "2026-2027 (K Batch)",
      batchSeries: "K Series",
      startDate: "2026-06-16",
      endDate: "2027-04-10",
      isCurrent: true,
      terms: {
        create: [
          { name: "Term 1", startDate: "2026-06-16", endDate: "2026-09-25" },
          { name: "Term 2", startDate: "2026-09-28", endDate: "2026-12-31" },
          { name: "Term 3", startDate: "2027-01-05", endDate: "2027-04-10" },
        ],
      },
    },
  })

  const yearL = await prisma.academicYear.create({
    data: {
      label: "2026-2028 (L Batch)",
      batchSeries: "L Series",
      startDate: "2026-11-01",
      endDate: "2028-06-30",
      isCurrent: false,
      terms: {
        create: [
          { name: "Term 1", startDate: "2026-11-01", endDate: "2027-04-30" },
          { name: "Term 2", startDate: "2027-05-01", endDate: "2027-10-31" },
          { name: "Term 3", startDate: "2027-11-01", endDate: "2028-06-30" },
        ],
      },
    },
  })

  const yearH = await prisma.academicYear.create({
    data: {
      label: "2026-2027 (Class H - Year 7/8/9)",
      batchSeries: "H Series",
      startDate: "2026-11-01",
      endDate: "2027-04-30",
      isCurrent: false,
      terms: {
        create: [{ name: "Term 1", startDate: "2026-11-01", endDate: "2027-04-30" }],
      },
    },
  })

  const yearIAL = await prisma.academicYear.create({
    data: {
      label: "2026-2027 (IAL & Language)",
      batchSeries: "IAL Series",
      startDate: "2026-06-16",
      endDate: "2027-06-30",
      isCurrent: false,
      terms: {
        create: [
          { name: "Term 1", startDate: "2026-06-16", endDate: "2026-12-31" },
          { name: "Term 2", startDate: "2027-01-05", endDate: "2027-06-30" },
        ],
      },
    },
  })

  console.log("3/7 Seeding Academic Levels, Courses (Subjects), and Majors...")
  const levelSpecs = [
    { levelCode: "YEAR-7", title: "Year 7", sortOrder: 1, stage: "LOWER_SECONDARY" },
    { levelCode: "YEAR-8", title: "Year 8", sortOrder: 2, stage: "LOWER_SECONDARY" },
    { levelCode: "YEAR-9", title: "Year 9", sortOrder: 3, stage: "LOWER_SECONDARY" },
    { levelCode: "O-LEVEL", title: "O Level (IGCSE)", sortOrder: 4, stage: "IGCSE" },
    { levelCode: "A-LEVEL", title: "A Level (IAL)", sortOrder: 5, stage: "IAL" },
    { levelCode: "LANGUAGE", title: "Language & Foundation", sortOrder: 6, stage: "LANGUAGE" },
  ]
  const levelsByCode = new Map<string, string>()
  for (const spec of levelSpecs) {
    const lvl = await prisma.academicLevel.create({ data: spec })
    levelsByCode.set(spec.levelCode, lvl.id)
  }

  const courseTitles = new Set<string>(["Maths A"])
  for (const st of raw.students) {
    for (const s of st.subjects) courseTitles.add(s)
  }
  for (const sc of raw.schedules) {
    courseTitles.add(sc.courseTitle)
  }

  const courseByTitle = new Map<string, { id: string; courseCode: string; title: string }>()
  for (const title of [...courseTitles].sort()) {
    const courseCode = makeCourseCode(title)
    const course = await prisma.course.create({
      data: {
        courseCode,
        title,
        description: `Hinthar Education — ${title}`,
        status: "ACTIVE",
      },
    })
    courseByTitle.set(title, course)
  }

  const majorDefs: Array<{
    majorCode: string
    title: string
    description: string
    courses: string[]
  }> = [
    {
      majorCode: "MED",
      title: "Medicine",
      description: "Pre-medical IGCSE science pathway (K1 / L1)",
      courses: ["Maths B", "FP Maths", "Physics", "Chemistry", "Biology", "Human Biology", "ESL", "EFL", "German"],
    },
    {
      majorCode: "ARCH",
      title: "Architecture & Civil Engineering",
      description: "Architecture, 3D Design & Civil Engineering pathway (K2A / L2A)",
      courses: ["Maths B", "FP Maths", "Physics", "Chemistry", "3D", "ICT", "ESL", "EFL", "German"],
    },
    {
      majorCode: "ENG",
      title: "Mechanical & Other Engineering",
      description: "Mechanical, Computing & Engineering pathway (K2B / L2B)",
      courses: [
        "Maths B",
        "FP Maths",
        "Physics",
        "Chemistry",
        "ICT",
        "Computer Science",
        "Python",
        "ESL",
        "EFL",
        "English Language B",
        "German",
      ],
    },
    {
      majorCode: "BUS",
      title: "Business & Commerce",
      description: "Business, Accounting, Commerce & Economics stream (K3 / L3)",
      courses: ["Maths B", "Business", "Accounting", "Commerce", "Economics", "ICT", "Global Citizenship", "Arts", "ESL", "EFL", "English Language B", "German"],
    },
    {
      majorCode: "LAW",
      title: "Law & Humanities",
      description: "History, Geography, Global Citizenship, Economics & Fine Arts stream (K3 / L3)",
      courses: ["Maths B", "Economics", "Geography", "History", "Global Citizenship", "Biology", "Fine Arts", "Arts", "ESL", "EFL", "English Language B", "German"],
    },
    {
      majorCode: "IT",
      title: "IT & Computing",
      description: "Software, Computing & IT Engineering stream (K4 / L4)",
      courses: ["Maths B", "FP Maths", "Physics", "ICT", "Computer Science", "Python", "ESL", "EFL", "English Language B", "German"],
    },
    {
      majorCode: "ONLINE",
      title: "IGCSE Online Stream",
      description: "Flexible online IGCSE learners (L Online)",
      courses: ["Maths B", "FP Maths", "Physics", "Chemistry", "Biology", "Human Biology", "ICT", "Computer Science", "Business", "Economics", "Accounting", "ESL", "EFL", "English Language B"],
    },
    {
      majorCode: "IAL",
      title: "International A Level & Language",
      description: "A Level (IAL D/E/F/G) & HSK/Chinese Foundation",
      courses: ["Pure Maths 2", "Pure Maths 3", "Pure Maths 4", "Further Pure Maths", "Physics", "Chemistry", "Biology", "Statistics", "Mechanics", "Decision Maths", "IT", "Computer Science", "Business", "Economics", "Accounting", "History", "Geography", "Politics", "Psychology", "German", "HSK 1", "HSK 2", "Chinese Foundation"],
    },
  ]

  const majorByCode = new Map<string, string>()
  for (const m of majorDefs) {
    const courseIds = m.courses
      .map((t) => courseByTitle.get(t)?.id)
      .filter((id): id is string => Boolean(id))
    const major = await prisma.major.create({
      data: {
        majorCode: m.majorCode,
        title: m.title,
        description: m.description,
        courses: { connect: courseIds.map((id) => ({ id })) },
      },
    })
    majorByCode.set(m.majorCode, major.id)
  }

  console.log("4/7 Seeding Cohorts (ClassGroups) & 41 Real Teachers...")
  const cohortSet = new Set<string>([
    "K1",
    "K2A",
    "K2B",
    "K3",
    "K4",
    "L1",
    "L2A",
    "L2B",
    "L3",
    "L4",
    "L Online",
    "Class H",
    "IAL D",
    "IAL E",
    "IAL F",
    "IAL G",
    "HSK 1 (Online)",
    "HSK 2 (Online)",
    "Chinese Foundation",
    "O Level J Batch",
  ])
  for (const st of raw.students) cohortSet.add(st.cohort)
  for (const sc of raw.schedules) cohortSet.add(sc.cohort)

  const cohortByTitle = new Map<string, { id: string; title: string; academicYearLabel: string; levelId: string }>()
  for (const title of [...cohortSet].sort()) {
    let academicYearId = yearIAL.id
    let academicYearLabel = yearIAL.label
    let levelId = levelsByCode.get("A-LEVEL")!

    if (title.startsWith("K")) {
      academicYearId = yearK.id
      academicYearLabel = yearK.label
      levelId = levelsByCode.get("O-LEVEL")!
    } else if (title.startsWith("L")) {
      academicYearId = yearL.id
      academicYearLabel = yearL.label
      levelId = levelsByCode.get("O-LEVEL")!
    } else if (title === "O Level J Batch") {
      academicYearId = yearK.id
      academicYearLabel = yearK.label
      levelId = levelsByCode.get("O-LEVEL")!
    } else if (title === "Class H") {
      academicYearId = yearH.id
      academicYearLabel = yearH.label
      levelId = levelsByCode.get("YEAR-7")!
    } else if (title.includes("HSK") || title.includes("Chinese")) {
      academicYearId = yearIAL.id
      academicYearLabel = yearIAL.label
      levelId = levelsByCode.get("LANGUAGE")!
    }

    const cls = await prisma.classGroup.create({
      data: {
        classCode: makeClassCode(title),
        title,
        room: title.toLowerCase().includes("online") ? "Online" : "Shwe Padauk Campus",
        status: "ACTIVE",
        levelId,
        academicYearId,
      },
    })
    cohortByTitle.set(title, { id: cls.id, title: cls.title, academicYearLabel, levelId })
  }

  const teacherByName = new Map<string, { id: string; fullName: string }>()
  let tIdx = 0
  for (const t of raw.teachers) {
    tIdx += 1
    const teacherCode = `TCH-${String(tIdx).padStart(3, "0")}`
    const created = await prisma.teacher.create({
      data: {
        teacherCode,
        fullName: t.fullName,
        name: t.fullName,
        specialty: t.specialty,
        hourlyRate: null,
        status: "ACTIVE",
      },
    })
    teacherByName.set(t.fullName, created)
  }

  console.log("5/7 Seeding 161 Real Students (with Subject Enrollments & QR tokens)...")
  const studentByCohortAndName = new Map<string, { id: number; name: string }>()
  const studentByNameOnly = new Map<string, { id: number; name: string }>()
  let kCounter = 0
  let lCounter = 0

  for (const st of raw.students) {
    const uniqueCode =
      st.batch === "K"
        ? `HTK-${String(++kCounter).padStart(3, "0")}`
        : `HTL-${String(++lCounter).padStart(3, "0")}`
    const cohort = cohortByTitle.get(st.cohort)!
    const majorId = majorByCode.get(st.majorCode) ?? majorByCode.get("ONLINE")!
    const courseIds = st.subjects
      .map((s) => courseByTitle.get(s)?.id)
      .filter((id): id is string => Boolean(id))

    const checkInToken = `tok_${uniqueCode.toLowerCase()}_${crypto.randomBytes(4).toString("hex")}`
    const qrCodeData = await QRCode.toDataURL(checkInToken, {
      width: 320,
      margin: 2,
      color: { dark: "#09090b", light: "#ffffff" },
    })

    const isInactive = st.status === "INACTIVE"
    const created = await prisma.student.create({
      data: {
        uniqueCode,
        name: st.name,
        phone: st.phone,
        academicYear: cohort.academicYearLabel,
        levelId: cohort.levelId,
        majorId,
        className: cohort.title,
        checkInToken,
        qrCodeData,
        isTokenActive: !isInactive,
        isFrozen: isInactive,
        accountStatus: st.status,
        courseId: courseIds[0] ?? null,
        courses: courseIds.length ? { connect: courseIds.map((id) => ({ id })) } : undefined,
      },
    })

    await prisma.classEnrollment.create({
      data: {
        studentId: created.id,
        classId: cohort.id,
        status: isInactive ? "INACTIVE" : "ENROLLED",
      },
    })

    studentByCohortAndName.set(`${st.cohort}::${st.name.toLowerCase()}`, created)
    studentByNameOnly.set(st.name.toLowerCase(), created)
  }

  console.log("6/7 Seeding Weekly ClassSchedules & linking Cohort Courses...")
  type CreatedSchedule = {
    id: string
    classId: string
    cohort: string
    courseId: string
    courseTitle: string
    dayOfWeek: number
    startTime: string
    endTime: string
    teacherId: string | null
  }
  const createdSchedules: CreatedSchedule[] = []
  const classCourseMap = new Map<string, Set<string>>()

  for (const sc of raw.schedules) {
    const cohort = cohortByTitle.get(sc.cohort)
    const course = courseByTitle.get(sc.courseTitle)
    const teacher = teacherByName.get(sc.teacherName)
    if (!cohort || !course) continue

    const created = await prisma.classSchedule.create({
      data: {
        classId: cohort.id,
        teacherId: teacher?.id ?? null,
        dayOfWeek: sc.dayOfWeek,
        startTime: sc.startTime,
        endTime: sc.endTime,
        room: sc.room,
        subject: course.title,
        courseId: course.id,
      },
    })
    createdSchedules.push({
      id: created.id,
      classId: cohort.id,
      cohort: sc.cohort,
      courseId: course.id,
      courseTitle: course.title,
      dayOfWeek: sc.dayOfWeek,
      startTime: sc.startTime,
      endTime: sc.endTime,
      teacherId: teacher?.id ?? null,
    })

    const cset = classCourseMap.get(cohort.id) ?? new Set<string>()
    cset.add(course.id)
    classCourseMap.set(cohort.id, cset)
  }

  for (const [classId, cIds] of classCourseMap) {
    await prisma.classGroup.update({
      where: { id: classId },
      data: {
        courses: { connect: [...cIds].map((id) => ({ id })) },
      },
    })
  }

  console.log("7/7 Importing Historical K-Batch Attendance Log (6,590 rows)...")
  const importBatch = await prisma.importBatch.create({
    data: {
      type: "STUDENT_ATTENDANCE",
      fileName: "IG_K_Attendance.xlsx",
      importedBy: "seed-real",
    },
  })

  // Group log entries by (date, cohort, courseTitle, period)
  const sessionGroups = new Map<string, AttendanceLogInput[]>()
  for (const row of raw.attendanceLogs) {
    const key = `${row.date}|${row.cohort}|${row.courseTitle}|${row.period}`
    const list = sessionGroups.get(key)
    if (list) list.push(row)
    else sessionGroups.set(key, [row])
  }

  // Sort keys chronologically by date then period so multi-period sessions same-day map cleanly
  const sortedGroupKeys = [...sessionGroups.keys()].sort((a, b) => {
    const [da, ca, sa, pa] = a.split("|")
    const [db, cb, sb, pb] = b.split("|")
    if (da !== db) return da.localeCompare(db)
    if (ca !== cb) return ca.localeCompare(cb)
    if (sa !== sb) return sa.localeCompare(sb)
    return Number(pa) - Number(pb)
  })

  const hintsByKey = new Map<string, TimetableHint>()
  for (const h of raw.kTimetableHints) {
    hintsByKey.set(`${h.cohort}|${h.dayOfWeek}|${h.courseTitle}|${h.period}`, h)
  }

  // Track which scheduleId has already been assigned to a given date to respect @@unique([scheduleId, date])
  const usedSchedulesByDate = new Map<string, Set<string>>()
  let createdSessionsCount = 0
  const attendanceInserts: Array<{
    sessionId: string
    studentId: number
    status: string
    source: string
    importBatchId: string
    sourceRow: number
  }> = []
  let unresolvedStudents = 0

  for (const gKey of sortedGroupKeys) {
    const [date, cohort, courseTitle, periodStr] = gKey.split("|")
    const period = Number(periodStr)
    const rows = sessionGroups.get(gKey)!
    const isoDay = isoDayOfDate(date)
    const usedSet = usedSchedulesByDate.get(date) ?? new Set<string>()
    usedSchedulesByDate.set(date, usedSet)

    const hint = hintsByKey.get(`${cohort}|${isoDay}|${courseTitle}|${period}`)
    const candidatesSameDay = createdSchedules
      .filter(
        (s) =>
          s.cohort === cohort &&
          s.courseTitle === courseTitle &&
          s.dayOfWeek === isoDay &&
          !usedSet.has(s.id),
      )
      .sort((a, b) => a.startTime.localeCompare(b.startTime))

    let chosen: CreatedSchedule | undefined
    if (hint) {
      chosen = candidatesSameDay.find((c) => c.startTime === hint.startTime) ?? candidatesSameDay[0]
    } else {
      chosen = candidatesSameDay[0]
    }

    // Rescheduled historical session (e.g. June/Sept Biology moved from Mon to Wed): reuse unused slot of same cohort+course on that date
    if (!chosen) {
      const anyUnusedForCourse = createdSchedules
        .filter((s) => s.cohort === cohort && s.courseTitle === courseTitle && !usedSet.has(s.id))
        .sort((a, b) => a.dayOfWeek - b.dayOfWeek || a.startTime.localeCompare(b.startTime))
      chosen = anyUnusedForCourse[0]
    }

    if (!chosen) {
      // Fallback: create a weekly slot if even all cohort+course slots were exhausted on this date
      const cohObj = cohortByTitle.get(cohort)!
      const crsObj = courseByTitle.get(courseTitle)!
      const defTimes = PERIOD_DEFAULT_TIMES[period] ?? { startTime: "08:30", endTime: "10:00" }
      const extra = await prisma.classSchedule.create({
        data: {
          classId: cohObj.id,
          dayOfWeek: isoDay,
          startTime: defTimes.startTime,
          endTime: defTimes.endTime,
          room: "Shwe Padauk Campus",
          subject: crsObj.title,
          courseId: crsObj.id,
        },
      })
      chosen = {
        id: extra.id,
        classId: cohObj.id,
        cohort,
        courseId: crsObj.id,
        courseTitle: crsObj.title,
        dayOfWeek: isoDay,
        startTime: extra.startTime,
        endTime: extra.endTime,
        teacherId: null,
      }
      createdSchedules.push(chosen)
    }

    usedSet.add(chosen.id)
    const times = hint ?? PERIOD_DEFAULT_TIMES[period] ?? chosen

    const session = await prisma.scheduleSession.create({
      data: {
        scheduleId: chosen.id,
        date,
        startTime: chosen.dayOfWeek === isoDay ? chosen.startTime : times.startTime,
        endTime: chosen.dayOfWeek === isoDay ? chosen.endTime : times.endTime,
        teacherId: chosen.teacherId,
        status: "COMPLETED",
      },
    })
    createdSessionsCount += 1

    for (const r of rows) {
      const student =
        studentByCohortAndName.get(`${r.cohort}::${r.studentName.toLowerCase()}`) ??
        studentByNameOnly.get(r.studentName.toLowerCase())
      if (!student) {
        unresolvedStudents += 1
        continue
      }
      attendanceInserts.push({
        sessionId: session.id,
        studentId: student.id,
        status: r.status,
        source: "IMPORT",
        importBatchId: importBatch.id,
        sourceRow: r.sourceRow,
      })
    }
  }

  // Batch insert StudentSessionAttendance in chunks of 1000
  for (let i = 0; i < attendanceInserts.length; i += 1000) {
    const chunk = attendanceInserts.slice(i, i + 1000)
    await prisma.studentSessionAttendance.createMany({
      data: chunk,
      skipDuplicates: true,
    })
  }

  await prisma.importBatch.update({
    where: { id: importBatch.id },
    data: {
      rowCount: attendanceInserts.length,
      errorCount: unresolvedStudents,
    },
  })

  console.log("Real seed completed successfully:")
  console.log(`  Academic Years: 4 (K Batch, L Batch, Class H, IAL & Language)`)
  console.log(`  Levels: ${levelSpecs.length}`)
  console.log(`  Courses (Subjects): ${courseByTitle.size}`)
  console.log(`  Majors: ${majorByCode.size}`)
  console.log(`  Cohorts (ClassGroups): ${cohortByTitle.size}`)
  console.log(`  Teachers: ${teacherByName.size}`)
  console.log(`  Students: ${raw.students.length} (K=${kCounter}, L=${lCounter})`)
  console.log(`  Weekly ClassSchedules: ${createdSchedules.length}`)
  console.log(`  Imported ScheduleSessions: ${createdSessionsCount}`)
  console.log(`  Imported StudentSessionAttendance rows: ${attendanceInserts.length} (errors: ${unresolvedStudents})`)
}

main()
  .catch((e) => {
    console.error("Seed failed:", e)
    process.exit(1)
  })
  .finally(() => prisma.$disconnect())
