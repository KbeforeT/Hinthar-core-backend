import { PrismaClient, UserRole } from "@prisma/client"
import bcrypt from "bcryptjs"

const prisma = new PrismaClient()

async function main() {
  const defaultPassword = process.env.SEED_PASSWORD || "Hinthar@123"
  const defaultPasswordHash = await bcrypt.hash(defaultPassword, 10)

  const superAdminEmail = (process.env.SUPER_ADMIN_EMAIL || "superadmin@hinthar.edu")
    .trim()
    .toLowerCase()
  const superAdminPassword = process.env.SUPER_ADMIN_PASSWORD || defaultPassword
  const superAdminPasswordHash = await bcrypt.hash(superAdminPassword, 10)

  const staffSeeds = [
    {
      role: UserRole.SUPER_ADMIN,
      name: "Hinthar Super Admin",
      username: superAdminEmail.split("@")[0] || "superadmin",
      email: superAdminEmail,
      passwordHash: superAdminPasswordHash,
    },
    {
      role: UserRole.ACADEMIC,
      name: "Academic Lead",
      username: "academic",
      email: "academic@hinthar.edu",
      passwordHash: defaultPasswordHash,
    },
    {
      role: UserRole.STUDENT_SERVICE,
      name: "Student Service Lead",
      username: "studentservice",
      email: "studentservice@hinthar.edu",
      passwordHash: defaultPasswordHash,
    },
    {
      role: UserRole.FINANCE,
      name: "Finance Lead",
      username: "finance",
      email: "finance@hinthar.edu",
      passwordHash: defaultPasswordHash,
    },
  ]

  for (const s of staffSeeds) {
    await prisma.user.upsert({
      where: { email: s.email },
      update: {
        role: s.role,
        passwordHash: s.passwordHash,
      },
      create: {
        role: s.role,
        name: s.name,
        username: s.username,
        email: s.email,
        passwordHash: s.passwordHash,
      },
    })
  }

  const campus = await prisma.campus.upsert({
    where: { campusName: "Shwe Padauk" },
    update: {},
    create: {
      campusName: "Shwe Padauk",
      address: "Shwe Padauk Campus",
    },
  })

  const level = await prisma.level.upsert({
    where: { levelCode: "IGCSE-1" },
    update: {},
    create: {
      levelCode: "IGCSE-1",
      levelName: "IGCSE Year 1",
    },
  })

  const major = await prisma.major.upsert({
    where: { majorCode: "GEN" },
    update: {},
    create: {
      majorCode: "GEN",
      majorName: "General",
    },
  })

  await prisma.batch.upsert({
    where: { batchCode: "2026-B1" },
    update: {},
    create: {
      batchCode: "2026-B1",
      levelId: level.id,
      startDate: new Date("2026-06-01"),
      endDate: new Date("2027-03-31"),
    },
  })

  await prisma.subject.upsert({
    where: { subjectCode: "MATH-101" },
    update: {},
    create: {
      subjectCode: "MATH-101",
      subjectName: "Mathematics",
      levelId: level.id,
      majorId: major.id,
    },
  })

  await prisma.classRoom.upsert({
    where: { classCode: "ROOM-101" },
    update: {},
    create: {
      classCode: "ROOM-101",
      campusId: campus.id,
      levelId: level.id,
    },
  })

  console.log("Seeded v2 SSOT baseline data successfully.")
}

main()
  .catch((err) => {
    console.error(err)
    process.exit(1)
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
