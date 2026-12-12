import { Controller, Get, ServiceUnavailableException } from "@nestjs/common"
import { SkipThrottle } from "@nestjs/throttler"
import { PrismaService } from "./prisma/prisma.service"

@SkipThrottle()
@Controller("health")
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async check() {
    try {
      await this.prisma.$queryRaw`SELECT 1`
      return { status: "ok", uptime: Math.round(process.uptime()) }
    } catch {
      throw new ServiceUnavailableException({ status: "db_unavailable" })
    }
  }
}
