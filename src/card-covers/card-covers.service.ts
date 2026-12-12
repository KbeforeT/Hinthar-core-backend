import { Injectable } from "@nestjs/common"
import { IsIn, IsOptional, IsString } from "class-validator"
import { PrismaService } from "../prisma/prisma.service"

export class UpsertCardCoverDto {
  @IsString()
  cardKey: string

  @IsIn(["preset", "image"])
  type: "preset" | "image"

  @IsOptional()
  @IsString()
  id?: string

  @IsOptional()
  @IsString()
  dataUrl?: string
}

@Injectable()
export class CardCoversService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll() {
    const rows = await this.prisma.cardCover.findMany()
    const covers: Record<string, { type: "preset" | "image"; id?: string; dataUrl?: string }> = {}
    for (const row of rows) {
      if (row.coverType === "image") {
        covers[row.cardKey] = { type: "image", dataUrl: row.value }
      } else {
        covers[row.cardKey] = { type: "preset", id: row.value }
      }
    }
    return { covers }
  }

  async upsert(dto: UpsertCardCoverDto) {
    const value = dto.type === "image" ? dto.dataUrl || "" : dto.id || "sky-plaid"
    const row = await this.prisma.cardCover.upsert({
      where: { cardKey: dto.cardKey },
      update: { coverType: dto.type, value },
      create: { cardKey: dto.cardKey, coverType: dto.type, value },
    })
    return {
      cardKey: row.cardKey,
      cover:
        row.coverType === "image"
          ? { type: "image", dataUrl: row.value }
          : { type: "preset", id: row.value },
    }
  }
}
