import { PrismaClient, StaffRole } from "@prisma/client"
import bcrypt from "bcryptjs"

const prisma = new PrismaClient()

async function main() {
  const email = (process.env.ADMIN_EMAIL || "admin@hinthar.edu.mm").trim().toLowerCase()
  const password = process.env.ADMIN_PASSWORD
  if (!password || password.length < 10) {
    throw new Error("Set ADMIN_PASSWORD (>= 10 chars) before seeding.")
  }
  const passwordHash = await bcrypt.hash(password, 12)

  await prisma.staffUser.upsert({
    where: { email },
    update: { passwordHash, role: StaffRole.ADMIN, isActive: true },
    create: {
      email,
      passwordHash,
      name: "Gate Administrator",
      role: StaffRole.ADMIN,
      isActive: true,
    },
  })

  console.log("Seeded Core Admin:", email)

  const roleAccounts: { email: string; name: string; role: StaffRole }[] = [
    { email: "student-service@hinthar.edu.mm", name: "Student Service Admin", role: StaffRole.STUDENT_SERVICE_ADMIN },
    { email: "academic@hinthar.edu.mm", name: "Academic Admin", role: StaffRole.ACADEMIC_ADMIN },
    { email: "finance@hinthar.edu.mm", name: "Finance Admin", role: StaffRole.FINANCE_ADMIN },
    { email: "reception@hinthar.edu.mm", name: "Reception Staff", role: StaffRole.RECEPTION },
    { email: "gate@hinthar.edu.mm", name: "Gate Kiosk", role: StaffRole.GATE_KIOSK },
    { email: "teacher@hinthar.edu.mm", name: "Teacher Account", role: StaffRole.TEACHER },
  ]

  for (const acc of roleAccounts) {
    await prisma.staffUser.upsert({
      where: { email: acc.email },
      update: { role: acc.role, isActive: true },
      create: {
        email: acc.email,
        passwordHash,
        name: acc.name,
        role: acc.role,
        isActive: true,
      },
    })
  }

  console.log("Seeded Role Accounts:", roleAccounts.map((a) => `${a.email} (${a.role})`).join(", "))
}

main()
  .catch((e) => {
    console.error(e)
    process.exit(1)
  })
  .finally(() => prisma.$disconnect())
