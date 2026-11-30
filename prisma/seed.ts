import { PrismaClient, StaffRole } from "@prisma/client"
import bcrypt from "bcryptjs"

const prisma = new PrismaClient()

async function main() {
  const email = (process.env.ADMIN_EMAIL || "admin@hinthar.edu.mm").trim().toLowerCase()
  const password = process.env.ADMIN_PASSWORD || "ChangeMe123!"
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
}

main()
  .catch((e) => {
    console.error(e)
    process.exit(1)
  })
  .finally(() => prisma.$disconnect())
