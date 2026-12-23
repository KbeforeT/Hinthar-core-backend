import { PrismaClient, UserRole } from "@prisma/client"
import bcrypt from "bcryptjs"

const prisma = new PrismaClient()

async function main() {
  const superAdminEmail = process.env.SUPER_ADMIN_EMAIL?.trim().toLowerCase()
  const superAdminPassword = process.env.SUPER_ADMIN_PASSWORD

  if (!superAdminEmail || !superAdminPassword) {
    throw new Error("SUPER_ADMIN_EMAIL and SUPER_ADMIN_PASSWORD environment variables are required to seed.")
  }

  const superAdminPasswordHash = await bcrypt.hash(superAdminPassword, 10)

  await prisma.user.upsert({
    where: { email: superAdminEmail },
    update: {
      role: UserRole.SUPER_ADMIN,
      isActive: true,
      passwordHash: superAdminPasswordHash,
    },
    create: {
      role: UserRole.SUPER_ADMIN,
      name: "Hinthar Super Admin",
      username: superAdminEmail.split("@")[0] || "superadmin",
      email: superAdminEmail,
      isActive: true,
      passwordHash: superAdminPasswordHash,
    },
  })

  console.log("Seeded SUPER_ADMIN account successfully.")
}

main()
  .catch((err) => {
    console.error(err)
    process.exit(1)
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
