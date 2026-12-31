// How each company tool is doing: what the last try or use said, who used it last, how often in a week, who added it.
// Kept in one small file without any secret. Noting a result is cheap: writes are gathered.
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import * as z from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import {
  PELAGO_COMPANY_TOOL_PROBLEMS,
  type PelagoCompanyToolKind,
  type PelagoCompanyToolProblem,
  type PelagoCompanyToolRow
} from '../../../shared/ztc-bots/pelago-company-tool'
import { stageCredentialFile } from '../../credentials/credential-file-io'
import { getProfileUserDataPath } from '../../orca-profiles/profile-storage-paths'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import { subscribePelagoVaultChanges } from '../pelago-vault/pelago-credential-vault-proxy-resolver'
import { collectAllPelagoCredentialVaultSecrets } from '../pelago-vault/pelago-credential-vault-store'

export type CompanyToolRef = { kind: PelagoCompanyToolKind; id: string }
export type CompanyToolResult = {
  ok: boolean
  problem?: PelagoCompanyToolProblem
  detail?: string
  /** Set for a use by an employee, not for a try. */
  use?: { botId: string; name: string }
}

const WRITE_AFTER_MS = 2_000
const MAX_DETAIL = 300
const DAYS = 7

const RecordSchema = lazyZodSchema(() =>
  z.object({
    ok: z.boolean().nullable(),
    problem: z.enum(PELAGO_COMPANY_TOOL_PROBLEMS).nullable(),
    detail: z.string().nullable(),
    checkedAt: z.number().nullable(),
    lastUse: z.object({ at: z.number(), employee: z.string(), ok: z.boolean() }).nullable(),
    uses: z.record(z.string(), z.number()),
    addedBy: z.object({ botId: z.string(), name: z.string() }).nullable(),
    addedAt: z.number().nullable()
  })
)
type ToolRecord = z.infer<typeof RecordSchema>

export type CompanyToolStatus = Pick<
  PelagoCompanyToolRow,
  'state' | 'problem' | 'detail' | 'checkedAt' | 'lastUse' | 'recentUses' | 'addedBy' | 'addedAt'
>

const keyOf = ({ kind, id }: CompanyToolRef): string => `${kind}:${id}`
const empty = (): ToolRecord => ({
  ok: null, problem: null, detail: null, checkedAt: null, lastUse: null, uses: {}, addedBy: null, addedAt: null
})
const dayOf = (at: number): string => {
  const date = new Date(at)
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((part) => String(part).padStart(2, '0')).join('-')
}
const recentDays = (now: number): Set<string> => {
  const days = Array.from({ length: DAYS }, (_unused, back) => {
    const date = new Date(now)
    date.setDate(date.getDate() - back)
    return dayOf(date.getTime())
  })
  return new Set(days)
}

export class CompanyToolStates {
  private readonly records = new Map<string, ToolRecord>()
  private readonly trying = new Map<string, number>()
  private loaded: Promise<void> | null = null
  /** Settled at the first use, never by a write that comes later. Null: nowhere to keep it. */
  private path: string | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private listener: () => void = () => {}

  constructor(
    private readonly filePath: () => string,
    private readonly secrets: () => Promise<readonly string[]>
  ) {}

  onChange(listener: () => void): void {
    this.listener = listener
  }

  note(tool: CompanyToolRef, result: CompanyToolResult): void {
    const at = Date.now()
    this.change(tool, (record) => {
      const isNews = record.ok !== result.ok || (!result.ok && record.problem !== (result.problem ?? 'other'))
      record.ok = result.ok
      record.problem = result.ok ? null : (result.problem ?? 'other')
      // A use that works says nothing new about the machine or the tools a try found.
      record.detail = result.detail?.slice(0, 2 * MAX_DETAIL) ?? (isNews ? null : record.detail)
      record.checkedAt = at
      if (result.use) {
        const day = dayOf(at)
        record.lastUse = { at, employee: result.use.name, ok: result.ok }
        record.uses = Object.fromEntries(
          Object.entries({ ...record.uses, [day]: (record.uses[day] ?? 0) + 1 }).filter(([known]) => recentDays(at).has(known))
        )
      }
      return isNews
    })
  }

  added(tool: CompanyToolRef, by: { botId: string; name: string } | null): void {
    this.change(tool, (record) => {
      record.addedBy ??= by
      record.addedAt ??= Date.now()
      return true
    })
  }

  setTrying(tool: CompanyToolRef, isTrying: boolean): void {
    // In order with the results: the end of a try shows what it found, not what was there before.
    void this.whenLoaded(() => {
      const key = keyOf(tool)
      const running = (this.trying.get(key) ?? 0) + (isTrying ? 1 : -1)
      void (running > 0 ? this.trying.set(key, running) : this.trying.delete(key))
      this.tell()
    })
  }

  forget(tool: CompanyToolRef): void {
    void this.whenLoaded(() => {
      if (this.records.delete(keyOf(tool))) {
        this.writeSoon()
        this.tell()
      }
    })
  }

  async statusOf(tools: readonly CompanyToolRef[]): Promise<CompanyToolStatus[]> {
    await this.load()
    const secrets = await this.secrets().catch(() => [])
    const days = recentDays(Date.now())
    return tools.map((tool) => {
      const key = keyOf(tool)
      const record = this.records.get(key) ?? empty()
      return {
        state: this.trying.has(key) ? 'trying' : record.ok === null ? 'not_tried' : record.ok ? 'works' : 'fails',
        problem: record.problem,
        detail: clean(record.detail, secrets),
        checkedAt: record.checkedAt,
        lastUse: record.lastUse && { ...record.lastUse },
        recentUses: Object.entries(record.uses).reduce((sum, [day, count]) => sum + (days.has(day) ? count : 0), 0),
        addedBy: record.addedBy && { ...record.addedBy },
        addedAt: record.addedAt
      }
    })
  }

  /** Secret-free read of recorded states only (never reads vault secrets or exposes raw detail). */
  async recordedStatusOf(
    tools: readonly CompanyToolRef[]
  ): Promise<{ state: PelagoCompanyToolRow['state']; problem: PelagoCompanyToolProblem | null; checkedAt: number | null }[]> {
    await this.load()
    return tools.map((tool) => {
      const key = keyOf(tool)
      const record = this.records.get(key) ?? empty()
      return {
        state: this.trying.has(key)
          ? 'trying'
          : record.ok === null
            ? 'not_tried'
            : record.ok
              ? 'works'
              : 'fails',
        problem: record.problem,
        checkedAt: record.checkedAt
      }
    })
  }

  /** Writes now what is still gathered; before the app ends, too. */
  async flush(): Promise<void> {
    if (!this.timer) {
      return
    }
    clearTimeout(this.timer)
    this.timer = null
    if (this.path === null) {
      return
    }
    const secrets = await this.secrets().catch(() => [])
    for (const record of this.records.values()) {
      record.detail = clean(record.detail, secrets)
    }
    const text = JSON.stringify({ version: 1, tools: Object.fromEntries(this.records) })
    await stageCredentialFile(this.path, Buffer.from(text, 'utf8'), { durable: false, createDirectory: true })
  }

  private change(tool: CompanyToolRef, change: (record: ToolRecord) => boolean): void {
    void this.whenLoaded(() => {
      const record = this.records.get(keyOf(tool)) ?? empty()
      this.records.set(keyOf(tool), record)
      const isNews = change(record)
      this.writeSoon()
      if (isNews) {
        this.tell()
      }
    })
  }

  private async whenLoaded(work: () => void): Promise<void> {
    try {
      await this.load()
      work()
    } catch (error) {
      console.warn('[company-tools] the state of a tool could not be noted', error)
    }
  }

  private load(): Promise<void> {
    if (!this.loaded) {
      try {
        this.path = this.filePath()
      } catch {
        this.path = null
      }
      this.loaded = this.read(this.path).catch(() => undefined)
    }
    return this.loaded
  }

  private async read(path: string | null): Promise<void> {
    if (path === null) {
      return
    }
    const text = await readFile(path, 'utf8')
    const { tools } = z.object({ tools: z.record(z.string(), z.unknown()) }).parse(JSON.parse(text))
    for (const [key, value] of Object.entries(tools)) {
      const parsed = RecordSchema.safeParse(value)
      if (parsed.success) {
        this.records.set(key, parsed.data)
      }
    }
  }

  private writeSoon(): void {
    this.timer ??= setTimeout(() => {
      // The table also shows uses, which are told together.
      this.tell()
      void this.flush().catch((error: unknown) => {
        console.warn('[company-tools] the state of the tools could not be saved', error)
      })
    }, WRITE_AFTER_MS)
    this.timer.unref?.()
  }

  private tell(): void {
    try {
      this.listener()
    } catch {
      // A window that cannot be told does not hold the tool up.
    }
  }
}

function clean(detail: string | null, secrets: readonly string[]): string | null {
  return detail && scrubDirectToolText(detail, [...secrets]).slice(0, MAX_DETAIL)
}

const states = new CompanyToolStates(
  () => join(getProfileUserDataPath(), 'pelago-company-tools.json'),
  () => collectAllPelagoCredentialVaultSecrets()
)
let isListening = false

/** Listens from the first use on, so that loading a tool that notes results starts nothing. */
export function companyToolStates(): CompanyToolStates {
  if (!isListening) {
    isListening = true
    subscribePelagoVaultChanges((reason, id) => {
      if (reason === 'deleted' && id) {
        states.forget({ kind: 'web_service', id })
        states.forget({ kind: 'computer', id })
      }
    })
  }
  return states
}

/** What a try or a use says about the tool itself. Never throws and does not wait. A command that ends with an error,
 *  or an address that answers "not found", is no failure of the tool: note it as ok. */
export function noteToolResult(tool: CompanyToolRef, result: CompanyToolResult): void {
  companyToolStates().note(tool, result)
}
