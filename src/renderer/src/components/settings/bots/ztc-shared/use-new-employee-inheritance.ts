// The three things new employees take over from the company, with who uses them now, and the switch that is saved at once.
import { useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import type { Bot } from '../../../../../../shared/bot-types'
import {
  ztcBotSharedMemoryEnabled,
  ztcBotSharedSkillsEnabled,
  ztcBotSharedSoulEnabled
} from '../../../../../../shared/ztc-bots/ztc-shared-bot-contract'
import type { ZtcSharedBotDefaults } from '../../../../../../shared/ztc-bots/ztc-shared-defaults-schema'
import { saveZtcSharedDefaults, type ZtcSharedRuntimeTarget } from './ztc-shared-bot-client'

type InheritanceKey =
  | 'defaultInheritSharedSoul'
  | 'defaultInheritSharedMemory'
  | 'defaultInheritSharedSkills'

export type NewEmployeeInheritanceRow = {
  key: InheritanceKey
  label: string
  /** "3/5": employees who use it now, of all who are not paused. */
  inUse: string
  checked: boolean
  toggle: () => void
}

const NO_BOTS: readonly Bot[] = []

export function useNewEmployeeInheritance({
  target,
  bots = NO_BOTS,
  defaults,
  onUpdated
}: {
  target?: ZtcSharedRuntimeTarget
  bots?: readonly Bot[]
  defaults: ZtcSharedBotDefaults
  onUpdated: (next: ZtcSharedBotDefaults) => void
}): { rows: NewEmployeeInheritanceRow[]; isSaving: boolean } {
  const t = useTranslate()
  const [savingToken, setSavingToken] = useState<string | null>(null)
  const targetKey = target?.kind === 'environment' ? `env:${target.environmentId}` : 'local'
  const shownTarget = useRef<string | null>(targetKey)
  useEffect(() => {
    shownTarget.current = targetKey
    return () => {
      shownTarget.current = null
    }
  }, [targetKey])
  const active = useMemo(() => bots.filter((bot) => !bot.paused), [bots])

  const save = async (key: InheritanceKey, checked: boolean): Promise<void> => {
    const token = `${targetKey}:${key}`
    const isShown = (): boolean => shownTarget.current === targetKey
    setSavingToken(token)
    await runWithFinally(
      async () => {
        try {
          // Only the one value is sent, so a change made elsewhere at the same time stays.
          const saved = await saveZtcSharedDefaults({ [key]: checked }, target)
          if (isShown()) {
            onUpdated(saved.defaults)
            toast.success(t('ztc.shared.defaults.saved', 'Default settings for new employees saved'))
          }
        } catch (err: unknown) {
          if (isShown()) {
            toast.error(
              err instanceof Error
                ? err.message
                : t('ztc.shared.defaults.saveFailed', 'Could not save defaults')
            )
          }
        }
      },
      () => setSavingToken((now) => (now === token ? null : now))
    )
  }
  const row = (
    key: InheritanceKey,
    label: string,
    isUsing: (bot: Bot) => boolean
  ): NewEmployeeInheritanceRow => {
    const checked = defaults[key] !== false
    return {
      key,
      label,
      inUse: `${active.filter(isUsing).length}/${active.length}`,
      checked,
      toggle: () => void save(key, !checked)
    }
  }

  return {
    rows: [
      row(
        'defaultInheritSharedSoul',
        t('pelago.page.companyPolicies', 'Company policies'),
        ztcBotSharedSoulEnabled
      ),
      row(
        'defaultInheritSharedMemory',
        t('ztc.shared.tabMemory', 'Shared Memory'),
        ztcBotSharedMemoryEnabled
      ),
      row(
        'defaultInheritSharedSkills',
        t('pelago.shared.rail.skillsRow', 'Shared Skills'),
        ztcBotSharedSkillsEnabled
      )
    ],
    isSaving: savingToken?.startsWith(`${targetKey}:`) === true
  }
}
