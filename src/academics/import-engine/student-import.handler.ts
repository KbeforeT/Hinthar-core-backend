import crypto from "crypto"
import { Injectable, OnModuleInit } from "@nestjs/common"
import { schoolDate } from "../../common/utils/date.util"
import { findHeaderColumns, ParsedImportPayload, pickColumn } from "./import-engine.parser"
import { ImportEngineService, ImportKindHandler } from "./import-engine.service"
import {
  ImportActor,
  ImportIssue,
  ImportOptions,
  ImportPlan,
  ImportPreviewRow,
  normalizePhoneDigits,
  normKey,
} from "./import-engine.types"

const CLEAR_SENTINEL = "__CLEAR__"
const VALID_STATUSES = new Set(["ACTIVE", "INACTIVE", "FROZEN", "LEFT", "TRANSFERRED"])

@Injectable()
export class StudentImportHandler implements ImportKindHandler, OnModuleInit {
  readonly kind = "STUDENTS" as const
  readonly templateVersion = "v1"

  constructor(private readonly engine: ImportEngineService) {}

  onModuleInit() {
    this.engine.registerHandler(this)
  }

  getTemplate() {
    const content = [
      "Student ID,Full Name,Level,Class,Major,Academic Year,Status,Guardian Name,Guardian Phone,Phone,Email,Address,Remark,Subjects,Enrollment Date",
      'HTK-001,May Myat Noe Thwin,IGCSE O Level,K1,Science,2026-2027,ACTIVE,U Kyaw,0912345678,0998765432,may@example.com,Yangon,,"Biology, Chemistry, Physics",2026-06-01',
    ].join("\r\n")
    return {
      filename: "students-import-template.csv",
      content: `\uFEFF${content}\r\n`,
      contentType: "text/csv; charset=utf-8",
    }
  }

  async plan(
    payload: ParsedImportPayload,
    options: ImportOptions,
    actor: ImportActor,
    db: any,
  ): Promise<ImportPlan> {
    const actorRole = (actor.actorRole || "").trim().toUpperCase()
    const canUnfreeze = actorRole === "ADMIN" || actorRole === "SUPER_ADMIN" || actorRole === "ACADEMIC_ADMIN"
    const isAdmin = actorRole === "ADMIN" || actorRole === "SUPER_ADMIN"
    const isHistoricalMode = options.mode === "HISTORICAL_MIGRATION" && isAdmin
    const todayStr = schoolDate()
    const todayDate = new Date(`${todayStr}T00:00:00.000Z`)

    const [students, levels, classes, majors, years, courses, parents] = await Promise.all([
      db.student.findMany({
        where: { deletedAt: null },
        include: { parent: true, level: true, major: true },
      }),
      db.academicLevel.findMany(),
      db.classGroup.findMany({ where: { deletedAt: null }, include: { level: true, academicYear: true } }),
      db.major.findMany(),
      db.academicYear.findMany({ orderBy: { startDate: "desc" } }),
      db.course.findMany({ where: { deletedAt: null } }),
      db.parent.findMany({ where: { deletedAt: null } }),
    ])

    const studentByCode = new Map<string, any>(students.map((s: any) => [normKey(s.uniqueCode), s]))
    const levelMap = new Map<string, any>()
    for (const l of levels) {
      levelMap.set(normKey(l.title), l)
      levelMap.set(normKey(l.levelCode), l)
    }
    const classMap = new Map<string, any>()
    for (const c of classes) {
      classMap.set(normKey(c.title), c)
      classMap.set(normKey(c.classCode), c)
    }
    const majorMap = new Map<string, any>()
    for (const m of majors) {
      majorMap.set(normKey(m.title), m)
      majorMap.set(normKey(m.majorCode), m)
    }
    const yearById = new Map<string, any>(years.map((y: any) => [y.id, y]))
    const yearByLabel = new Map<string, any>(years.map((y: any) => [normKey(y.label), y]))
    const defaultYear =
      (options.academicYearId ? yearById.get(options.academicYearId) : null) ??
      years.find((y: any) => y.isCurrent) ??
      years[0] ??
      null

    const courseMap = new Map<string, any>()
    for (const c of courses) {
      courseMap.set(normKey(c.title), c)
      courseMap.set(normKey(c.courseCode), c)
    }
    const parentByPhone = new Map<string, any>()
    for (const p of parents) {
      const d = normalizePhoneDigits(p.phone)
      if (d && !parentByPhone.has(d)) parentByPhone.set(d, p)
    }

    const errors: ImportIssue[] = []
    const warnings: ImportIssue[] = []
    const missingLevels = new Set<string>()
    const missingClasses = new Set<string>()
    const missingMajors = new Set<string>()
    const previewRows: ImportPreviewRow[] = []

    const seenCodes = new Set<string>()
    const seenNamePhoneLevel = new Set<string>()

    interface PlannedRow {
      preview: ImportPreviewRow
      matchedStudent: any | null
      generatedCode: string
      fields: {
        name: string
        levelTitle: string
        className: string
        majorTitle: string
        yearObj: any | null
        status: string | null
        guardianName: string
        guardianPhone: string
        phone: string
        email: string
        address: string
        remark: string
        enrollmentDate: string
        courseIds: string[]
        hasSubjectsCol: boolean
      }
    }

    const planned: PlannedRow[] = []

    for (const tab of payload.tabs) {
      const hdr = findHeaderColumns(tab.rows, ["full name", "name", "student name", "student id", "unique code"])
      if (!hdr) continue

      for (let r = hdr.idx + 1; r < tab.rows.length; r++) {
        const row = tab.rows[r]
        const rowNumber = r + 1

        const cCode = pickColumn(row, hdr.cols, ["student id", "unique code", "student code", "code"])
        const cName = pickColumn(row, hdr.cols, ["full name", "name", "student name"])
        const cLevel = pickColumn(row, hdr.cols, ["level", "education level"])
        const cClass = pickColumn(row, hdr.cols, ["class", "class name", "batch"])
        const cMajor = pickColumn(row, hdr.cols, ["major", "series", "major/series"])
        const cYear = pickColumn(row, hdr.cols, ["academic year", "year"])
        const cStatus = pickColumn(row, hdr.cols, ["status", "account status"])
        const cGuardName = pickColumn(row, hdr.cols, ["guardian name", "guardian", "parent name", "parent"])
        const cGuardPhone = pickColumn(row, hdr.cols, ["guardian phone", "parent phone", "guardian contact"])
        const cPhone = pickColumn(row, hdr.cols, ["phone", "mobile", "student phone"])
        const cEmail = pickColumn(row, hdr.cols, ["email"])
        const cAddress = pickColumn(row, hdr.cols, ["address"])
        const cRemark = pickColumn(row, hdr.cols, ["remark", "notes"])
        const cSubjects = pickColumn(row, hdr.cols, ["subjects", "courses"])
        const cEnrollDate = pickColumn(row, hdr.cols, ["enrollment date", "enrolled at"])

        if (!cCode.value && !cName.value) continue

        const rowErrors: string[] = []
        const addErr = (field: string, message: string, hint?: string) => {
          rowErrors.push(message)
          errors.push({ rowNumber, sheetName: tab.sheetName, field, message, hint })
        }

        const rawCode = cCode.value.toUpperCase()
        const fullName = cName.value.trim()
        if (!fullName) {
          addErr("Full Name", "Full Name is required.")
        }

        if (rawCode) {
          if (seenCodes.has(rawCode)) {
            addErr("Student ID", `Duplicate Student ID "${rawCode}" in file.`)
          }
          seenCodes.add(rawCode)
        }

        // Match existing student: uniqueCode exact first -> else Full Name + Guardian Phone + Level
        let matchedStudent: any = rawCode ? studentByCode.get(normKey(rawCode)) ?? null : null
        const gPhoneDigits = normalizePhoneDigits(cGuardPhone.value)
        if (!matchedStudent && fullName && gPhoneDigits) {
          const fallbackKey = `${normKey(fullName)}|${gPhoneDigits}|${normKey(cLevel.value)}`
          if (seenNamePhoneLevel.has(fallbackKey)) {
            addErr("Full Name", `Ambiguous duplicate match for "${fullName}" + guardian phone in file.`)
          }
          seenNamePhoneLevel.add(fallbackKey)

          const candidates = students.filter((s: any) => {
            const nameMatch = normKey(s.name) === normKey(fullName)
            const pDigits = normalizePhoneDigits(s.parent?.phone ?? s.guardianContact)
            const phoneMatch = pDigits && pDigits === gPhoneDigits
            const levelMatch = !cLevel.value || normKey(s.level?.title) === normKey(cLevel.value)
            return nameMatch && phoneMatch && levelMatch
          })
          if (candidates.length > 1) {
            addErr("Full Name", `Ambiguous match: ${candidates.length} existing students share "${fullName}" and phone.`)
          } else if (candidates.length === 1) {
            matchedStudent = candidates[0]
          }
        }

        // Status validation
        let statusVal: string | null = null
        if (cStatus.present && cStatus.value) {
          const up = cStatus.value.toUpperCase()
          if (!VALID_STATUSES.has(up)) {
            addErr("Status", `Invalid status "${cStatus.value}".`, "Use ACTIVE, INACTIVE, FROZEN, LEFT, or TRANSFERRED.")
          } else {
            statusVal = up
            if (matchedStudent?.isFrozen && up === "ACTIVE" && !canUnfreeze) {
              addErr("Status", "Only ADMIN or ACADEMIC_ADMIN may unfreeze a FROZEN student.")
            }
          }
        }

        // Year resolution & closed-year check
        let yearObj = cYear.value ? yearByLabel.get(normKey(cYear.value)) ?? null : defaultYear
        if (cYear.value && !yearObj) {
          addErr("Academic Year", `Unknown Academic Year "${cYear.value}".`, "Create or import the Academic Year first.")
        } else if (yearObj?.isClosed) {
          const isMigrationYear = Boolean(yearObj.closeReason?.startsWith("Historical migration"))
          if (!(isHistoricalMode && isMigrationYear)) {
            addErr("Academic Year", `Academic Year "${yearObj.label}" is closed and read-only.`)
          }
        }

        // Reference data checks (Level, Class, Major)
        const levelVal = cLevel.value.trim()
        if (levelVal && !levelMap.has(normKey(levelVal))) {
          missingLevels.add(levelVal)
          if (!options.createMissing) {
            addErr("Level", `Level "${levelVal}" does not exist.`, "Enable 'Create missing levels/classes' or create it first.")
          }
        }

        const classVal = (cClass.value || options.defaultClassName || "").trim()
        if (classVal && !classMap.has(normKey(classVal))) {
          missingClasses.add(classVal)
          if (!options.createMissing) {
            addErr("Class", `Class "${classVal}" does not exist.`, "Enable 'Create missing levels/classes' or create the class first.")
          }
        }

        const majorVal = cMajor.value.trim()
        if (majorVal && !majorMap.has(normKey(majorVal))) {
          missingMajors.add(majorVal)
          if (!options.createMissing) {
            addErr("Major", `Major "${majorVal}" does not exist.`, "Enable 'Create missing levels/classes' or create it first.")
          }
        }

        // Unknown Subjects/Courses are ALWAYS row errors (never auto-created from student row)
        const courseIds: string[] = []
        if (cSubjects.value) {
          for (const part of cSubjects.value.split(/[,;|]/)) {
            const clean = part.trim()
            if (!clean) continue
            const found = courseMap.get(normKey(clean))
            if (!found) {
              addErr("Subjects", `Unknown Subject/Course "${clean}".`, "Create or import the Course first.")
            } else if (!courseIds.includes(found.id)) {
              courseIds.push(found.id)
            }
          }
        }

        const prefix = (options.codePrefix || "HT").toUpperCase().replace(/[^A-Z0-9]/g, "") || "HT"
        const generatedCode =
          rawCode ||
          matchedStudent?.uniqueCode ||
          `${prefix}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`

        const action = rowErrors.length > 0 ? "ERROR" : matchedStudent ? "UPDATE" : "CREATE"
        const beforeSnap = matchedStudent
          ? {
              name: matchedStudent.name,
              phone: matchedStudent.phone,
              email: matchedStudent.email,
              address: matchedStudent.address,
              remark: matchedStudent.remark,
              className: matchedStudent.className,
              levelId: matchedStudent.levelId,
              academicYearId: matchedStudent.academicYearId,
              academicYear: matchedStudent.academicYear,
              parentId: matchedStudent.parentId,
              guardianContact: matchedStudent.guardianContact,
              isFrozen: matchedStudent.isFrozen,
              accountStatus: matchedStudent.accountStatus,
              lastImportBatchId: matchedStudent.lastImportBatchId ?? null,
            }
          : null

        const changedFields: string[] = []
        if (matchedStudent && rowErrors.length === 0) {
          if (fullName && fullName !== matchedStudent.name) changedFields.push("name")
          if (cPhone.value && cPhone.value !== (matchedStudent.phone ?? "")) changedFields.push("phone")
          if (cEmail.value && cEmail.value !== (matchedStudent.email ?? "")) changedFields.push("email")
          if (cAddress.value && cAddress.value !== (matchedStudent.address ?? "")) changedFields.push("address")
          if (cRemark.value && cRemark.value !== (matchedStudent.remark ?? "")) changedFields.push("remark")
          if (classVal && classVal !== (matchedStudent.className ?? "")) changedFields.push("className")
          if (statusVal && statusVal !== matchedStudent.accountStatus) changedFields.push("accountStatus")
          if (courseIds.length > 0) changedFields.push("subjects")
        } else if (!matchedStudent && rowErrors.length === 0) {
          changedFields.push("create")
        }

        const previewRow: ImportPreviewRow = {
          rowNumber,
          sheetName: tab.sheetName,
          entityType: "STUDENT",
          entityId: matchedStudent ? String(matchedStudent.id) : null,
          action,
          message: rowErrors.length > 0 ? rowErrors.join(" ") : null,
          changedFields,
          before: beforeSnap,
          after: null,
          display: {
            uniqueCode: generatedCode,
            name: fullName,
            className: classVal || "-",
            level: levelVal || "-",
            status: statusVal ?? matchedStudent?.accountStatus ?? "ACTIVE",
            subjectsCount: courseIds.length,
          },
        }
        previewRows.push(previewRow)

        planned.push({
          preview: previewRow,
          matchedStudent,
          generatedCode,
          fields: {
            name: fullName,
            levelTitle: levelVal,
            className: classVal,
            majorTitle: majorVal,
            yearObj,
            status: statusVal,
            guardianName: cGuardName.value.trim(),
            guardianPhone: cGuardPhone.value.trim(),
            phone: cPhone.value.trim(),
            email: cEmail.value.trim(),
            address: cAddress.value.trim(),
            remark: cRemark.value.trim(),
            enrollmentDate: cEnrollDate.value.trim(),
            courseIds,
            hasSubjectsCol: cSubjects.present,
          },
        })
      }
    }

    const summary = {
      total: previewRows.length,
      create: previewRows.filter((r) => r.action === "CREATE").length,
      update: previewRows.filter((r) => r.action === "UPDATE").length,
      noop: previewRows.filter((r) => r.action === "NOOP").length,
      error: previewRows.filter((r) => r.action === "ERROR").length,
      warning: warnings.length,
    }

    return {
      kind: this.kind,
      templateVersion: this.templateVersion,
      academicYearId: defaultYear?.id ?? null,
      summary,
      errors,
      warnings,
      referenceData: {
        missingLevels: Array.from(missingLevels),
        missingClasses: Array.from(missingClasses),
        missingMajors: Array.from(missingMajors),
      },
      rows: previewRows,
      executeCommit: async (tx, batchId) => {
        const resolveMerge = (incoming: string, existing: string | null | undefined): string | null => {
          if (incoming === CLEAR_SENTINEL) return null
          if (!incoming) return options.overwriteBlanks ? null : (existing ?? null)
          return incoming
        }

        for (const item of planned) {
          if (item.preview.action === "ERROR") continue
          const f = item.fields

          // Create missing Level / Major / Class only if options.createMissing=true
          let levelId: string | null = null
          if (f.levelTitle) {
            let lv = levelMap.get(normKey(f.levelTitle))
            if (!lv && options.createMissing) {
              const code = f.levelTitle.toUpperCase().replace(/[^A-Z0-9]+/g, "-").slice(0, 24) || "LV"
              lv = await tx.academicLevel.create({
                data: { levelCode: code, title: f.levelTitle },
              })
              levelMap.set(normKey(f.levelTitle), lv)
            }
            levelId = lv?.id ?? null
          }

          let majorId: string | null = null
          if (f.majorTitle) {
            let mj = majorMap.get(normKey(f.majorTitle))
            if (!mj && options.createMissing) {
              const code = f.majorTitle.toUpperCase().replace(/[^A-Z0-9]+/g, "-").slice(0, 24) || "MJ"
              mj = await tx.major.create({
                data: { majorCode: code, title: f.majorTitle, levelId },
              })
              majorMap.set(normKey(f.majorTitle), mj)
            }
            majorId = mj?.id ?? null
          }

          let matchedClass: any = f.className ? classMap.get(normKey(f.className)) ?? null : null
          if (f.className && !matchedClass && options.createMissing) {
            const code = f.className.toUpperCase().replace(/[^A-Z0-9]+/g, "-").slice(0, 24) || "CLS"
            matchedClass = await tx.classGroup.create({
              data: {
                classCode: code,
                title: f.className,
                levelId,
                academicYearId: f.yearObj?.id ?? null,
                campusId: actor.campusId ?? null,
                createdBy: actor.actorEmail ?? "import",
                lastImportBatchId: batchId,
                lastImportRow: item.preview.rowNumber,
              },
            })
            classMap.set(normKey(f.className), matchedClass)
          }

          const finalLevelId = levelId ?? matchedClass?.levelId ?? item.matchedStudent?.levelId ?? null
          const finalYearId = f.yearObj?.id ?? matchedClass?.academicYearId ?? item.matchedStudent?.academicYearId ?? null
          const finalYearLabel = f.yearObj?.label ?? item.matchedStudent?.academicYear ?? null

          // Guardian Parent resolution
          let parentId: string | null = item.matchedStudent?.parentId ?? null
          const gDigits = normalizePhoneDigits(f.guardianPhone)
          if (gDigits || f.guardianName) {
            let parent = gDigits ? parentByPhone.get(gDigits) ?? null : null
            if (!parent && (f.guardianName || gDigits)) {
              const pCode = `PAR-${crypto.randomBytes(3).toString("hex").toUpperCase()}`
              parent = await tx.parent.create({
                data: {
                  parentCode: pCode,
                  name: f.guardianName || "Guardian",
                  phone: f.guardianPhone || null,
                  createdBy: actor.actorEmail ?? "import",
                  lastImportBatchId: batchId,
                  lastImportRow: item.preview.rowNumber,
                },
              })
              if (gDigits) parentByPhone.set(gDigits, parent)
            }
            if (parent) parentId = parent.id
          }

          const nextFrozen =
            f.status === "FROZEN"
              ? true
              : f.status === "ACTIVE"
                ? false
                : (item.matchedStudent?.isFrozen ?? false)
          const nextAccountStatus = f.status ?? item.matchedStudent?.accountStatus ?? "ACTIVE"
          const legacyGuardian = resolveMerge(
            f.guardianPhone || f.guardianName,
            item.matchedStudent?.guardianContact,
          )

          let studentRecord: any
          if (item.matchedStudent) {
            studentRecord = await tx.student.update({
              where: { id: item.matchedStudent.id },
              data: {
                name: f.name,
                phone: resolveMerge(f.phone, item.matchedStudent.phone),
                email: resolveMerge(f.email, item.matchedStudent.email),
                address: resolveMerge(f.address, item.matchedStudent.address),
                remark: resolveMerge(f.remark, item.matchedStudent.remark),
                className: f.className || item.matchedStudent.className,
                levelId: finalLevelId,
                majorId: majorId ?? item.matchedStudent.majorId,
                academicYearId: finalYearId,
                academicYear: finalYearLabel,
                parentId,
                guardianContact: legacyGuardian,
                enrollmentDate: f.enrollmentDate || item.matchedStudent.enrollmentDate,
                isFrozen: nextFrozen,
                accountStatus: nextAccountStatus,
                updatedBy: actor.actorEmail ?? "import",
                lastImportBatchId: batchId,
                lastImportRow: item.preview.rowNumber,
              },
            })
          } else {
            const checkInToken = `tok_${item.generatedCode.toLowerCase()}_${crypto.randomBytes(12).toString("hex")}`
            studentRecord = await tx.student.create({
              data: {
                uniqueCode: item.generatedCode,
                name: f.name,
                phone: f.phone || null,
                email: f.email || null,
                address: f.address || null,
                remark: f.remark || null,
                className: f.className || null,
                levelId: finalLevelId,
                majorId,
                academicYearId: finalYearId,
                academicYear: finalYearLabel,
                parentId,
                guardianContact: legacyGuardian,
                enrollmentDate: f.enrollmentDate || todayStr,
                isFrozen: nextFrozen,
                accountStatus: nextAccountStatus,
                campusId: actor.campusId ?? null,
                checkInToken,
                createdBy: actor.actorEmail ?? "import",
                lastImportBatchId: batchId,
                lastImportRow: item.preview.rowNumber,
              },
            })
          }

          item.preview.entityId = String(studentRecord.id)
          item.preview.after = {
            name: studentRecord.name,
            phone: studentRecord.phone,
            email: studentRecord.email,
            address: studentRecord.address,
            remark: studentRecord.remark,
            className: studentRecord.className,
            levelId: studentRecord.levelId,
            academicYearId: studentRecord.academicYearId,
            parentId: studentRecord.parentId,
            isFrozen: studentRecord.isFrozen,
            accountStatus: studentRecord.accountStatus,
          }

          if (matchedClass) {
            await tx.classEnrollment.upsert({
              where: { studentId_classId: { studentId: studentRecord.id, classId: matchedClass.id } },
              update: { status: "ENROLLED", deletedAt: null },
              create: { studentId: studentRecord.id, classId: matchedClass.id, status: "ENROLLED" },
            })
          }

          if (finalYearId) {
            const enrStatus = f.status ?? "ACTIVE"
            const enrollment = await tx.studentEnrollment.upsert({
              where: { studentId_academicYearId: { studentId: studentRecord.id, academicYearId: finalYearId } },
              update: {
                levelId: finalLevelId,
                classId: matchedClass?.id ?? null,
                className: f.className || null,
                majorId,
                remark: resolveMerge(f.remark, undefined),
                status: enrStatus,
                ...(f.status === "FROZEN" ? { leftAt: todayStr, leftReason: "import", leftRecordedBy: actor.actorEmail ?? "import" } : {}),
                ...(f.status === "INACTIVE" || f.status === "LEFT" || f.status === "TRANSFERRED"
                  ? { inactiveAt: todayStr, inactiveReason: "import" }
                  : {}),
                deletedAt: null,
              },
              create: {
                studentId: studentRecord.id,
                academicYearId: finalYearId,
                campusId: actor.campusId ?? null,
                levelId: finalLevelId,
                classId: matchedClass?.id ?? null,
                className: f.className || null,
                majorId,
                remark: f.remark || null,
                status: enrStatus,
                ...(f.status === "FROZEN" ? { leftAt: todayStr, leftReason: "import", leftRecordedBy: actor.actorEmail ?? "import" } : {}),
                ...(f.status === "INACTIVE" || f.status === "LEFT" || f.status === "TRANSFERRED"
                  ? { inactiveAt: todayStr, inactiveReason: "import" }
                  : {}),
              },
            })

            // Handle INACTIVE / LEFT / TRANSFERRED ending active subject enrollments
            if (f.status === "INACTIVE" || f.status === "LEFT" || f.status === "TRANSFERRED") {
              await tx.studentSubjectEnrollment.updateMany({
                where: { enrollmentId: enrollment.id, status: "ACTIVE", deletedAt: null },
                data: { effectiveTo: todayDate, status: f.status, changedBy: actor.actorEmail ?? "import" },
              })
            } else if (f.hasSubjectsCol) {
              const activeSubjs = await tx.studentSubjectEnrollment.findMany({
                where: { enrollmentId: enrollment.id, status: "ACTIVE", deletedAt: null },
              })
              const activeMap = new Map<string, any>(activeSubjs.map((s: any) => [s.courseId, s]))
              for (const cid of f.courseIds) {
                if (!activeMap.has(cid)) {
                  await tx.studentSubjectEnrollment.create({
                    data: {
                      enrollmentId: enrollment.id,
                      studentId: studentRecord.id,
                      courseId: cid,
                      classId: matchedClass?.id ?? null,
                      academicYearId: finalYearId,
                      campusId: actor.campusId ?? null,
                      effectiveFrom: todayDate,
                      status: "ACTIVE",
                      changedBy: actor.actorEmail ?? "import",
                    },
                  })
                }
              }
              if (options.syncSubjects) {
                const keepSet = new Set(f.courseIds)
                for (const [cid, row] of activeMap.entries()) {
                  if (!keepSet.has(cid)) {
                    await tx.studentSubjectEnrollment.update({
                      where: { id: row.id },
                      data: { effectiveTo: todayDate, status: "DROPPED", changedBy: actor.actorEmail ?? "import" },
                    })
                  }
                }
              }
            }
          }
        }
      },
    }
  }
}
