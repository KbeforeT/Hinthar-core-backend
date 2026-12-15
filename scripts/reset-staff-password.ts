/**
 * Break-glass CLI for server operators to reset a StaffUser password
 * (and optionally reactivate the account) when locked out of email OTP.
 *
 * Usage:
 *   npm run staff:reset-password -w hinthar-core-backend -- <email> <new-password>
 * Or via env vars (avoids shell history):
 *   TARGET_EMAIL=founder@gmail.com NEW_PASSWORD=... npm run staff:reset-password -w hinthar-core-backend
 */
import { PrismaClient } from "@prisma/client"
import bcrypt from "bcryptjs"

const prisma = new PrismaClient()

async function main() {
  const email = (process.env.TARGET_EMAIL || process.argv[2] || "").trim().toLowerCase()
  const newPassword = process.env.NEW_PASSWORD || process.argv[3] || ""

  if (!email || !email.includes("@")) {
    throw new Error("Provide a valid target email (TARGET_EMAIL env or 1st arg).")
  }
  if (email === "admin@hinthar.edu.mm") {
    throw new Error("admin@hinthar.edu.mm is permanently retired and cannot be reset.")
  }
  if (newPassword.length < 12) {
    throw new Error("NEW_PASSWORD must be at least 12 characters.")
  }

  const user = await prisma.staffUser.findUnique({ where: { email } })
  if (!user) {
    throw new Error(`No StaffUser found for ${email}.`)
  }

  const passwordHash = await bcrypt.hash(newPassword, 12)
  await prisma.$transaction([
    prisma.staffUser.update({
      where: { id: user.id },
      data: { passwordHash, isActive: true },
    }),
    prisma.loginOtp.updateMany({
      where: { staffUserId: user.id, consumedAt: null },
      data: { consumedAt: new Date() },
    }),
    prisma.auditLog.create({
      data: {
        actorId: null,
        actorEmail: "CLI_BREAK_GLASS",
        actorRole: "OPERATOR",
        method: "CLI",
        path: "scripts/reset-staff-password.ts",
        entity: "StaffUser",
        entityId: String(user.id),
        action: "BREAK_GLASS_PASSWORD_RESET",
        payloadJson: JSON.stringify({ email: user.email, role: user.role }),
      },
    }),
  ])

  console.log(`Password reset and open OTP challenges cleared for ${user.email} (${user.role}).`)
}

main()
  .catch((err) => {
    console.error("ERROR:", err.message)
    process.exit(1)
  })
  .finally(() => prisma.$disconnect())
