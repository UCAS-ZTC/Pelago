// Field editors for Subpipeline & Remote A2A Step nodes with pipeline/peer/skill dropdown pickers + manual fallback.
import { useState } from 'react'
import { Globe } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import type { PelagoA2aPeerConfig } from '../../../../shared/pelago-a2a/pelago-a2a-contract'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineRemoteAgentStepNode
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import { PelagoPipelineNodeIdEditor } from './PelagoPipelineNodeControls'

export {
  PelagoPipelineSubpipelineCard,
  PelagoPipelineSubpipelineFields
} from './PelagoPipelineSubpipelineFields'

export type PelagoPipelineComposerContext = {
  availablePipelines?: readonly PelagoPipelineDefinition[]
  selfPipelineId?: string | null
  a2aPeers?: readonly PelagoA2aPeerConfig[]
  getNodeKey?: (nodeId: string) => string
  renameNodeKey?: (oldId: string, newId: string) => void
}

const CUSTOM_SELECT_VALUE = '__custom__'
const ITEM_PREFIX = 'item:'

export function PelagoPipelineRemoteStepCard({
  node,
  index,
  allNodeIds,
  headerControls,
  composerContext,
  onChange
}: {
  node: PelagoPipelineRemoteAgentStepNode
  index: number
  allNodeIds?: ReadonlySet<string>
  headerControls: React.ReactNode
  composerContext?: PelagoPipelineComposerContext
  onChange: (next: PelagoPipelineRemoteAgentStepNode) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="@container flex min-w-0 flex-col gap-2 rounded-xl border border-primary/30 bg-card p-3 shadow-xs">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="outline">
          <span className="font-mono tabular-nums">{index + 1}</span>
        </Badge>
        <Globe className="size-3.5 shrink-0 text-primary" aria-hidden />
        <Input
          variant="name"
          density="compact"
          className="h-7 min-w-36 flex-1"
          value={node.title}
          onChange={(e) => onChange({ ...node, title: e.target.value })}
        />
        <Badge variant="secondary">
          <span>{t('pelago.pipelines.remoteA2aBadge', 'Remote A2A')}</span>
        </Badge>
        {headerControls}
      </div>
      <PelagoPipelineNodeIdEditor
        nodeId={node.id}
        allNodeIds={allNodeIds}
        onRename={(id) => {
          composerContext?.renameNodeKey?.(node.id, id)
          onChange({ ...node, id })
        }}
      />
      <PelagoPipelineRemoteStepFields
        node={node}
        composerContext={composerContext}
        onChange={onChange}
      />
    </div>
  )
}

export function PelagoPipelineRemoteStepFields({
  node,
  composerContext,
  onChange
}: {
  node: PelagoPipelineRemoteAgentStepNode
  composerContext?: PelagoPipelineComposerContext
  onChange: (next: PelagoPipelineRemoteAgentStepNode) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [manualPeer, setManualPeer] = useState(false)
  const [manualSkill, setManualSkill] = useState(false)
  const peers = composerContext?.a2aPeers ?? []
  const selectedPeer = peers.find((p) => p.peerId === node.peerId) ?? null
  const seenSkillIds = new Set<string>()
  const peerSkills = (selectedPeer?.cachedCard?.skills ?? []).filter((skill) => {
    if (!skill.id || seenSkillIds.has(skill.id)) {
      return false
    }
    seenSkillIds.add(skill.id)
    return true
  })
  const matchedSkill = Boolean(node.skillId && peerSkills.some((s) => s.id === node.skillId))

  return (
    <div className="flex flex-col gap-2">
      <div className="grid grid-cols-1 gap-2 @md:grid-cols-2">
        <div className="flex flex-col gap-1">
          <span className="text-3xs text-muted-foreground">
            {t('pelago.pipelines.remotePeerIdLabel', 'Registered A2A Peer ID')}
          </span>
          {peers.length > 0 ? (
            <Select
              value={
                !manualPeer && selectedPeer
                  ? `${ITEM_PREFIX}${selectedPeer.peerId}`
                  : CUSTOM_SELECT_VALUE
              }
              onValueChange={(val) => {
                if (val === CUSTOM_SELECT_VALUE) {
                  setManualPeer(true)
                  return
                }
                const nextPeerId = val.slice(ITEM_PREFIX.length)
                setManualPeer(false)
                setManualSkill(false)
                const nextPeer = peers.find((p) => p.peerId === nextPeerId)
                const nextSkills = nextPeer?.cachedCard?.skills ?? []
                const nextSkillId =
                  node.skillId && nextSkills.some((s) => s.id === node.skillId)
                    ? node.skillId
                    : nextSkills[0]?.id
                onChange({ ...node, peerId: nextPeerId, skillId: nextSkillId })
              }}
            >
              <SelectTrigger size="sm" density="compact" className="h-7">
                <SelectValue
                  placeholder={t('pelago.pipelines.pickA2aPeer', 'Choose a partner team…')}
                />
              </SelectTrigger>
              <SelectContent>
                {peers.map((peer) => (
                  <SelectItem key={peer.peerId} value={`${ITEM_PREFIX}${peer.peerId}`}>
                    {peer.name} ({peer.peerId})
                  </SelectItem>
                ))}
                <SelectItem value={CUSTOM_SELECT_VALUE}>
                  {t('pelago.pipelines.manualIdOption', 'Custom ID (manual input)')}
                </SelectItem>
              </SelectContent>
            </Select>
          ) : null}
          <Input
            variant="code"
            density="compact"
            value={node.peerId}
            placeholder="a2apeer_..."
            onChange={(e) => {
              setManualPeer(false)
              onChange({ ...node, peerId: e.target.value })
            }}
          />
        </div>
        <div className="flex flex-col gap-1">
          <span className="text-3xs text-muted-foreground">
            {t('pelago.pipelines.remoteSkillIdLabel', 'Remote Skill ID (optional)')}
          </span>
          {peerSkills.length > 0 ? (
            <Select
              value={
                !manualSkill && matchedSkill && node.skillId
                  ? `${ITEM_PREFIX}${node.skillId}`
                  : CUSTOM_SELECT_VALUE
              }
              onValueChange={(val) => {
                if (val === CUSTOM_SELECT_VALUE) {
                  setManualSkill(true)
                  return
                }
                setManualSkill(false)
                onChange({ ...node, skillId: val.slice(ITEM_PREFIX.length) })
              }}
            >
              <SelectTrigger size="sm" density="compact" className="h-7">
                <SelectValue
                  placeholder={t('pelago.pipelines.pickA2aSkill', 'Select peer skill...')}
                />
              </SelectTrigger>
              <SelectContent>
                {peerSkills.map((skill) => (
                  <SelectItem key={skill.id} value={`${ITEM_PREFIX}${skill.id}`}>
                    {skill.name} ({skill.id})
                  </SelectItem>
                ))}
                <SelectItem value={CUSTOM_SELECT_VALUE}>
                  {t('pelago.pipelines.manualIdOption', 'Custom ID (manual input)')}
                </SelectItem>
              </SelectContent>
            </Select>
          ) : null}
          <Input
            variant="code"
            density="compact"
            value={node.skillId ?? ''}
            placeholder="skill-audit"
            onChange={(e) => {
              setManualSkill(false)
              onChange({ ...node, skillId: e.target.value.trim() || undefined })
            }}
          />
        </div>
      </div>
      <label className="flex flex-col gap-1">
        <span className="text-3xs text-muted-foreground">
          {t('pelago.pipelines.remotePromptLabel', 'Prompt Template Sent to Remote Peer')}
        </span>
        <Textarea
          rows={2}
          value={node.promptTemplate}
          onChange={(e) => onChange({ ...node, promptTemplate: e.target.value })}
        />
      </label>
      <div className="grid grid-cols-1 gap-2 @md:grid-cols-2">
        <label className="flex flex-col gap-1">
          <span className="text-3xs text-muted-foreground">
            {t(
              'pelago.pipelines.remoteVerifySourceLabel',
              'Local file to check the result against (optional)'
            )}
          </span>
          <Input
            variant="code"
            density="compact"
            value={node.verifyAgainstSourcePathTemplate ?? ''}
            placeholder="{{input.sourceFile}}"
            onChange={(e) =>
              onChange({
                ...node,
                verifyAgainstSourcePathTemplate: e.target.value || undefined
              })
            }
            onBlur={(e) =>
              onChange({
                ...node,
                verifyAgainstSourcePathTemplate: e.target.value.trim() || undefined
              })
            }
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-3xs text-muted-foreground">
            {t('pelago.pipelines.outputKeyLabel', 'Keep the result under a name (optional):')}
          </span>
          <Input
            variant="code"
            density="compact"
            value={node.outputKey ?? ''}
            placeholder="partnerAudit"
            onChange={(e) => onChange({ ...node, outputKey: e.target.value.trim() || undefined })}
          />
        </label>
      </div>
    </div>
  )
}
