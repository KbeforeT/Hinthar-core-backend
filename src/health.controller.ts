import { Controller, Get, ServiceUnavailableException } from "@nestjs/common"
import { ApiTags } from "@nestjs/swagger"
import { SkipThrottle } from "@nestjs/throttler"
import { SCHOOL_TIME_ZONE, schoolDate } from "./common/utils/date.util"
import { PrismaService } from "./prisma/prisma.service"

@ApiTags("health")
@SkipThrottle()
@Controller("health")
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Get("live")
  live() {
    return {
      status: "ok",
      uptime: Math.round(process.uptime()),
      timeZone: SCHOOL_TIME_ZONE,
      timestamp: new Date().toISOString(),
    }
  }

  @Get("ready")
  async ready() {
    const start = Date.now()
    try {
      await this.prisma.$queryRaw`SELECT 1`
      return {
        status: "ok",
        database: "up",
        dbLatencyMs: Date.now() - start,
        uptime: Math.round(process.uptime()),
        timeZone: SCHOOL_TIME_ZONE,
        schoolDate: schoolDate(),
        timestamp: new Date().toISOString(),
      }
    } catch {
      throw new ServiceUnavailableException({
        status: "degraded",
        database: "down",
        dbLatencyMs: Date.now() - start,
        uptime: Math.round(process.uptime()),
        timeZone: SCHOOL_TIME_ZONE,
        timestamp: new Date().toISOString(),
      })
    }
  }

  @Get()
  async check() {
    return this.ready()
  }
}
