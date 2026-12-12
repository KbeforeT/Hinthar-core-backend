import { PrismaClient, StaffRole } from "@prisma/client"
import bcrypt from "bcryptjs"
import { randomBytes } from "crypto"

const prisma = new PrismaClient()

const accounts: { email: string; name: string; role: StaffRole }[] = [
  { email: "admin1@gmail.com", name: "Admin 1", role: StaffRole.ADMIN },
  { email: "admin2@gmail.com", name: "Admin 2", role: StaffRole.ADMIN },
  { email: "gate@gmail.com", name: "Gate Kiosk", role: StaffRole.GATE_KIOSK },
  { email: "reception@gmail.com", name: "Reception", role: StaffRole.RECEPTION },
]

async function main() {
  for (const acc of accounts) {
    const password = randomBytes(12).toString("base64url")
    const passwordHash = await bcrypt.hash(password, 12)
    await prisma.staffUser.upsert({
      where: { email: acc.email },
      update: { passwordHash, role: acc.role, name: acc.name, isActive: true },
      create: { ...acc, passwordHash, isActive: true },
    })
    console.log(`${acc.role.padEnd(12)} ${acc.email}  password: ${password}`)
  }
}

main()
  .catch((e) => {
    console.error(e)
    process.exit(1)
  })
  .finally(() => prisma.$disconnect())
