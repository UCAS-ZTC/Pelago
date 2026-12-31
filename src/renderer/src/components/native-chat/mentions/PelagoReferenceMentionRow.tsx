// Compact autocomplete option row for `pelago://` entities and 30-min scratch clips (0 raw hex).
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { artifactReferenceSubtitle } from './pelago-artifact-reference-words'
import type { PelagoReferenceCandidate } from '../../../../../shared/references/pelago-reference-contracts'
import {
  PELAGO_REFERENCE_KIND_ICONS,
  pelagoReferenceKindLabel
} from './pelago-reference-kind-icons'

function formatScratchKindLabel(rawKind: unknown, t: Translate): string {
  switch (rawKind) {
    case 'file':
      return t('pelago.references.scratchKinds.file', 'File')
    case 'web':
      return t('pelago.references.scratchKinds.web', 'Web')
    case 'image':
      return t('pelago.references.scratchKinds.image', 'Image')
    default:
      return t('pelago.references.scratchKinds.text', 'Text')
  }
}

function formatCandidateDisplay(
  candidate: PelagoReferenceCandidate,
  t: Translate
): { title: string; subtitle?: string } {
  const meta = candidate.meta
  if (candidate.kind === 'scratch') {
    const scratchKind = typeof meta?.scratchKind === 'string' ? meta.scratchKind : null
    const lifecycleKind = typeof meta?.lifecycleKind === 'string' ? meta.lifecycleKind : null
    const minsLeft = typeof meta?.minsLeft === 'number' ? meta.minsLeft : null
    if (scratchKind || lifecycleKind) {
      const kindText = formatScratchKindLabel(scratchKind, t)
      const lifeText =
        lifecycleKind === 'cited' || meta?.citedAt
          ? t('pelago.references.scratchPreserved', 'Cited · Preserved')
          : minsLeft !== null
            ? t('pelago.references.scratchMinutesLeft', '{{minutes}}m left', {
                minutes: minsLeft
              })
            : t('pelago.references.scratchPinned', 'Pinned')
      return { title: candidate.title, subtitle: `${kindText} · ${lifeText}` }
    }
    if (candidate.subtitle) {
      const m = /^(text|file|web|image)\s*\|\s*(?:(\d+)m left|(cited\s*·\s*preserved)|(pinned))$/i.exec(
        candidate.subtitle.trim()
      )
      if (m) {
        const kindText = formatScratchKindLabel(m[1]!.toLowerCase(), t)
        const lifeText = m[3]
          ? t('pelago.references.scratchPreserved', 'Cited · Preserved')
          : m[2]
            ? t('pelago.references.scratchMinutesLeft', '{{minutes}}m left', {
                minutes: Number(m[2])
              })
            : t('pelago.references.scratchPinned', 'Pinned')
        return { title: candidate.title, subtitle: `${kindText} · ${lifeText}` }
      }
    }
  }
  if (candidate.kind === 'chat') {
    const botName =
      typeof meta?.botName === 'string' && meta.botName
        ? meta.botName
        : candidate.subtitle?.startsWith('with ')
          ? candidate.subtitle.slice(5).trim()
          : null
    const isBotHome =
      meta?.chatType === 'bot-home' || (botName !== null && candidate.title === `${botName} Home Chat`)
    return {
      title:
        isBotHome && botName
          ? t('pelago.references.botHomeChatTitle', '{{name}} Home Chat', { name: botName })
          : candidate.title,
      subtitle: botName
        ? t('pelago.references.chatWithBot', 'with {{name}}', { name: botName })
        : candidate.subtitle
    }
  }
  if (candidate.kind === 'memory') {
    const scopeType = typeof meta?.memoryScopeType === 'string' ? meta.memoryScopeType : null
    const ownerName =
      typeof meta?.ownerName === 'string' && meta.ownerName
        ? meta.ownerName
        : candidate.subtitle?.startsWith('employee:')
          ? candidate.subtitle.slice('employee:'.length).trim()
          : null
    if (scopeType === 'shared' || candidate.subtitle === 'company:shared') {
      return {
        title: t('pelago.references.sharedMemoryTitle', 'Company Shared Memory'),
        subtitle: t('pelago.references.sharedMemoryScope', 'Company Shared')
      }
    }
    if (ownerName) {
      return {
        title:
          candidate.title === `${ownerName} Memory`
            ? t('pelago.references.employeeMemoryTitle', '{{name}} Memory', { name: ownerName })
            : candidate.title,
        subtitle: t('pelago.references.employeeMemoryScope', 'Employee · {{name}}', {
          name: ownerName
        })
      }
    }
  }
  if (candidate.kind === 'artifact' && candidate.subtitle) {
    return {
      title: candidate.title,
      subtitle: artifactReferenceSubtitle(candidate.subtitle, t)
    }
  }
  return { title: candidate.title, subtitle: candidate.subtitle }
}

export function PelagoReferenceMentionRow({
  candidate
}: {
  candidate: PelagoReferenceCandidate
}): React.JSX.Element {
  const t = useTranslate()
  const Icon = PELAGO_REFERENCE_KIND_ICONS[candidate.kind]
  const kindLabel = pelagoReferenceKindLabel(candidate.kind, t)
  const { title, subtitle } = formatCandidateDisplay(candidate, t)

  return (
    <>
      <Icon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
      <span className="flex min-w-0 flex-1 items-baseline gap-1.5">
        <span className="min-w-0 truncate font-medium text-foreground">{title}</span>
        {subtitle ? (
          <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{subtitle}</span>
        ) : null}
      </span>
      <span className="shrink-0 rounded-sm bg-muted px-1 py-0.5 text-2xs text-muted-foreground">
        {kindLabel}
      </span>
    </>
  )
}
