import { PrismaClient } from "@prisma/client"
import { randomUUID } from "crypto"
import * as QRCode from "qrcode"

const prisma = new PrismaClient()

// Deterministic seeded RNG so re-running produces the same random assignment.
function makeRng(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function shuffle<T>(items: T[], rng: () => number): T[] {
  const copy = [...items]
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[copy[i], copy[j]] = [copy[j], copy[i]]
  }
  return copy
}

const MAJORS = [
  { majorCode: "MAJ-SCI", title: "Science", description: "Natural science specialization" },
  { majorCode: "MAJ-ART", title: "Arts", description: "Humanities and arts specialization" },
  { majorCode: "MAJ-COM", title: "Commerce", description: "Business and commerce specialization" },
  { majorCode: "MAJ-TEC", title: "Technology", description: "Computing and technology specialization" },
  { majorCode: "MAJ-HUM", title: "Humanities", description: "Social sciences and humanities specialization" },
]

const SUBJECTS = [
  { courseCode: "SUB-MATH", title: "Mathematics" },
  { courseCode: "SUB-PHYS", title: "Physics" },
  { courseCode: "SUB-CHEM", title: "Chemistry" },
  { courseCode: "SUB-BIO", title: "Biology" },
  { courseCode: "SUB-ENG", title: "English" },
  { courseCode: "SUB-HIST", title: "History" },
  { courseCode: "SUB-GEO", title: "Geography" },
  { courseCode: "SUB-CS", title: "Computer Science" },
  { courseCode: "SUB-ECON", title: "Economics" },
  { courseCode: "SUB-ART", title: "Art" },
]

async function main() {
  const rng = makeRng(20261130)

  // 1. Create 10 subjects (courses).
  const courseIdsByCode = new Map<string, string>()
  for (const subject of SUBJECTS) {
    const saved = await prisma.course.upsert({
      where: { courseCode: subject.courseCode },
      update: { title: subject.title },
      create: { courseCode: subject.courseCode, title: subject.title },
    })
    courseIdsByCode.set(subject.courseCode, saved.id)
  }

  const courseIds = [...courseIdsByCode.values()]

  // 2. Randomly distribute the 10 subjects across the 5 majors (2 per major).
  const shuffledCourseIds = shuffle(courseIds, rng)
  const majorCourseGroups: string[][] = []
  for (let i = 0; i < MAJORS.length; i++) {
    majorCourseGroups.push(shuffledCourseIds.slice(i * 2, i * 2 + 2))
  }

  // 3. Create 5 majors and link their randomly assigned subjects.
  const majorRecords: { id: string; majorCode: string; title: string; courseIds: string[] }[] = []
  for (let i = 0; i < MAJORS.length; i++) {
    const major = MAJORS[i]
    const group = majorCourseGroups[i]
    const saved = await prisma.major.upsert({
      where: { majorCode: major.majorCode },
      update: {
        title: major.title,
        description: major.description,
        courses: { set: group.map((id) => ({ id })) },
      },
      create: {
        majorCode: major.majorCode,
        title: major.title,
        description: major.description,
        courses: { connect: group.map((id) => ({ id })) },
      },
      include: { courses: true },
    })
    majorRecords.push({ id: saved.id, majorCode: saved.majorCode, title: saved.title, courseIds: group })
  }

  // 4. Fetch existing students (created by seed-demo). Create none here.
  const students = await prisma.student.findMany({ orderBy: { id: "asc" } })
  if (students.length === 0) {
    throw new Error("No students found. Run `npm run prisma:seed-demo` first.")
  }

  // Use up to 5 students for this example.
  const targetStudents = students.slice(0, 5)

  // 5. Randomly assign one major (and its subjects) to each student.
  const shuffledMajors = shuffle(majorRecords, rng)
  const shuffledStudents = shuffle(targetStudents, rng)

  const pairCount = Math.min(shuffledStudents.length, shuffledMajors.length)
  for (let i = 0; i < pairCount; i++) {
    const student = shuffledStudents[i]
    const major = shuffledMajors[i]
    await prisma.student.update({
      where: { id: student.id },
      data: {
        majorId: major.id,
        courseId: major.courseIds[0] || null,
        courses: { set: major.courseIds.map((id) => ({ id })) },
      },
    })
  }

  // If there are more students than majors, assign remaining students random majors too.
  for (let i = pairCount; i < shuffledStudents.length; i++) {
    const student = shuffledStudents[i]
    const major = majorRecords[Math.floor(rng() * majorRecords.length)]
    await prisma.student.update({
      where: { id: student.id },
      data: {
        majorId: major.id,
        courseId: major.courseIds[0] || null,
        courses: { set: major.courseIds.map((id) => ({ id })) },
      },
    })
  }

  const [majorCount, courseCount, studentCount] = await Promise.all([
    prisma.major.count(),
    prisma.course.count(),
    prisma.student.count(),
  ])

  console.log("Example data ready:")
  console.log(`  Majors:   ${majorCount}`)
  console.log(`  Subjects: ${courseCount}`)
  console.log(`  Students: ${studentCount}`)
  console.log("")
  console.log("Major -> subjects:")
  for (const m of majorRecords) {
    const titles = m.courseIds
      .map((id) => SUBJECTS.find((s) => courseIdsByCode.get(s.courseCode) === id)?.title)
      .filter(Boolean)
    console.log(`  ${m.title} (${m.majorCode}): ${titles.join(", ")}`)
  }
  console.log("")
  console.log("Student -> major:")
  const updated = await prisma.student.findMany({
    where: { id: { in: targetStudents.map((s) => s.id) } },
    include: { major: true, courses: true },
    orderBy: { id: "asc" },
  })
  for (const s of updated) {
    console.log(
      `  ${s.uniqueCode} ${s.name}: ${s.major?.title ?? "(none)"} -> ${
        s.courses.map((c) => c.title).join(", ") || "(none)"
      }`
    )
  }
}

main()
  .catch((e) => {
    console.error(e)
    process.exit(1)
  })
  .finally(() => prisma.$disconnect())