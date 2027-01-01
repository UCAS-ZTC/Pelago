// What the quota card says without any quota to show: connected services billed by use have none.
import { useBots } from '@/lib/bot-catalog'
import { ownBotHost } from '@/lib/bot-hosts'
import { useModelFabricProviders } from '@/components/bots/use-model-fabric-providers'
import { useTranslate } from '@/i18n/use-translate'
import { isModelFabricReady } from './pelago-ide-agent-readiness'

/** Null while no model service is connected: then the card asks for one. */
export function useQuotaEmptyNote(): string | null {
  const t = useTranslate()
  const usesOwnServices = useBots().length > 0
  const { providers, routeGroups, known } = useModelFabricProviders({
    hostId: ownBotHost().hostId,
    enabled: usesOwnServices
  })
  return known && isModelFabricReady(providers, routeGroups)
    ? t('pelago.quotaCard.noQuotaNote', 'No quota info for your services')
    : null
}
