// Compact least-privilege tool & Host MCP preset picker inside the New Bot dialog.
import React, { useId, useState } from 'react'
import { ChevronDown, ChevronRight, ShieldCheck } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store/index'
import {
  PELAGO_ROLE_TOOL_PRESET_IDS,
  type PelagoRoleToolPresetId
} from '../../../../shared/ztc-bots/pelago-role-tool-presets'
import type { NewBotToolPresetController } from './use-new-bot-tool-preset'

function presetLabel(t: Translate, id: PelagoRoleToolPresetId): string {
  switch (id) {
    case 'chief_of_staff':
      return t('w35.toolPreset.roleChief', 'Chief of Staff')
    case 'engineering':
      return t('w35.toolPreset.roleEngineering', 'Engineering')
    case 'content_ops':
      return t('w35.toolPreset.roleContentOps', 'Content & Social Ops')
    case 'research':
      return t('w35.toolPreset.roleResearch', 'Research & Papers')
    case 'operations':
      return t('w35.toolPreset.roleOperations', 'Operations')
    case 'custom_all':
      return t('w35.toolPreset.roleCustomAll', 'Same as company default')
  }
}

export function PelagoNewBotToolPresetPicker({
  controller,
  onDismissDialog
}: {
  controller: NewBotToolPresetController
  onDismissDialog?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const detailsId = useId()
  const [expanded, setExpanded] = useState(false)
  const { presetId, inferredPreset, draft, hostMcps, hasGoogleAccounts, hub } = controller
  const disabledSet = new Set(draft.disabledHostMcpIds)
  const enabledMcps = draft.hostMcpEnabled
    ? hostMcps.filter((server) => !disabledSet.has(server.id))
    : []

  const summaryParts: string[] = []
  if (draft.webAccessEnabled) {
    summaryParts.push(t('w35.toolPreset.capWebBrowser', 'Web & browser'))
  }
  if (draft.googleEnabled) {
    summaryParts.push(t('w35.toolPreset.capGoogle', 'Google'))
  }
  if (draft.hostMcpEnabled) {
    summaryParts.push(
      hostMcps.length > 0
        ? t('w35.toolPreset.capMcpCount', 'Connected tools on this computer ({{enabled}}/{{total}})', {
            enabled: enabledMcps.length,
            total: hostMcps.length
          })
        : t('w35.toolPreset.capMcpAny', 'Connected tools on this computer')
    )
  }
  const skillCount = hub?.sharedSkills.length ?? 0
  if (hub?.defaults?.defaultInheritSharedSkills !== false && skillCount > 0) {
    summaryParts.push(
      t('ztc.shared.newBotBanner.skills', '{{count}} shared skills', { count: skillCount })
    )
  }

  const handleCustomizeDefaults = () => {
    onDismissDialog?.()
    useAppStore.getState().openZtcDashboardPage('shared', { sharedTab: 'defaults' })
  }

  return (
    <div
      data-pelago-tool-preset-picker=""
      className="space-y-2 rounded-lg border border-border/80 bg-muted/20 p-2.5 text-2xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <ShieldCheck className="size-3.5 shrink-0 text-primary" aria-hidden />
          <span className="truncate font-medium text-foreground">
            {t('w35.toolPreset.heading', 'Tools this employee can use')}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            type="button"
            size="xs"
            variant={presetId === 'custom_all' ? 'secondary' : 'outline'}
            data-pelago-tool-preset-inherit-all=""
            onClick={controller.inheritAll}
          >
            {t('w35.toolPreset.inheritAll', 'Same as company default')}
          </Button>
          <Button type="button" size="xs" variant="link-muted" onClick={handleCustomizeDefaults}>
            {t('ztc.shared.newBotBanner.customize', 'Edit company defaults')}
          </Button>
        </div>
      </div>

      <div
        role="radiogroup"
        aria-label={t('w35.toolPreset.heading', 'Tools this employee can use')}
        className="flex flex-wrap gap-1.5"
      >
        {PELAGO_ROLE_TOOL_PRESET_IDS.map((id) => {
          const active = presetId === id
          const recommended = inferredPreset === id && id !== 'custom_all'
          return (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={active}
              data-pelago-tool-preset-option={id}
              onClick={() => controller.selectPreset(id)}
              className={cn(
                'inline-flex cursor-pointer items-center gap-1 rounded-md border px-2 py-1 text-3xs font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                active
                  ? 'border-primary bg-primary/10 text-foreground'
                  : 'border-border/80 bg-card text-muted-foreground hover:border-primary/40 hover:text-foreground'
              )}
            >
              <span>{presetLabel(t, id)}</span>
              {recommended ? (
                <Badge variant="secondary">
                  <span className="text-3xs">{t('w35.toolPreset.recommended', 'Recommended')}</span>
                </Badge>
              ) : null}
            </button>
          )
        })}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2">
        <div className="min-w-0 flex-1 text-muted-foreground">
          <span>{t('w35.toolPreset.previewPrefix', 'Can use: ')}</span>
          <span className="text-foreground">
            {summaryParts.length > 0
              ? summaryParts.join(' · ')
              : t('w35.toolPreset.previewNone', 'Basic file and folder tools only')}
          </span>
        </div>
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={detailsId}
          data-pelago-tool-preset-toggle-details=""
          onClick={() => setExpanded((prev) => !prev)}
          className="inline-flex shrink-0 cursor-pointer items-center gap-1 text-3xs font-medium text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          {expanded ? (
            <ChevronDown className="size-3" aria-hidden />
          ) : (
            <ChevronRight className="size-3" aria-hidden />
          )}
          <span>{t('w35.toolPreset.customizeTools', 'Choose one by one')}</span>
        </button>
      </div>

      {expanded ? (
        <div id={detailsId} className="space-y-2 border-t border-border/60 pt-2">
          <div className="flex flex-wrap gap-3">
            <label className="inline-flex cursor-pointer items-center gap-1.5 text-3xs text-foreground">
              <Checkbox
                checked={draft.webAccessEnabled}
                onCheckedChange={(checked) =>
                  controller.setCapability('webAccessEnabled', checked === true)
                }
              />
              <span>{t('w35.toolPreset.capWebBrowser', 'Web & browser')}</span>
            </label>
            <label className="inline-flex cursor-pointer items-center gap-1.5 text-3xs text-foreground">
              <Checkbox
                checked={draft.googleEnabled}
                onCheckedChange={(checked) =>
                  controller.setCapability('googleEnabled', checked === true)
                }
              />
              <span>
                {t('w35.toolPreset.capGoogle', 'Google')}
                {!hasGoogleAccounts
                  ? ` (${t('w35.toolPreset.notConnected', 'not connected')})`
                  : ''}
              </span>
            </label>
            <label className="inline-flex cursor-pointer items-center gap-1.5 text-3xs text-foreground">
              <Checkbox
                checked={draft.hostMcpEnabled}
                onCheckedChange={(checked) =>
                  controller.setCapability('hostMcpEnabled', checked === true)
                }
              />
              <span>{t('w35.toolPreset.capMcpAny', 'Connected tools on this computer')}</span>
            </label>
          </div>

          {draft.hostMcpEnabled && hostMcps.length > 0 ? (
            <div className="space-y-1">
              <div className="text-3xs font-medium text-muted-foreground">
                {t('w35.toolPreset.hostMcpListLabel', 'Tools connected on this computer')}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {hostMcps.map((server) => {
                  const checked = !disabledSet.has(server.id)
                  return (
                    <label
                      key={server.id}
                      data-pelago-tool-preset-mcp={server.id}
                      className={cn(
                        'inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2 py-1 text-3xs transition-colors',
                        checked
                          ? 'border-border bg-card text-foreground'
                          : 'border-border/60 bg-muted/30 text-muted-foreground'
                      )}
                    >
                      <Checkbox
                        checked={checked}
                        onCheckedChange={(next) =>
                          controller.toggleHostMcp(server.id, next === true)
                        }
                      />
                      <span className="max-w-[12rem] truncate">{server.name}</span>
                    </label>
                  )
                })}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
