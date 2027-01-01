// Stands once in the window and shows the matter that a row or card asked for.
import { Suspense } from 'react'
import { lazyWithRetry } from '@/app-shell/startup/lazy-with-retry'
import { useHostBots } from '@/lib/bot-catalog'
import { useLiveBotHosts } from '@/lib/bot-hosts'
import { useOpenedPelagoMatter, type OpenedMatter } from './pelago-matter-open'

const LazyMatterDialog = lazyWithRetry(
  () => import('./PelagoMatterDialog').then((module) => ({ default: module.PelagoMatterDialog })),
  { reloadKey: 'pelago-matter-dialog' }
)

function Opened({ opened }: { opened: OpenedMatter }): React.JSX.Element | null {
  const host = useLiveBotHosts().find((entry) => entry.hostId === opened.hostId)
  const bots = useHostBots(opened.hostId)
  return host ? (
    <Suspense fallback={null}>
      <LazyMatterDialog
        key={`${opened.hostId}:${opened.ref.kind}:${opened.ref.id}`}
        opened={opened}
        target={host.target}
        bots={bots}
      />
    </Suspense>
  ) : null
}

export function PelagoMatterHost(): React.JSX.Element | null {
  const opened = useOpenedPelagoMatter()
  return opened ? <Opened opened={opened} /> : null
}
