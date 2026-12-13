import type { Translate } from '@/i18n/use-translate'
import type { BotTemplateCategory } from '../../../../../shared/bots/bot-templates'

export function botTemplateCategoryLabel(category: BotTemplateCategory, t: Translate): string {
  switch (category) {
    case 'personal':
      return t('bots.templates.category.personal', 'Personal assistant')
    case 'growth':
      return t('bots.templates.category.growth', 'Growth & social ops')
    case 'deals':
      return t('bots.templates.category.deals', 'AI perks & deals')
    case 'creative':
      return t('bots.templates.category.creative', 'Content & visual')
    case 'research':
      return t('bots.templates.category.research', 'Research & study')
    case 'ops':
      return t('bots.templates.category.ops', 'System & ops')
    case 'coding':
      return t('bots.templates.category.coding', 'Coding')
    case 'planning':
      return t('bots.templates.category.planning', 'Planning & docs')
    case 'releases':
      return t('bots.templates.category.releases', 'Releases & CI')
    case 'support':
      return t('bots.templates.category.support', 'Support & triage')
  }
}
