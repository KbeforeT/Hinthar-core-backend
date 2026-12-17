import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common"
import { getSchoolTimeParts, schoolMonth } from "../common/utils/date.util"
import { PeriodRecordsService, previousMonthKey } from "./period-records.service"

/**
 * Automatic month-end record generator:
 * Runs at 00:05 Asia/Yangon on the 1st of every month to generate the previous month's
 * SCHOOL, STUDENT, and TEACHER PeriodRecords (idempotent via unique key).
 */
@Injectable()
export class PeriodRecordsScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PeriodRecordsScheduler.name)
  private timer: NodeJS.Timeout | null = null
  private lastRunMonthKey: string | null = null

  constructor(private readonly records: PeriodRecordsService) {}

  onModuleInit() {
    if (process.env.DISABLE_PERIOD_SCHEDULER === "true") return
    this.timer = setInterval(() => {
      void this.tick()
    }, 60_000)
    this.timer.unref?.()
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  async tick(now = new Date()): Promise<boolean> {
    const parts = getSchoolTimeParts(now)
    const day = Number(parts.date.slice(8, 10))
    if (day !== 1 || parts.hour !== 0 || parts.minute < 5 || parts.minute > 10) {
      return false
    }
    const targetMonth = previousMonthKey(schoolMonth(now))
    if (this.lastRunMonthKey === targetMonth) return false
    this.lastRunMonthKey = targetMonth

    try {
      const res = await this.records.generateMonthRecords(targetMonth)
      this.logger.log(`Auto-generated ${targetMonth} PeriodRecords: ${res.createdOrUpdated} saved`)
      return true
    } catch (err) {
      this.lastRunMonthKey = null
      this.logger.error(`Auto-generate ${targetMonth} failed: ${err instanceof Error ? err.message : String(err)}`)
      return false
    }
  }
}
