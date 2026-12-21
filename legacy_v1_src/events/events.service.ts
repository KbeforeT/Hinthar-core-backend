import { Injectable, MessageEvent } from "@nestjs/common"
import { Observable, Subject, interval, map, merge } from "rxjs"

export interface DomainSyncEvent {
  entity: string
  action: string
  ts: number
}

@Injectable()
export class EventsService {
  private readonly subject = new Subject<DomainSyncEvent>()

  emit(entity: string, action: string) {
    this.subject.next({ entity, action, ts: Date.now() })
  }

  stream(): Observable<MessageEvent> {
    const events$ = this.subject.asObservable().pipe(
      map((evt) => ({ data: JSON.stringify(evt) }) as MessageEvent)
    )
    const keepAlive$ = interval(25000).pipe(
      map(() => ({ data: JSON.stringify({ entity: "ping", action: "PING", ts: Date.now() }) }) as MessageEvent)
    )
    return merge(events$, keepAlive$)
  }
}
