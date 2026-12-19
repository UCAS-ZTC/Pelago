// Reusable accent swatch picker, member chip selector, header & delete confirm controls for departments.
import { Loader2, MessageSquare, Plus, RefreshCw, Trash2, UserPlus } from 'lucide-react'
import { BotAvatar } from '@/components/bots/BotAvatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../shared/bot-types'
import {
  PELAGO_DEPARTMENT_ACCENTS,
  type PelagoDepartmentAccent,
  type PelagoDepartmentRecord
} from '../../../../shared/ztc-bots/pelago-department-schema'
import type { ResolvedPelagoOrgTerminology } from '../../../../shared/ztc-bots/pelago-org-terminology'
import { departmentAccentBarClass, departmentKindDisplayLabel } from './pelago-org-display'

export function DepartmentInspectorHeader({
  department,
  accentToken,
  terms,
  syncing,
  canAddSubDept,
  onOpenChannel,
  onSyncChannel,
  onAddSubDept,
  onAddEmployee
}: {
  department: PelagoDepartmentRecord
  accentToken: PelagoDepartmentAccent
  terms: ResolvedPelagoOrgTerminology
  syncing: boolean
  canAddSubDept: boolean
  onOpenChannel: (groupId: string) => void
  onSyncChannel: () => void
  onAddSubDept: () => void
  onAddEmployee?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <>
      <div className={cn('h-1.5 w-full shrink-0', departmentAccentBarClass(accentToken))} />
      <div className="flex flex-col gap-2 border-b border-border px-4 py-3 pr-10">
        <div className="flex items-center gap-2">
          <h3 className="truncate text-sm font-semibold text-foreground">{department.name}</h3>
          <Badge variant="secondary">{departmentKindDisplayLabel(department, terms, t)}</Badge>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {onAddEmployee ? (
            <Button size="xs" variant="default" onClick={onAddEmployee}>
              <UserPlus className="size-3" />
              <span>{t('pelago.dept.newEmployeeBtn', 'New Employee')}</span>
            </Button>
          ) : null}
          {department.linkedGroupId ? (
            <Button
              size="xs"
              variant="secondary"
              onClick={() => onOpenChannel(department.linkedGroupId!)}
            >
              <MessageSquare className="size-3" />
              <span>{t('ztc.org.dept.openChannel', 'Open Channel')}</span>
            </Button>
          ) : null}
          <Button size="xs" variant="outline" disabled={syncing} onClick={onSyncChannel}>
            <RefreshCw className={cn('size-3', syncing && 'animate-spin')} />
            <span>
              {department.linkedGroupId
                ? t('ztc.org.dept.syncChannel', 'Sync Channel')
                : t('ztc.org.dept.activateChannel', 'Activate Channel')}
            </span>
          </Button>
          <Button size="xs" variant="outline" disabled={!canAddSubDept} onClick={onAddSubDept}>
            <Plus className="size-3" />
            <span>{t('ztc.org.dept.addSubShort', 'Sub-unit')}</span>
          </Button>
        </div>
      </div>
    </>
  )
}

const ACCENT_LABEL_SPEC: Record<PelagoDepartmentAccent, { key: string; fallback: string }> = {
  primary: { key: 'ztc.org.dept.accentPrimary', fallback: 'Brand' },
  'chart-1': { key: 'ztc.org.dept.accentTeal', fallback: 'Teal' },
  'chart-2': { key: 'ztc.org.dept.accentIndigo', fallback: 'Indigo' },
  'chart-3': { key: 'ztc.org.dept.accentAmber', fallback: 'Amber' },
  'chart-4': { key: 'ztc.org.dept.accentEmerald', fallback: 'Emerald' },
  'chart-5': { key: 'ztc.org.dept.accentRose', fallback: 'Rose' },
  muted: { key: 'ztc.org.dept.accentNeutral', fallback: 'Neutral' }
}

export function DepartmentAccentSwatches({
  value,
  onChange
}: {
  value: PelagoDepartmentAccent
  onChange: (token: PelagoDepartmentAccent) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="flex items-center justify-between gap-2">
      <Label>{t('ztc.org.dept.accentLabel', 'Accent Color')}</Label>
      <div className="flex items-center gap-1.5">
        {PELAGO_DEPARTMENT_ACCENTS.map((token) => {
          const spec = ACCENT_LABEL_SPEC[token]
          return (
            <button
              key={token}
              type="button"
              title={t(spec.key, spec.fallback)}
              aria-label={t(spec.key, spec.fallback)}
              aria-pressed={value === token}
              onClick={() => onChange(token)}
              className={cn(
                'flex size-5 items-center justify-center rounded-full transition-opacity focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring motion-reduce:transition-none',
                departmentAccentBarClass(token),
                value === token
                  ? 'ring-2 ring-foreground ring-offset-1 ring-offset-background'
                  : 'opacity-75 hover:opacity-100'
              )}
            >
              {value === token ? (
                <span
                  aria-hidden
                  className="size-2 rounded-full bg-background ring-1 ring-foreground/50"
                />
              ) : null}
            </button>
          )
        })}
      </div>
    </div>
  )
}

export function DepartmentMemberChipPicker({
  bots,
  memberIds,
  headBotId,
  onToggle,
  onAddEmployee
}: {
  bots: readonly Bot[]
  memberIds: readonly string[]
  headBotId: string | null
  onToggle: (botId: string) => void
  onAddEmployee?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const effectiveCount = new Set([
    ...memberIds,
    ...(headBotId && bots.some((b) => b.id === headBotId) ? [headBotId] : [])
  ]).size
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between gap-2">
        <Label>
          {t('ztc.org.dept.membersLabel', 'Members ({{count}} selected)', {
            count: effectiveCount
          })}
        </Label>
        {onAddEmployee ? (
          <Button type="button" size="xs" variant="ghost" onClick={onAddEmployee}>
            <UserPlus className="size-3" />
            <span>{t('pelago.dept.newEmployeeBtn', 'New Employee')}</span>
          </Button>
        ) : null}
      </div>
      <div className="scrollbar-sleek flex max-h-32 flex-wrap gap-1.5 overflow-y-auto rounded-md border border-border/70 bg-muted/15 p-2">
        {bots.length === 0 ? (
          <span className="text-2xs text-muted-foreground">
            {t('ztc.org.dept.noAssignableBots', 'No assignable bots yet.')}
          </span>
        ) : (
          bots.map((bot) => {
            const isHead = headBotId === bot.id
            const selected = memberIds.includes(bot.id) || isHead
            return (
              <button
                key={bot.id}
                type="button"
                disabled={isHead}
                aria-pressed={selected}
                onClick={() => onToggle(bot.id)}
                className={cn(
                  'flex items-center gap-1.5 rounded-md border px-2 py-1 text-2xs transition-colors focus-visible:outline-2 focus-visible:outline-ring motion-reduce:transition-none',
                  selected
                    ? 'border-primary/60 bg-primary/10 font-medium text-foreground'
                    : 'border-border bg-card text-muted-foreground hover:bg-accent hover:text-foreground',
                  isHead && 'opacity-80'
                )}
              >
                <BotAvatar bot={bot} className="size-3.5 rounded text-3xs" />
                <span className="max-w-44 truncate">{bot.name}</span>
              </button>
            )
          })
        )}
      </div>
    </div>
  )
}

export function DepartmentOptionsSwitches({
  idPrefix,
  leadLabel,
  autoSyncChannel,
  onAutoSyncChannelChange,
  showPromoteHead,
  promoteHeadToLead,
  onPromoteHeadToLeadChange,
  showAutoCharter,
  autoCharterWhenBlank,
  onAutoCharterWhenBlankChange
}: {
  idPrefix: string
  leadLabel: string
  autoSyncChannel: boolean
  onAutoSyncChannelChange: (next: boolean) => void
  showPromoteHead: boolean
  promoteHeadToLead: boolean
  onPromoteHeadToLeadChange: (next: boolean) => void
  showAutoCharter?: boolean
  autoCharterWhenBlank?: boolean
  onAutoCharterWhenBlankChange?: (next: boolean) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="flex flex-col gap-1.5 rounded-md border border-border/70 bg-muted/15 px-3 py-2">
      {showAutoCharter && onAutoCharterWhenBlankChange ? (
        <div className="flex items-center justify-between gap-2">
          <Label htmlFor={`${idPrefix}-autocharter`} variant="control">
            {t(
              'pelago.dept.autoCharterToggle',
              'Auto-fill charter when left blank (AI-refined if model is ready)'
            )}
          </Label>
          <Switch
            id={`${idPrefix}-autocharter`}
            checked={Boolean(autoCharterWhenBlank)}
            onCheckedChange={onAutoCharterWhenBlankChange}
          />
        </div>
      ) : null}
      <div className="flex items-center justify-between gap-2">
        <Label htmlFor={`${idPrefix}-autosync`} variant="control">
          {t('ztc.org.dept.autoSyncChannel', 'Auto-sync linked channel')}
        </Label>
        <Switch
          id={`${idPrefix}-autosync`}
          checked={autoSyncChannel}
          onCheckedChange={onAutoSyncChannelChange}
        />
      </div>
      {showPromoteHead ? (
        <div className="flex items-center justify-between gap-2">
          <Label htmlFor={`${idPrefix}-promote`} variant="control">
            {t('ztc.org.dept.promoteHead', 'Promote appointed head to {{lead}}', {
              lead: leadLabel
            })}
          </Label>
          <Switch
            id={`${idPrefix}-promote`}
            checked={promoteHeadToLead}
            onCheckedChange={onPromoteHeadToLeadChange}
          />
        </div>
      ) : null}
    </div>
  )
}

export function DepartmentInspectorFooter({
  hasLinkedChannel,
  confirmDelete,
  deleteChannel,
  saving,
  onStartDelete,
  onCancelDelete,
  onDeleteChannelChange,
  onConfirmDelete
}: {
  hasLinkedChannel: boolean
  confirmDelete: boolean
  deleteChannel: boolean
  saving: boolean
  onStartDelete: () => void
  onCancelDelete: () => void
  onDeleteChannelChange: (checked: boolean) => void
  onConfirmDelete: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="flex items-center justify-between border-t border-border pt-3">
      {confirmDelete ? (
        <div className="flex flex-col gap-1.5">
          {hasLinkedChannel ? (
            <label className="flex items-center gap-1.5 text-2xs text-muted-foreground">
              <Switch checked={deleteChannel} onCheckedChange={onDeleteChannelChange} />
              <span>{t('ztc.org.dept.deleteChannelToo', 'Also delete channel')}</span>
            </label>
          ) : null}
          <div className="flex gap-1.5">
            <Button
              type="button"
              size="xs"
              variant="destructive"
              disabled={saving}
              onClick={onConfirmDelete}
            >
              {t('ztc.org.dept.confirmDelete', 'Confirm Delete')}
            </Button>
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={saving}
              onClick={onCancelDelete}
            >
              {t('ztc.cards.cancel', 'Cancel')}
            </Button>
          </div>
        </div>
      ) : (
        <Button
          type="button"
          size="xs"
          variant="ghost-destructive"
          disabled={saving}
          onClick={onStartDelete}
        >
          <Trash2 className="size-3" />
          <span>{t('ztc.org.dept.deleteBtn', 'Delete')}</span>
        </Button>
      )}
      <Button type="submit" size="sm" disabled={saving}>
        {saving ? <Loader2 className="size-3.5 animate-spin" /> : null}
        <span>{t('ztc.org.edit.save', 'Save')}</span>
      </Button>
    </div>
  )
}

export function DepartmentInspectorSelect({
  id,
  label,
  value,
  options,
  size = 'xs',
  onValueChange
}: {
  id: string
  label: string
  value: string
  options: readonly { value: string; label: string }[]
  size?: 'xs' | 'sm'
  onValueChange: (value: string) => void
}): React.JSX.Element {
  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor={id}>{label}</Label>
      <Select value={value} onValueChange={onValueChange}>
        <SelectTrigger id={id} className="w-full" size={size} density="compact">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((opt) => (
            <SelectItem key={opt.value} value={opt.value}>
              {opt.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}
