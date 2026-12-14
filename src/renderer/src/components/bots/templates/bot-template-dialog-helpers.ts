// Template visibility & category helpers for BotTemplatesDialog (filters out cloud-only templates in standalone Pelago).
import {
  BookOpen,
  CodeXml,
  FileText,
  Gift,
  Megaphone,
  MessagesSquare,
  Palette,
  Rocket,
  UserRoundCheck,
  Wrench
} from 'lucide-react'
import {
  BOT_TEMPLATE_CATEGORIES,
  type BotTemplate,
  type BotTemplateCategory
} from '../../../../../shared/bots/bot-templates'
import { botTemplateGroups } from '../../../../../shared/bots/bot-template-view'
import { isCloudOnlyBotConnector } from '../bot-connectors'

export const BOT_TEMPLATE_CATEGORY_ICONS: Record<BotTemplateCategory, typeof CodeXml> = {
  personal: UserRoundCheck,
  growth: Megaphone,
  deals: Gift,
  creative: Palette,
  research: BookOpen,
  ops: Wrench,
  coding: CodeXml,
  planning: FileText,
  releases: Rocket,
  support: MessagesSquare
}

export function isBotTemplateVisible(template: BotTemplate, cloudCompatEnabled: boolean): boolean {
  return (
    cloudCompatEnabled ||
    !template.connectors.some((connector) => isCloudOnlyBotConnector(connector))
  )
}

export function visibleBotTemplateCategories(
  cloudCompatEnabled: boolean
): readonly BotTemplateCategory[] {
  if (cloudCompatEnabled) {
    return BOT_TEMPLATE_CATEGORIES
  }
  return BOT_TEMPLATE_CATEGORIES.filter(
    (option) =>
      botTemplateGroups(
        (template) => template.category === option && isBotTemplateVisible(template, false)
      ).length > 0
  )
}
