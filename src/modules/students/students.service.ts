import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common"
import crypto from "crypto"
import QRCode from "qrcode"
import { PrismaService } from "../../prisma/prisma.service"
import {
  BulkImportStudentsDto,
  CreateStudentDto,
  FreezeStudentDto,
} from "./dto/students.dto"

@Injectable()
export class StudentsService {
  constructor(private readonly prisma: PrismaService) {}

  private async generateQrData(token: string): Promise<string> {
    return QRCode.toDataURL(token, {
      width: 320,
      margin: 2,
      color: { dark: "#09090b", light: "#ffffff" },
    })
  }

  async findAll() {
    const students = await this.prisma.student.findMany({
      omit: { qrCodeData: true },
      orderBy: { uniqueCode: "asc" },
    })
    return { students }
  }

  async create(dto: CreateStudentDto) {
    const uniqueCode = dto.uniqueCode.trim().toUpperCase()
    const name = dto.name.trim()
    const className = dto.className?.trim() || null
    const phone = dto.phone?.trim() || null

    const existing = await this.prisma.student.findUnique({ where: { uniqueCode } })
    if (existing) {
      throw new ConflictException(`Student code ${uniqueCode} already exists.`)
    }

    const checkInToken = `tok_${uniqueCode.toLowerCase()}_${crypto.randomBytes(4).toString("hex")}`
    const qrCodeData = await this.generateQrData(checkInToken)

    const student = await this.prisma.student.create({
      data: {
        uniqueCode,
        name,
        className,
        phone,
        checkInToken,
        qrCodeData,
      },
    })

    return { student }
  }

  async bulkImport(dto: BulkImportStudentsDto) {
    if (!dto.students || dto.students.length === 0) {
      throw new BadRequestException("No valid student rows provided.")
    }

    let imported = 0
    for (const row of dto.students) {
      if (!row.uniqueCode || !row.name) continue
      const uniqueCode = row.uniqueCode.trim().toUpperCase()
      const token =
        row.checkInToken?.trim() ||
        `tok_${uniqueCode.toLowerCase()}_${crypto.randomBytes(4).toString("hex")}`
      const qrCodeData = await this.generateQrData(token)

      await this.prisma.student.upsert({
        where: { uniqueCode },
        update: {
          name: row.name.trim(),
          className: row.className?.trim() || null,
          phone: row.phone?.trim() || null,
          checkInToken: token,
          qrCodeData,
        },
        create: {
          uniqueCode,
          name: row.name.trim(),
          className: row.className?.trim() || null,
          phone: row.phone?.trim() || null,
          checkInToken: token,
          qrCodeData,
        },
      })
      imported++
    }

    return { imported }
  }

  async rotateToken(id: number) {
    const existing = await this.prisma.student.findUnique({ where: { id } })
    if (!existing) {
      throw new NotFoundException("Student not found.")
    }

    const checkInToken = `tok_${existing.uniqueCode.toLowerCase()}_${crypto.randomBytes(4).toString("hex")}`
    const qrCodeData = await this.generateQrData(checkInToken)

    const student = await this.prisma.student.update({
      where: { id },
      data: {
        checkInToken,
        qrCodeData,
        isTokenActive: true,
      },
    })

    return { student }
  }

  async setFrozen(id: number, dto: FreezeStudentDto) {
    const existing = await this.prisma.student.findUnique({ where: { id } })
    if (!existing) {
      throw new NotFoundException("Student not found.")
    }

    const student = await this.prisma.student.update({
      where: { id },
      data: { isFrozen: dto.isFrozen },
    })

    return { student }
  }
}
