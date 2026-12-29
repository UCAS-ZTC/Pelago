// Says where a remembered fact came from. The memory files and approvals keep the label it was collected under.
import type { Translate } from '@/i18n/use-translate'

const DESKTOP_CHAT_RE = /^\[?Desktop Owner Chat(?:\s*\|[^\]]*)?\]?$/i
const APP_CHAT_RE = /^\[?(Feishu|Telegram) Owner DM(?:\s*\|[^\]]*)?\]?$/i
const TASK_RE = /^\[?Accepted task: ([^|]+?)(?:\s*\|.*)?\]?$/i
const PIPELINE_RE = /^\[?SOP Pipeline "([^"]+)"?(?:\s*\|.*)?\]?$/i
const GROUP_RE = /^\[?(?:War Room|Group) (#[^|]+?)(?:\s*\|.*)?\]?$/i

export function memorySourceWords(source: string, t: Translate): string {
  const label = source.trim()
  if (DESKTOP_CHAT_RE.test(label)) {
    return t('ztc.org.memorySource.chat', 'A chat with you')
  }
  const app = APP_CHAT_RE.exec(label)?.[1]
  if (app) {
    return app.toLowerCase() === 'feishu'
      ? t('ztc.org.memorySource.feishu', 'Your Feishu messages')
      : t('ztc.org.memorySource.telegram', 'Your Telegram messages')
  }
  const task = TASK_RE.exec(label)?.[1]
  if (task) {
    return t('ztc.org.memorySource.task', 'Accepted task: {{name}}', { name: task })
  }
  const pipeline = PIPELINE_RE.exec(label)?.[1]
  if (pipeline) {
    return t('ztc.org.memorySource.pipeline', 'Workflow: {{name}}', { name: pipeline })
  }
  const group = GROUP_RE.exec(label)?.[1]
  return group ? t('ztc.org.memorySource.group', 'Group chat {{name}}', { name: group }) : source
}

/** Who a request came from: earlier versions saved the nightly memory notes as from "Pelago Memory". */
export function proposalActorWords(name: string): string {
  return name === 'Pelago Memory' ? 'Pelago' : name
}
