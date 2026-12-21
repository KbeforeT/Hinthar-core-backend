import { Injectable, Logger, ServiceUnavailableException } from "@nestjs/common"
import nodemailer, { type Transporter } from "nodemailer"

function parseSender(raw: string): { name?: string; email: string } {
  const match = raw.match(/^\s*(.+?)\s*<([^>]+)>\s*$/)
  if (match) return { name: match[1].replace(/^"|"$/g, "").trim(), email: match[2].trim() }
  return { email: raw.trim() }
}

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
      connectionTimeout: 8_000,
      greetingTimeout: 8_000,
      socketTimeout: 10_000,
      auth: { user, pass },
    })
    return this.transporter
  }

  private async sendMail(params: {
    to: string
    subject: string
    text: string
    html: string
    devLog: string
    failMessage: string
  }) {
    const fromRaw = process.env.SMTP_FROM || process.env.SMTP_USER || "no-reply@hinthar.cyou"

    // 1. Brevo HTTPS API (port 443 — works on Render Free tier)
    const brevoKey = process.env.BREVO_API_KEY?.trim()
    if (brevoKey) {
      const sender = parseSender(fromRaw)
      const res = await fetch("https://api.brevo.com/v3/smtp/email", {
        method: "POST",
        headers: {
          "api-key": brevoKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          sender,
          to: [{ email: params.to }],
          subject: params.subject,
          textContent: params.text,
          htmlContent: params.html,
        }),
      })
      if (!res.ok) {
        const body = await res.text().catch(() => "")
        this.logger.error(`Brevo API error (${res.status}): ${body}`)
        throw new ServiceUnavailableException(params.failMessage)
      }
      return
    }

    // 2. Resend HTTPS API (port 443 — works on Render Free tier)
    const resendKey = process.env.RESEND_API_KEY?.trim()
    if (resendKey) {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${resendKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: fromRaw,
          to: [params.to],
          subject: params.subject,
          text: params.text,
          html: params.html,
        }),
      })
      if (!res.ok) {
        const body = await res.text().catch(() => "")
        this.logger.error(`Resend API error (${res.status}): ${body}`)
        throw new ServiceUnavailableException(params.failMessage)
      }
      return
    }

    // 3. Standard SMTP fallback (local dev / non-restricted hosts)
    const transporter = this.getTransporter()
    if (!transporter) {
      if (process.env.NODE_ENV === "production") {
        this.logger.error("No email provider configured (set BREVO_API_KEY, RESEND_API_KEY, or SMTP_*).")
        throw new ServiceUnavailableException("Email service is not configured.")
      }
      this.logger.warn(params.devLog)
      return
    }

    try {
      await transporter.sendMail({
        from: fromRaw,
        to: params.to,
        subject: params.subject,
        text: params.text,
        html: params.html,
      })
    } catch (err) {
      this.logger.error(`Failed to send email: ${(err as Error).message}`)
      throw new ServiceUnavailableException(params.failMessage)
    }
  }

  async sendLoginOtp(to: string, code: string, minutes: number) {
    await this.sendMail({
      to,
      subject: "Your Hinthar verification code",
      text: `Your Hinthar login verification code is ${code}. It expires in ${minutes} minutes. If you did not try to sign in, ignore this email.`,
      html: `<p>Your Hinthar login verification code is:</p><p style="font-size:28px;font-weight:700;letter-spacing:6px">${code}</p><p>It expires in ${minutes} minutes. If you did not try to sign in, ignore this email.</p>`,
      devLog: `[DEV] SMTP not configured. OTP for ${to}: ${code}`,
      failMessage: "Could not send verification email. Try again later.",
    })
  }

  async sendStaffInvite(params: {
    to: string
    name: string
    role: string
    inviteUrl: string
    expiresHours: number
  }) {
    await this.sendMail({
      to: params.to,
      subject: "You are invited to Hinthar Education",
      text: `Hello ${params.name},\n\nYou have been invited as ${params.role} on Hinthar Education.\nActivate your account and set your password here (valid for ${params.expiresHours} hours):\n${params.inviteUrl}\n`,
      html: `<p>Hello ${params.name},</p><p>You have been invited as <strong>${params.role}</strong> on Hinthar Education.</p><p><a href="${params.inviteUrl}">Activate your account and set your password</a> (valid for ${params.expiresHours} hours).</p>`,
      devLog: `[DEV] SMTP not configured. Staff invite link for ${params.to}: ${params.inviteUrl}`,
      failMessage: "Could not send invitation email. Try again later.",
    })
  }
}
