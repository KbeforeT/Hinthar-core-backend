import { PrismaClient, StaffRole } from "@prisma/client"
import bcrypt from "bcryptjs"
import crypto from "node:crypto"

const prisma = new PrismaClient()

async function main() {
  const email = (process.env.SUPER_ADMIN_EMAIL || "").trim().toLowerCase()
  const password = process.env.SUPER_ADMIN_PASSWORD
  if (!email) {
    throw new Error("Set SUPER_ADMIN_EMAIL before seeding.")
  }
  if (!password || password.length < 12) {
    throw new Error("Set SUPER_ADMIN_PASSWORD (>= 12 chars) before seeding.")
  }
  const superAdminHash = await bcrypt.hash(password, 12)

  // Ensure retired dummy admin@hinthar.edu.mm never persists
  const legacyAdmin = await prisma.staffUser.findUnique({ where: { email: "admin@hinthar.edu.mm" } })
  if (legacyAdmin) {
    await prisma.loginOtp.deleteMany({ where: { staffUserId: legacyAdmin.id } })
    await prisma.staffUser.delete({ where: { id: legacyAdmin.id } })
  }

  const shwePadauk = await prisma.campus.findFirst({
    where: { OR: [{ campusCode: "CMP-SP" }, { name: "Shwe Padauk" }] },
  })
  const defaultCampusId = shwePadauk?.id ?? null

  await prisma.staffUser.upsert({
    where: { email },
    update: { role: StaffRole.SUPER_ADMIN, isActive: true },
    create: {
      email,
      passwordHash: superAdminHash,
      name: "Hinthar Super Admin",
      role: StaffRole.SUPER_ADMIN,
      isActive: true,
    },
  })

  console.log("Seeded Core Super Admin:", email)

  const roleAccounts: { email: string; name: string; role: StaffRole }[] = [
    { email: "student-service@hinthar.edu.mm", name: "Student Service Admin", role: StaffRole.STUDENT_SERVICE_ADMIN },
    { email: "academic@hinthar.edu.mm", name: "Academic Admin", role: StaffRole.ACADEMIC_ADMIN },
    { email: "finance@hinthar.edu.mm", name: "Finance Admin", role: StaffRole.FINANCE_ADMIN },
    { email: "reception@hinthar.edu.mm", name: "Reception Staff", role: StaffRole.RECEPTION },
    { email: "gate@hinthar.edu.mm", name: "Gate Kiosk", role: StaffRole.GATE_KIOSK },
    { email: "teacher@hinthar.edu.mm", name: "Teacher Account", role: StaffRole.TEACHER },
  ]

  // Never reuse the SUPER_ADMIN password hash for operational role accounts.
  // Each newly created operational account receives its own unique random password.
  const createdEmails: string[] = []
  for (const acc of roleAccounts) {
    const existing = await prisma.staffUser.findUnique({ where: { email: acc.email } })
    if (existing) {
      await prisma.staffUser.update({
        where: { email: acc.email },
        data: { role: acc.role, campusId: defaultCampusId, isActive: true },
      })
    } else {
      const uniquePassword = crypto.randomBytes(24).toString("base64url")
      const uniqueHash = await bcrypt.hash(uniquePassword, 12)
      await prisma.staffUser.create({
        data: {
          email: acc.email,
          passwordHash: uniqueHash,
          name: acc.name,
          role: acc.role,
          campusId: defaultCampusId,
          isActive: true,
        },
      })
      createdEmails.push(acc.email)
    }
  }

  if (createdEmails.length > 0) {
    console.log(
      "Created operational accounts with unique random passwords (set via /staff-accounts or `npm run staff:reset-password`):",
      createdEmails.join(", "),
    )
  }
  console.log("Synced Shwe Padauk Operational Accounts:", roleAccounts.map((a) => `${a.email} (${a.role})`).join(", "))
}

main()
  .catch((e) => {
    console.error(e)
    process.exit(1)
  })
  .finally(() => prisma.$disconnect())
