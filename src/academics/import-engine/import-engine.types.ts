import crypto from "crypto"

export const MAX_IMPORT_FILE_BYTES = 10 * 1024 * 1024 // 10 MB
export const MAX_IMPORT_ROWS = 10_000
export const MAX_ATOMIC_TX_ROWS = 5_000
export const MAX_RETURNED_ERRORS = 200

export type ImportKind =
  | "STUDENTS"
  | "ACADEMIC_YEARS"
  | "TERMS"
  | "CALENDAR_EVENTS"
  | "CLASSES"
  | "COURSES"
  | "TEACHERS"
  | "TIMETABLE"
  | "FULL_WORKBOOK"

export type ImportBatchStatus = "DRY_RUN" | "VALIDATED" | "COMMITTED" | "FAILED" | "REVERTED"
export type ImportRowAction = "CREATE" | "UPDATE" | "NOOP" | "ERROR"
export type ImportRowStatus = "VALID" | "COMMITTED" | "FAILED" | "SKIPPED" | "REVERTED"

export interface ImportActor {
  actorId?: number | null
  actorEmail?: string | null
  actorRole?: string | null
  campusId?: string | null
  ip?: string | null
}

export interface ImportOptions {
  academicYearId?: string
  mode?: "STANDARD" | "HISTORICAL_MIGRATION"
  overwriteBlanks?: boolean
  syncSubjects?: boolean
  createMissing?: boolean
  reimportAsCorrection?: boolean
  allowPartial?: boolean
  maxErrorThreshold?: number
  page?: number
  pageSize?: number
  defaultClassName?: string
  codePrefix?: string
}

export interface ImportFileInput {
  fileName?: string
  filename?: string
  fileBase64?: string
  contentBase64?: string
  csvText?: string
  dryRun?: boolean
  options?: ImportOptions
  // Legacy top-level option aliases supported for backward compatibility
  academicYearId?: string
  mode?: "STANDARD" | "HISTORICAL_MIGRATION"
  overwriteBlanks?: boolean
  syncSubjects?: boolean
  createMissing?: boolean
  reimportAsCorrection?: boolean
  allowPartial?: boolean
  maxErrorThreshold?: number
  defaultClassName?: string
  codePrefix?: string
  page?: number
  pageSize?: number
}

export interface ImportIssue {
  rowNumber: number
  sheetName?: string
  field: string
  message: string
  hint?: string
}

export interface ImportPreviewRow {
  rowNumber: number
  sheetName?: string
  entityType: string
  entityId?: string | null
  action: ImportRowAction
  message?: string | null
  changedFields: string[]
  before: Record<string, unknown> | null
  after: Record<string, unknown> | null
  display: Record<string, unknown>
}

export interface ImportPlan {
  kind: ImportKind
  templateVersion: string
  academicYearId: string | null
  summary: {
    total: number
    create: number
    update: number
    noop: number
    error: number
    warning: number
  }
  errors: ImportIssue[]
  warnings: ImportIssue[]
  referenceData?: {
    missingLevels: string[]
    missingClasses: string[]
    missingMajors: string[]
  }
  rows: ImportPreviewRow[]
  executeCommit?: (tx: any, batchId: string, actor: ImportActor, options: ImportOptions) => Promise<void>
}

export const STRUCTURE_IMPORT_KINDS: readonly ImportKind[] = [
  "ACADEMIC_YEARS",
  "TERMS",
  "CALENDAR_EVENTS",
  "CLASSES",
  "COURSES",
  "TEACHERS",
  "TIMETABLE",
  "FULL_WORKBOOK",
]

export function canImportKind(rawRole: string | null | undefined, kind: ImportKind): boolean {
  const role = (rawRole || "").trim().toUpperCase()
  if (role === "SUPER_ADMIN" || role === "ADMIN") return true
  if (role === "ACADEMIC_ADMIN") return true
  if (role === "STUDENT_SERVICE_ADMIN") return kind === "STUDENTS"
  return false
}

export function canViewBatchKind(rawRole: string | null | undefined, kind: string): boolean {
  const role = (rawRole || "").trim().toUpperCase()
  if (role === "SUPER_ADMIN" || role === "ADMIN") return true
  if (role === "ACADEMIC_ADMIN") return true
  if (role === "STUDENT_SERVICE_ADMIN") return kind.toUpperCase() === "STUDENTS"
  return false
}

export function canRevertKind(rawRole: string | null | undefined, kind: string): boolean {
  const role = (rawRole || "").trim().toUpperCase()
  if (role === "SUPER_ADMIN" || role === "ADMIN") return true
  if (role === "ACADEMIC_ADMIN") {
    return kind.toUpperCase() !== "STUDENTS"
  }
  return false
}

export function sha256Hex(raw: Buffer | string): string {
  return crypto.createHash("sha256").update(raw).digest("hex")
}

export function normKey(v: string | null | undefined): string {
  return (v ?? "").trim().toLowerCase().replace(/\s+/g, " ")
}

export function normalizePhoneDigits(v: string | null | undefined): string {
  return (v ?? "").replace(/\D+/g, "")
}

export function escapeCsvCell(raw: unknown): string {
  const s = String(raw ?? "")
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`
  }
  return safe
}

export function buildSafeCsvBuffer(headers: string[], rows: unknown[][]): Buffer {
  const lines = [
    headers.map(escapeCsvCell).join(","),
    ...rows.map((r) => r.map(escapeCsvCell).join(",")),
  ]
  return Buffer.from(`\uFEFF${lines.join("\r\n")}\r\n`, "utf8")
}

export function normalizeImportOptions(input: ImportFileInput): ImportOptions {
  const o = input.options ?? {}
  return {
    academicYearId: o.academicYearId ?? input.academicYearId,
    mode: o.mode ?? input.mode ?? "STANDARD",
    overwriteBlanks: Boolean(o.overwriteBlanks ?? input.overwriteBlanks),
    syncSubjects: Boolean(o.syncSubjects ?? input.syncSubjects),
    createMissing: Boolean(o.createMissing ?? input.createMissing),
    reimportAsCorrection: Boolean(o.reimportAsCorrection ?? input.reimportAsCorrection),
    allowPartial: Boolean(o.allowPartial ?? input.allowPartial),
    maxErrorThreshold: Number(o.maxErrorThreshold ?? input.maxErrorThreshold ?? 0),
    page: Math.max(1, Number(o.page ?? input.page ?? 1)),
    pageSize: Math.min(200, Math.max(1, Number(o.pageSize ?? input.pageSize ?? 50))),
    defaultClassName: o.defaultClassName ?? input.defaultClassName,
    codePrefix: o.codePrefix ?? input.codePrefix,
  }
}
