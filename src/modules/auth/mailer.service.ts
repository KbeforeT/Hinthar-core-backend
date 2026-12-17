import { Injectable, Logger, ServiceUnavailableException } from "@nestjs/common"
import nodemailer, { type Transporter } from "nodemailer"

@Injectable()
export class MailerService {
  private readonly logger = new Logger(MailerService.name)
  private transporter: Transporter | null = null

  private getTransporter(): Transporter | null {
    if (this.transporter) return this.transporter
    const host = process.env.SMTP_HOST?.trim()
    const user = process.env.SMTP_USER?.trim()
    const pass = process.env.SMTP_PASS
    if (!host || !user || !pass) return null
    const port = Number(process.env.SMTP_PORT) || 587
    this.transporter = nodemailer.createTransport({
      host,
      port,
      secure: port === 465,
      auth: { user, pass },
    })
    return this.transporter
  }

  async sendLoginOtp(to: string, code: string, minutes: number) {
    const transporter = this.getTransporter()
    if (!transporter) {
      if (process.env.NODE_ENV === "production") {
        this.logger.error("SMTP is not configured; cannot send login OTP.")
        throw new ServiceUnavailableException("Email service is not configured.")
      }
      // Development only: never log codes in production.
      this.logger.warn(`[DEV] SMTP not configured. OTP for ${to}: ${code}`)
      return
    }
    try {
      await transporter.sendMail({
        from: process.env.SMTP_FROM || process.env.SMTP_USER,
        to,
        subject: "Your Hinthar verification code",
        text: `Your Hinthar login verification code is ${code}. It expires in ${minutes} minutes. If you did not try to sign in, ignore this email.`,
        html: `<p>Your Hinthar login verification code is:</p><p style="font-size:28px;font-weight:700;letter-spacing:6px">${code}</p><p>It expires in ${minutes} minutes. If you did not try to sign in, ignore this email.</p>`,
      })
    } catch (err) {
      this.logger.error(`Failed to send OTP email: ${(err as Error).message}`)
      throw new ServiceUnavailableException("Could not send verification email. Try again later.")
    }
  }

  async sendStaffInvite(params: {
    to: string
    name: string
    role: string
    inviteUrl: string
    expiresHours: number
  }) {
    const transporter = this.getTransporter()
    if (!transporter) {
      if (process.env.NODE_ENV === "production") {
        this.logger.error("SMTP is not configured; cannot send staff invite.")
        throw new ServiceUnavailableException("Email service is not configured.")
      }
      this.logger.warn(`[DEV] SMTP not configured. Staff invite link for ${params.to}: ${params.inviteUrl}`)
      return
    }
    try {
      await transporter.sendMail({
        from: process.env.SMTP_FROM || process.env.SMTP_USER,
        to: params.to,
        subject: "You are invited to Hinthar Education",
        text: `Hello ${params.name},\n\nYou have been invited as ${params.role} on Hinthar Education.\nActivate your account and set your password here (valid for ${params.expiresHours} hours):\n${params.inviteUrl}\n`,
        html: `<p>Hello ${params.name},</p><p>You have been invited as <strong>${params.role}</strong> on Hinthar Education.</p><p><a href="${params.inviteUrl}">Activate your account and set your password</a> (valid for ${params.expiresHours} hours).</p>`,
      })
    } catch (err) {
      this.logger.error(`Failed to send staff invite email: ${(err as Error).message}`)
      throw new ServiceUnavailableException("Could not send invitation email. Try again later.")
    }
  }
}
