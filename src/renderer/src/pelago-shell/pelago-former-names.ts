// What pages were called up to 0.2.24, in the three languages. Both searches still find a page by these names, and who
// used one is told where the page is now.
import type { Translate } from '@/i18n/use-translate'
import { noteMovedPage } from './pelago-moved-note'
import { pelagoPlaceName, pelagoPlacePath, type PelagoPlace } from './pelago-page-places'

const FORMER_NAMES: Partial<Record<PelagoPlace, readonly string[]>> = {
  policies: ['共享大脑', '共享大腦', 'Shared Brain', '共享中心', '公司约定', '公司約定', 'Company rules', '公司规则', '公司規則'],
  memory: ['部门记忆', '部門記憶', 'Dept Memory'],
  approvals: ['审批设置', '審批設定', 'Approval settings', '你放行过的事', '你放行過的事', '哪些事要问我'],
  defaults: ['共享技能与默认设置', '共享技能與預設設定', 'Skills & Defaults', '新员工默认能用什么'],
  tools: [
    '工具和密钥',
    '工具和金鑰',
    'Tools and keys',
    '连接的工具',
    '連接的工具',
    '已连接的工具',
    'Connected Tools',
    '工具与集成',
    '工具與整合',
    'Integrations',
    '集成',
    '整合',
    '凭据库',
    '憑證庫'
  ],
  skills: ['技能库', '技能庫', 'Skills Library']
}

export function pelagoFormerNames(place: PelagoPlace): readonly string[] {
  return FORMER_NAMES[place] ?? []
}

/** Called with what was typed when a page was chosen in a search. */
export function noteFormerName(query: string, place: PelagoPlace, t: Translate): void {
  const typed = query.trim().toLowerCase()
  if (typed.length < 2) {
    return
  }
  const isPart = (name: string): boolean => name.toLowerCase().includes(typed)
  const former = pelagoFormerNames(place).find(isPart)
  if (former && !isPart(pelagoPlaceName(place, t)) && !isPart(pelagoPlacePath(place, t))) {
    noteMovedPage(former, place)
  }
}
