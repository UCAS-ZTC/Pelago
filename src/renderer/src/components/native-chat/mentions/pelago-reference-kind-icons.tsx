// Semantic Lucide icon and 3-locale label mapping for all 12 Pelago reference entity kinds (0 raw hex).
import {
  Bot,
  Brain,
  CheckSquare,
  Clock,
  FileCode2,
  FileText,
  GitBranch,
  GitPullRequest,
  MessageSquare,
  Paperclip,
  ShieldCheck,
  Workflow,
  type LucideIcon
} from 'lucide-react'
import type { PelagoReferenceKind } from '../../../../../shared/references/pelago-reference-kinds'
import type { Translate } from '@/i18n/use-translate'

export const PELAGO_REFERENCE_KIND_ICONS: Readonly<Record<PelagoReferenceKind, LucideIcon>> = {
  file: FileCode2,
  bot: Bot,
  chat: MessageSquare,
  sop: Workflow,
  approval: ShieldCheck,
  task: CheckSquare,
  memory: Brain,
  artifact: FileText,
  cron: Clock,
  worktree: GitBranch,
  pr: GitPullRequest,
  scratch: Paperclip
}

export function pelagoReferenceKindLabel(kind: PelagoReferenceKind, t: Translate): string {
  switch (kind) {
    case 'file':
      return t('pelago.references.kinds.file', 'File')
    case 'bot':
      return t('pelago.references.kinds.bot', 'Employee')
    case 'chat':
      return t('pelago.references.kinds.chat', 'Chat')
    case 'sop':
      return t('pelago.references.kinds.sop', 'SOP')
    case 'approval':
      return t('pelago.references.kinds.approval', 'Approval')
    case 'task':
      return t('pelago.references.kinds.task', 'Task')
    case 'memory':
      return t('pelago.references.kinds.memory', 'Memory')
    case 'artifact':
      return t('pelago.references.kinds.artifact', 'Artifact')
    case 'cron':
      return t('pelago.references.kinds.cron', 'Schedule')
    case 'worktree':
      return t('pelago.references.kinds.worktree', 'Worktree')
    case 'pr':
      return t('pelago.references.kinds.pr', 'PR')
    case 'scratch':
      return t('pelago.references.kinds.scratch', 'Scratch')
  }
}
