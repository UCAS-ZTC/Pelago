// Visual Org Chart tree with 1-click Set as Chief, reporting line assignment, profile/authority editing, and direct dispatch.
import { useState } from 'react'
import { Crown, GitBranch, Send, Shield, SlidersHorizontal, User } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import type { Bot } from '../../../../shared/bot-types'
import { resolveEffectiveManager } from '../../../../shared/ztc-bots/pelago-department-manager-resolution'
import type { PelagoDepartmentRecord } from '../../../../shared/ztc-bots/pelago-department-schema'
import type {
  PelagoGovernancePolicy,
  PelagoOrgRole
} from '../../../../shared/ztc-bots/pelago-org-schema'
import type { PelagoOrgTerminology } from '../../../../shared/ztc-bots/pelago-org-terminology'
import { listSubtreeBotIds, type OrgTreeNode } from '../../../../shared/ztc-bots/pelago-org-tree'
import { validateBotOrgAssignment } from '../../../../shared/ztc-bots/pelago-org-tree-validation'
import { assignPelagoBotOrg, type PelagoOrgRpcTarget } from './pelago-org-client'
import { deduplicatedBotMeta, usePelagoOrgTerminology } from './pelago-org-display'
import { PelagoDispatchDialog } from './PelagoDispatchDialog'
import { PelagoOrgNodeEditDialog } from './PelagoOrgNodeEditDialog'

const OWNER_VALUE = '__owner__'

function roleIcon(role: PelagoOrgRole): React.JSX.Element {
  if (role === 'chief') {
    return <Crown className="size-3.5 text-ztc-chart-3" />
  }
  if (role === 'lead') {
    return <Shield className="size-3.5 text-primary" />
  }
  return <User className="size-3.5 text-muted-foreground" />
}

export function PelagoOrgTreeCard({
  target,
  bots,
  tree,
  departments,
  orgTerminology,
  policy,
  onChanged
}: {
  target: PelagoOrgRpcTarget
  bots: readonly Bot[]
  tree: readonly OrgTreeNode[]
  departments?: readonly PelagoDepartmentRecord[]
  orgTerminology?: PelagoOrgTerminology
  policy: PelagoGovernancePolicy
  onChanged: () => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const terms = usePelagoOrgTerminology(orgTerminology)
  const [busyBotId, setBusyBotId] = useState<string | null>(null)
  const [editingNode, setEditingNode] = useState<OrgTreeNode | null>(null)
  const [dispatchBot, setDispatchBot] = useState<{ id: string; name: string } | null>(null)

  const runAssign = async (
    botId: string,
    patch: Omit<Parameters<typeof assignPelagoBotOrg>[0], 'botId'>
  ) => {
    setBusyBotId(botId)
    await runWithFinally(
      async () => {
        try {
          await assignPelagoBotOrg({ botId, ...patch }, target)
          await onChanged()
        } catch (err) {
          toast.error(
            err instanceof Error ? err.message : t('ztc.org.assignFailed', 'Failed to update org.')
          )
        }
      },
      () => setBusyBotId(null)
    )
  }

  const renderNode = (node: OrgTreeNode): React.JSX.Element => {
    const blockedManagers = new Set([
      node.botId,
      ...listSubtreeBotIds(bots, node.botId, departments)
    ])
    const managerChoices = bots.filter(
      (candidate) =>
        !blockedManagers.has(candidate.id) &&
        validateBotOrgAssignment(bots, node.botId, { managerBotId: candidate.id }, departments).ok
    )
    const busy = busyBotId === node.botId
    const overrideCount = Object.values(node.org.authority).filter((v) => v !== undefined).length
    const deptList = departments ?? []
    const hasLiveDept = Boolean(
      (node.org.departmentId && deptList.some((d) => d.deptId === node.org.departmentId)) ||
        deptList.some((d) => d.headBotId === node.botId)
    )
    const liveBot = bots.find((b) => b.id === node.botId)
    const autoEffective =
      node.org.role !== 'chief' && hasLiveDept && liveBot
        ? resolveEffectiveManager(
            { ...liveBot, org: { ...liveBot.org, managerBotId: null } },
            bots,
            deptList
          )
        : null
    const autoMgrName = autoEffective?.managerBotId
      ? (bots.find((b) => b.id === autoEffective.managerBotId)?.name ?? autoEffective.managerBotId)
      : null
    const autoManagerLabel =
      node.org.role !== 'chief' && hasLiveDept
        ? autoMgrName
          ? t('ztc.org.tree.autoFollowManager', 'Auto (→ {{name}})', { name: autoMgrName })
          : t('ztc.org.inspector.followDeptLine', 'Auto (follow {{unit}} {{lead}})', {
              unit: terms.departmentLabel,
              lead: terms.leadLabel
            })
        : t('ztc.org.reportsToOwnerNamed', 'Direct to {{owner}}', { owner: terms.ownerLabel })
    const displayMeta = deduplicatedBotMeta(
      {
        name: node.name,
        org: {
          role: node.org.role,
          title: node.org.title ?? undefined,
          level: node.org.level ?? undefined,
          department: node.org.department ?? undefined
        }
      },
      terms
    )

    return (
      <div key={node.botId} className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/25 px-3 py-2 transition-colors hover:bg-muted/45">
          <div className="flex min-w-0 items-center gap-2">
            {roleIcon(node.org.role)}
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="truncate text-xs font-semibold text-foreground">{node.name}</span>
                {displayMeta.roleBadge ? (
                  <Badge variant={node.org.role === 'chief' ? 'default' : 'secondary'}>
                    {displayMeta.roleBadge}
                  </Badge>
                ) : null}
                {displayMeta.titleLabel ? (
                  <span className="text-2xs text-muted-foreground">{displayMeta.titleLabel}</span>
                ) : null}
                {displayMeta.levelLabel ? (
                  <Badge variant="outline">{displayMeta.levelLabel}</Badge>
                ) : null}
                {node.org.department ? (
                  <Badge variant="referenceLabel">{node.org.department}</Badge>
                ) : null}
                {overrideCount > 0 ? (
                  <Badge variant="outline">
                    {t('ztc.org.edit.overrideBadge', '{{count}} overrides', {
                      count: overrideCount
                    })}
                  </Badge>
                ) : null}
                {node.paused ? (
                  <Badge variant="outline">{t('ztc.org.paused', 'Paused')}</Badge>
                ) : null}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {node.org.role !== 'chief' ? (
              <Button
                size="xs"
                variant="outline"
                disabled={busy}
                onClick={() =>
                  void runAssign(node.botId, {
                    role: 'chief',
                    managerBotId: null,
                    demoteExistingChief: true
                  })
                }
              >
                <Crown className="size-3" />
                <span>
                  {t('ztc.org.setAsChiefNamed', 'Set as {{label}}', { label: terms.chiefLabel })}
                </span>
              </Button>
            ) : null}

            <Select
              value={node.org.role}
              disabled={busy}
              onValueChange={(nextRole) =>
                void runAssign(node.botId, {
                  role: nextRole as PelagoOrgRole,
                  ...(nextRole === 'chief' ? { managerBotId: null, demoteExistingChief: true } : {})
                })
              }
            >
              <SelectTrigger
                size="sm"
                density="compact"
                className="w-28"
                aria-label={t('ztc.org.tree.roleAria', 'Role for {{name}}', { name: node.name })}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="chief">{terms.chiefLabel}</SelectItem>
                <SelectItem value="lead">{terms.leadLabel}</SelectItem>
                <SelectItem value="member">{terms.memberLabel}</SelectItem>
              </SelectContent>
            </Select>

            <Select
              value={node.org.managerBotId ?? OWNER_VALUE}
              disabled={busy || node.org.role === 'chief'}
              onValueChange={(val) =>
                void runAssign(node.botId, {
                  managerBotId: val === OWNER_VALUE ? null : val
                })
              }
            >
              <SelectTrigger
                size="sm"
                density="compact"
                className="w-44"
                aria-label={t('ztc.org.tree.managerAria', 'Reporting manager for {{name}}', {
                  name: node.name
                })}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={OWNER_VALUE}>{autoManagerLabel}</SelectItem>
                {managerChoices.map((mgr) => (
                  <SelectItem key={mgr.id} value={mgr.id}>
                    {t('ztc.org.reportsToBot', '→ {{name}}', { name: mgr.name })}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Button size="xs" variant="ghost" disabled={busy} onClick={() => setEditingNode(node)}>
              <SlidersHorizontal className="size-3" />
              <span>{t('ztc.org.edit.button', 'Profile')}</span>
            </Button>

            <Button
              size="xs"
              variant="ghost"
              disabled={node.paused}
              onClick={() => setDispatchBot({ id: node.botId, name: node.name })}
            >
              <Send className="size-3" />
              <span>{t('ztc.org.dispatchAction', 'Dispatch')}</span>
            </Button>
          </div>
        </div>

        {node.children.length > 0 ? (
          <div className="ml-4 flex flex-col gap-2 border-l border-border/80 pl-3">
            {node.children.map((child) => renderNode(child))}
          </div>
        ) : null}
      </div>
    )
  }

  return (
    <>
      <section className="rounded-xl border border-border bg-card shadow-xs">
        <div className="flex items-start gap-2.5 border-b border-border/70 px-4 py-3.5">
          <div className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg bg-muted/60 text-primary">
            <GitBranch className="size-3.5" aria-hidden />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold tracking-tight text-foreground">
              {t('ztc.org.tree.title', 'Organization Hierarchy')}
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {t(
                'ztc.org.tree.desc',
                'Define who leads and who reports to whom. Directives flow downward; completions, silent stops, and crashes bubble upward automatically.'
              )}
            </p>
          </div>
        </div>
        <div className="px-4 py-3.5">
          {tree.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border bg-muted/20 px-4 py-8 text-center text-xs text-muted-foreground">
              {t('ztc.org.tree.empty', 'Create at least one bot to build your team hierarchy.')}
            </div>
          ) : (
            <div className="flex flex-col gap-2.5">
              <div className="flex items-center gap-1.5 text-2xs font-medium text-muted-foreground">
                <Badge variant="outline">
                  {terms.companyName
                    ? `${terms.companyName} · ${terms.ownerLabel}`
                    : terms.ownerLabel}
                </Badge>
              </div>
              <div className="ml-3 flex flex-col gap-2 border-l border-border/80 pl-3">
                {tree.map((node) => renderNode(node))}
              </div>
            </div>
          )}
        </div>
      </section>

      <PelagoOrgNodeEditDialog
        node={editingNode}
        policy={policy}
        target={target}
        onClose={() => setEditingNode(null)}
        onSaved={onChanged}
      />

      <PelagoDispatchDialog
        key={dispatchBot?.id ?? 'closed'}
        bot={dispatchBot}
        target={target}
        onClose={() => setDispatchBot(null)}
        onDispatched={onChanged}
      />
    </>
  )
}
