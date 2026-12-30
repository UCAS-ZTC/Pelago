// After the owner answered the sheet of a tool in this chat, its place is taken by where the tool stands now: being
// tried, working, or what is wrong. It is read from the same list as the table, whoever gave the answer and where.
import { useEffect, useSyncExternalStore } from 'react'
import { X } from 'lucide-react'
import { CompanyToolState } from '@/components/company-tool/CompanyToolState'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useCompanyToolRows } from '@/lib/company-tool/use-company-tool-rows'
import { useAppStore } from '@/store'
import type { PelagoCompanyToolRow } from '../../../../shared/ztc-bots/pelago-company-tool'
import {
  PELAGO_COMPANY_TOOL_ACTION,
  readCompanyToolRequest
} from '../../../../shared/ztc-bots/pelago-company-tool-request'
import type { PelagoGovernanceProposalRecord } from '../../../../shared/ztc-bots/pelago-governance-contract'

type Asked = {
  proposalId: string
  kind: PelagoCompanyToolRow['kind']
  name: string
  /** The tool that was to be changed. */
  changesId: string | null
  askedAt: number
}

const NONE: readonly Asked[] = []
const askedInChat = new Map<string, readonly Asked[]>()
const listeners = new Set<() => void>()

function setAsked(sessionId: string, asked: readonly Asked[]): void {
  askedInChat.set(sessionId, asked)
  listeners.forEach((listener) => listener())
}
function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
export function resetAskedToolsForTests(): void {
  askedInChat.clear()
}

function rowOf(asked: Asked, rows: readonly PelagoCompanyToolRow[]): PelagoCompanyToolRow | null {
  const saved = rows.filter(({ state }) => state !== 'waiting_for_owner')
  return (
    saved.find((row) =>
      asked.changesId
        ? row.id === asked.changesId
        : row.kind === asked.kind &&
          row.name === asked.name &&
          (row.addedAt === null || row.addedAt >= asked.askedAt)
    ) ?? null
  )
}

export function PelagoAnsweredTools({
  sessionId,
  waiting,
  isAlone
}: {
  sessionId: string
  /** What this chat waits for now; null while that is not known. */
  waiting: readonly PelagoGovernanceProposalRecord[] | null
  /** Nothing else stands above the message box: it keeps the margins of the chat itself. */
  isAlone: boolean
}): React.JSX.Element | null {
  const asked = useSyncExternalStore(subscribe, () => askedInChat.get(sessionId) ?? NONE)
  useEffect(() => {
    const known = new Set(asked.map(({ proposalId }) => proposalId))
    const fresh = (waiting ?? []).flatMap((proposal): Asked[] => {
      const request =
        proposal.action === PELAGO_COMPANY_TOOL_ACTION && !known.has(proposal.proposalId)
          ? readCompanyToolRequest(proposal.payloadJson)
          : null
      return request
        ? [
            {
              proposalId: proposal.proposalId,
              kind: request.draft.kind,
              name: request.draft.name,
              changesId: request.changes?.id ?? null,
              askedAt: proposal.createdAt
            }
          ]
        : []
    })
    if (fresh.length > 0) {
      setAsked(sessionId, [...asked, ...fresh])
    }
  }, [asked, sessionId, waiting])
  const answered = waiting
    ? asked.filter(({ proposalId }) => !waiting.some((entry) => entry.proposalId === proposalId))
    : NONE
  return answered.length > 0 ? (
    <AnsweredToolList
      answered={answered}
      isAlone={isAlone}
      onDismiss={(proposalId) =>
        setAsked(
          sessionId,
          asked.filter((entry) => entry.proposalId !== proposalId)
        )
      }
    />
  ) : null
}

function AnsweredToolList({
  answered,
  isAlone,
  onDismiss
}: {
  answered: readonly Asked[]
  isAlone: boolean
  onDismiss: (proposalId: string) => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const { rows } = useCompanyToolRows()
  // One that was refused has no line, and nothing is said about it.
  const shown = answered.flatMap((asked) => {
    const row = rows ? rowOf(asked, rows) : null
    return row ? [{ asked, row }] : []
  })
  if (shown.length === 0) {
    return null
  }
  return (
    <ul
      className={cn(
        'flex min-w-0 flex-col gap-2',
        isAlone && 'mx-auto w-full max-w-(--chat-content-max-width) shrink-0 px-3 pt-2 sm:px-4'
      )}
    >
      {shown.map(({ asked, row }) => (
        <li
          key={asked.proposalId}
          data-pelago-answered-tool={row.id}
          className="flex min-w-0 flex-wrap items-start gap-x-3 gap-y-1.5 rounded-lg border border-border bg-muted/20 p-2.5"
        >
          <div className="min-w-0 flex-1 basis-40">
            <p className="break-words text-xs font-semibold text-foreground">{row.name}</p>
            <CompanyToolState tool={row} />
          </div>
          <div className="flex items-center gap-1">
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() =>
                useAppStore.getState().openZtcDashboardPage('shared', { sharedTab: 'vault' })
              }
            >
              {t('pelago.companyTool.table.open', 'See the table of tools')}
            </Button>
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              aria-label={t('components.native-chat.notices.dismiss', 'Dismiss')}
              onClick={() => onDismiss(asked.proposalId)}
            >
              <X aria-hidden />
            </Button>
          </div>
        </li>
      ))}
    </ul>
  )
}
