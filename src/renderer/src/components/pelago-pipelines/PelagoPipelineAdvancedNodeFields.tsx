// Field editors for Subpipeline & Remote A2A Step nodes with pipeline/peer/skill dropdown pickers + manual fallback.
import { useState } from 'react'
import { Globe, Layers } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import type { PelagoA2aPeerConfig } from '../../../../shared/pelago-a2a/pelago-a2a-contract'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineRemoteAgentStepNode,
  PelagoPipelineSubpipelineNode
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'

export type PelagoPipelineComposerContext = {
  availablePipelines?: readonly PelagoPipelineDefinition[]
  selfPipelineId?: string | null
  a2aPeers?: readonly PelagoA2aPeerConfig[]
}

const CUSTOM_SELECT_VALUE = '__custom__'
const ITEM_PREFIX = 'item:'

export function PelagoPipelineSubpipelineCard({
  node,
  index,
  headerControls,
  composerContext,
  onChange
}: {
  node: PelagoPipelineSubpipelineNode
  index: number
  headerControls: React.ReactNode
  composerContext?: PelagoPipelineComposerContext
  onChange: (next: PelagoPipelineSubpipelineNode) => void
}): React.JSX.Element {
  return (
    <div className="flex flex-col gap-2 rounded-xl border bg-card p-3 shadow-xs">
      <div className="flex items-center gap-2">
        <Badge variant="outline">
          <span className="font-mono tabular-nums">{index + 1}</span>
        </Badge>
        <Layers className="size-3.5 shrink-0 text-primary" aria-hidden />
        <Input
          variant="name"
          density="compact"
          className="h-7 flex-1"
          value={node.title}
          onChange={(e) => onChange({ ...node, title: e.target.value })}
        />
        {headerControls}
      </div>
      <PelagoPipelineSubpipelineFields
        node={node}
        composerContext={composerContext}
        onChange={onChange}
      />
    </div>
  )
}

export function PelagoPipelineRemoteStepCard({
  node,
  index,
  headerControls,
  composerContext,
  onChange
}: {
  node: PelagoPipelineRemoteAgentStepNode
  index: number
  headerControls: React.ReactNode
  composerContext?: PelagoPipelineComposerContext
  onChange: (next: PelagoPipelineRemoteAgentStepNode) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-primary/30 bg-card p-3 shadow-xs">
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
      <PelagoPipelineRemoteStepFields
        node={node}
        composerContext={composerContext}
        onChange={onChange}
      />
    </div>
  )
}

export function PelagoPipelineSubpipelineFields({
  node,
  composerContext,
  onChange
}: {
  node: PelagoPipelineSubpipelineNode
  composerContext?: PelagoPipelineComposerContext
  onChange: (next: PelagoPipelineSubpipelineNode) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [manualMode, setManualMode] = useState(false)
  const candidates = (composerContext?.availablePipelines ?? []).filter(
    (p) => !composerContext?.selfPipelineId || p.pipelineId !== composerContext.selfPipelineId
  )
  const matchedCandidate = candidates.some((p) => p.pipelineId === node.pipelineId)

  return (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
      <div className="flex flex-col gap-1">
        <span className="text-3xs text-muted-foreground">
          {t('pelago.pipelines.subpipelineIdLabel', 'Target Pipeline ID')}
        </span>
        {candidates.length > 0 ? (
          <Select
            value={
              !manualMode && matchedCandidate
                ? `${ITEM_PREFIX}${node.pipelineId}`
                : CUSTOM_SELECT_VALUE
            }
            onValueChange={(val) => {
              if (val === CUSTOM_SELECT_VALUE) {
                setManualMode(true)
                return
              }
              setManualMode(false)
              onChange({ ...node, pipelineId: val.slice(ITEM_PREFIX.length) })
            }}
          >
            <SelectTrigger size="sm" density="compact" className="h-7">
              <SelectValue
                placeholder={t('pelago.pipelines.pickSubpipeline', 'Select existing pipeline...')}
              />
            </SelectTrigger>
            <SelectContent>
              {candidates.map((p) => (
                <SelectItem key={p.pipelineId} value={`${ITEM_PREFIX}${p.pipelineId}`}>
                  {p.name} ({p.pipelineId})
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
          value={node.pipelineId}
          placeholder="pipe_..."
          onChange={(e) => {
            setManualMode(false)
            onChange({ ...node, pipelineId: e.target.value })
          }}
        />
      </div>
      <label className="flex flex-col gap-1">
        <span className="text-3xs text-muted-foreground">
          {t('pelago.pipelines.outputKeyLabel', 'Save Output As State Key (optional)')}
        </span>
        <Input
          variant="code"
          density="compact"
          value={node.outputKey ?? ''}
          placeholder="childResult"
          onChange={(e) => onChange({ ...node, outputKey: e.target.value.trim() || undefined })}
        />
      </label>
      <label className="flex items-center gap-2 text-2xs text-foreground sm:col-span-2">
        <Switch
          checked={node.inheritWorktree !== false}
          onCheckedChange={(checked) => onChange({ ...node, inheritWorktree: checked })}
        />
        <span>{t('pelago.pipelines.subpipelineInheritWorktree', 'Inherit parent worktree')}</span>
      </label>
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
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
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
                  placeholder={t('pelago.pipelines.pickA2aPeer', 'Select A2A peer...')}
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
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <label className="flex flex-col gap-1">
          <span className="text-3xs text-muted-foreground">
            {t(
              'pelago.pipelines.remoteVerifySourceLabel',
              'Local Source Path for 0-Token Grounding (optional)'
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
            {t('pelago.pipelines.outputKeyLabel', 'Save Output As State Key (optional)')}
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
