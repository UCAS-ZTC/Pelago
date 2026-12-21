// Reusable Pelago Department Charter field with AI / default generation and non-destructive overwrite guard.
import { useState } from 'react'
import { Loader2, Sparkles } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { i18n } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import {
  buildDefaultDepartmentCharter,
  type PelagoDepartmentArchetype
} from '../../../../shared/ztc-bots/pelago-department-charter-defaults'
import type { PelagoDepartmentKind } from '../../../../shared/ztc-bots/pelago-department-schema'
import { upsertPelagoDepartment, type PelagoOrgRpcTarget } from './pelago-org-client'

export type DepartmentCharterGenResult = {
  charter: string
  source: 'ai' | 'default'
  archetype: PelagoDepartmentArchetype
  modelLabel: string | null
}

export function generatePelagoDepartmentCharterRpc(
  params: {
    name: string
    kind?: PelagoDepartmentKind
    kindLabel?: string | null
    parentName?: string | null
    locale?: string
  },
  target: PelagoOrgRpcTarget
): Promise<DepartmentCharterGenResult> {
  return callRuntimeRpc(target, 'bots.org.departments.generateCharter', params)
}

export function readActivePelagoLocale(): string {
  return (
    i18n.resolvedLanguage ||
    i18n.language ||
    (typeof navigator !== 'undefined' ? navigator.language : 'en')
  )
}

export function resolveInitialDepartmentCharter(params: {
  name: string
  kind: PelagoDepartmentKind
  kindLabel?: string | null
  parentName?: string | null
  userCharter: string
  autoCharterWhenBlank: boolean
}): { charter: string | null; autoDefaultCharter: string | null; locale: string } {
  const locale = readActivePelagoLocale()
  const trimmed = params.userCharter.trim()
  if (trimmed) {
    return { charter: trimmed, autoDefaultCharter: null, locale }
  }
  if (!params.autoCharterWhenBlank) {
    return { charter: null, autoDefaultCharter: null, locale }
  }
  const { charter } = buildDefaultDepartmentCharter({
    name: params.name,
    kind: params.kind,
    kindLabel: params.kind === 'custom' ? params.kindLabel?.trim() || null : null,
    parentName: params.parentName,
    locale
  })
  return { charter, autoDefaultCharter: charter, locale }
}

/**
 * Runs non-blocking AI charter refinement after a department is created with a blank charter.
 * Uses server-side `ifCharterEquals` compare-and-swap so any manual edit by the user is never overwritten.
 */
export function refineBlankDepartmentCharterAsync(params: {
  deptId: string
  name: string
  kind?: PelagoDepartmentKind
  kindLabel?: string | null
  parentName?: string | null
  fallbackCharter: string
  locale: string
  target: PelagoOrgRpcTarget
  onUpdated: () => Promise<void>
}): void {
  void generatePelagoDepartmentCharterRpc(
    {
      name: params.name,
      kind: params.kind,
      kindLabel: params.kindLabel,
      parentName: params.parentName,
      locale: params.locale
    },
    params.target
  )
    .then(async (res) => {
      if (
        res.source !== 'ai' ||
        !res.charter.trim() ||
        res.charter.trim() === params.fallbackCharter.trim()
      ) {
        return
      }
      await upsertPelagoDepartment(
        {
          deptId: params.deptId,
          name: params.name,
          charter: res.charter.trim(),
          ifCharterEquals: params.fallbackCharter.trim()
        },
        params.target
      )
      await params.onUpdated()
    })
    .catch(() => {
      // Offline or model unavailable: the deterministic default charter remains intact.
    })
}

export function PelagoDepartmentCharterField({
  id,
  deptName,
  kind,
  kindLabel,
  parentName,
  value,
  rows = 3,
  disabled = false,
  target,
  placeholder,
  onChange
}: {
  id: string
  deptName: string
  kind: PelagoDepartmentKind
  kindLabel?: string | null
  parentName?: string | null
  value: string
  rows?: number
  disabled?: boolean
  target: PelagoOrgRpcTarget
  placeholder?: string
  onChange: (next: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [generating, setGenerating] = useState(false)
  const [confirmOverwrite, setConfirmOverwrite] = useState(false)
  const [lastAutoText, setLastAutoText] = useState<string | null>(null)
  const [sourceHint, setSourceHint] = useState<string | null>(null)

  const trimmedName = deptName.trim()
  const isCustomExisting = value.trim().length > 0 && value.trim() !== (lastAutoText?.trim() ?? '')

  const executeGenerate = async () => {
    if (!trimmedName) {
      toast.error(t('ztc.org.dept.nameRequired', 'Enter a department name.'))
      return
    }
    setConfirmOverwrite(false)
    setGenerating(true)
    const locale = readActivePelagoLocale()
    await runWithFinally(
      async () => {
        try {
          const res = await generatePelagoDepartmentCharterRpc(
            {
              name: trimmedName,
              kind,
              kindLabel: kind === 'custom' ? kindLabel || null : null,
              parentName,
              locale
            },
            target
          )
          onChange(res.charter)
          setLastAutoText(res.charter)
          setSourceHint(
            res.source === 'ai'
              ? t(
                  'pelago.dept.charterGeneratedAi',
                  'Drafted with AI ({{model}}). Feel free to edit.',
                  {
                    model: res.modelLabel ?? t('pelago.quotaBar.modelFabric', 'Model Routing Center')
                  }
                )
              : t(
                  'pelago.dept.charterGeneratedDefault',
                  'Filled with default rules (no ready AI model detected). Feel free to edit.'
                )
          )
        } catch {
          const fallback = buildDefaultDepartmentCharter({
            name: trimmedName,
            kind,
            kindLabel,
            parentName,
            locale
          })
          onChange(fallback.charter)
          setLastAutoText(fallback.charter)
          setSourceHint(
            t(
              'pelago.dept.charterGeneratedDefault',
              'Filled with default rules (no ready AI model detected). Feel free to edit.'
            )
          )
        }
      },
      () => setGenerating(false)
    )
  }

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between gap-2">
        <Label htmlFor={id}>{t('ztc.org.dept.charterLabel', 'Charter / Mission')}</Label>
        {confirmOverwrite ? (
          <div className="flex items-center gap-1">
            <span className="text-2xs text-muted-foreground">
              {t('pelago.dept.charterOverwriteAsk', 'Replace existing text?')}
            </span>
            <Button
              type="button"
              size="xs"
              variant="secondary"
              disabled={disabled || generating}
              onClick={() => void executeGenerate()}
            >
              {t('pelago.dept.charterOverwriteConfirm', 'Replace')}
            </Button>
            <Button
              type="button"
              size="xs"
              variant="ghost"
              onClick={() => setConfirmOverwrite(false)}
            >
              {t('ztc.cards.cancel', 'Cancel')}
            </Button>
          </div>
        ) : (
          <Button
            type="button"
            size="xs"
            variant="ghost"
            disabled={disabled || generating || !trimmedName}
            onClick={() => {
              if (isCustomExisting) {
                setConfirmOverwrite(true)
              } else {
                void executeGenerate()
              }
            }}
          >
            {generating ? (
              <Loader2 className="size-3 animate-spin" aria-hidden />
            ) : (
              <Sparkles className="size-3 text-primary" aria-hidden />
            )}
            <span>
              {generating
                ? t('pelago.dept.charterGenerating', 'Drafting…')
                : t('pelago.dept.charterGenerateBtn', 'Generate Charter')}
            </span>
          </Button>
        )}
      </div>
      <Textarea
        id={id}
        rows={rows}
        maxLength={4000}
        disabled={disabled || generating}
        value={value}
        onChange={(e) => {
          setConfirmOverwrite(false)
          setSourceHint(null)
          onChange(e.target.value)
        }}
        placeholder={
          placeholder ??
          t(
            'pelago.dept.charterEmptyHint',
            'Leave blank to auto-fill tailored department rules (AI-drafted when a model is ready, or smart defaults offline).'
          )
        }
      />
      {sourceHint ? <p className="text-2xs text-muted-foreground">{sourceHint}</p> : null}
    </div>
  )
}
