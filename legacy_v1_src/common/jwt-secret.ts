/**
 * Single source of truth for the JWT signing secret.
 * Fails fast: no insecure fallback is ever used.
 */
const FORBIDDEN = ["hinthar-core-super-secret-key-change-in-prod-32chars", "change-me", "secret"]

let cached: Uint8Array | null = null

export function getJwtSecret(): Uint8Array {
  if (cached) return cached
  const s = process.env.JWT_SECRET?.trim()
  const isProd = process.env.NODE_ENV === "production"
  if (!s || s.length < 32 || (isProd && FORBIDDEN.includes(s))) {
    throw new Error(
      "JWT_SECRET is missing, too short (<32 chars) or a known default. Generate one with: node -e \"console.log(require('crypto').randomBytes(48).toString('base64'))\"",
    )
  }
  cached = new TextEncoder().encode(s)
  return cached
}
