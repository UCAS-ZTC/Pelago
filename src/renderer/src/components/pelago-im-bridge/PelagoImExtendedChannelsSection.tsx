// Extended IM Channels (DingTalk Stream, Email Draft-Only, Opt-In WeChat iLink) & Cloud TTS section.
import { useState } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { formatPelagoUiError } from '@/lib/pelago-user-error'
import {
  defaultDingTalkConfig,
  defaultEmailDraftConfig,
  defaultWeixinIlinkConfig,
  type WeixinQrLoginState
} from '../../../../shared/im-bridge/im-bridge-extended-schemas'
import type { ImBridgeSnapshot } from '../../../../shared/im-bridge/im-bridge-schemas'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import {
  runWeixinQrAction,
  updateDingTalkImChannel,
  updateEmailDraftImChannel,
  updateWeixinImChannel
} from './pelago-im-bridge-extended-client'
import { PelagoCloudTtsCard } from './PelagoCloudTtsCard'
import { PelagoImDingTalkCard } from './PelagoImDingTalkCard'
import { PelagoImEmailDraftCard } from './PelagoImEmailDraftCard'
import { PelagoImWeixinCard } from './PelagoImWeixinCard'

export function PelagoImExtendedChannelsSection({
  snapshot,
  target,
  offline = false,
  onSnapshotUpdated
}: {
  snapshot: ImBridgeSnapshot
  target: RuntimeClientTarget
  offline?: boolean
  onSnapshotUpdated: (next: ImBridgeSnapshot) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [busyKey, setBusyKey] = useState<'dingtalk' | 'email' | 'weixin' | null>(null)
  const [qrState, setQrState] = useState<WeixinQrLoginState | null>(null)

  const runUpdate = async (
    key: 'dingtalk' | 'email' | 'weixin',
    task: () => Promise<ImBridgeSnapshot>
  ) => {
    if (offline || busyKey) {
      return
    }
    setBusyKey(key)
    try {
      const next = await task()
      onSnapshotUpdated(next)
      toast.success(t('pelago.imBridge.toast.saved', 'IM channel settings saved'))
    } catch (err: unknown) {
      toast.error(formatPelagoUiError(err, t))
    } finally {
      setBusyKey(null)
    }
  }

  const handleQrAction = async (action: 'start' | 'poll' | 'logout') => {
    if (offline || busyKey) {
      return
    }
    setBusyKey('weixin')
    try {
      const res = await runWeixinQrAction(action, target)
      setQrState(res)
      if (res.status === 'confirmed') {
        toast.success(t('pelago.imBridge.weixin.qrConfirmed', 'WeChat iLink login confirmed'))
      }
    } catch (err: unknown) {
      toast.error(formatPelagoUiError(err, t))
    } finally {
      setBusyKey(null)
    }
  }

  const dtConfig = snapshot.dingtalk ?? { ...defaultDingTalkConfig(), hasSecret: false }
  const emConfig = snapshot.emailDraft ?? { ...defaultEmailDraftConfig(), hasSecret: false }
  const wxConfig = snapshot.weixinIlink ?? { ...defaultWeixinIlinkConfig(), hasSecret: false }
  const statuses = snapshot.extendedStatuses ?? {
    dingtalk: { channel: 'dingtalk' as const, enabled: false, configured: false, state: 'disabled' as const },
    emailDraft: { channel: 'emailDraft' as const, enabled: false, configured: false, state: 'disabled' as const },
    weixinIlink: { channel: 'weixinIlink' as const, enabled: false, configured: false, state: 'disabled' as const }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-1 gap-4 @[58rem]:grid-cols-2">
        <PelagoImDingTalkCard
          config={dtConfig}
          status={statuses.dingtalk}
          busy={busyKey === 'dingtalk'}
          offline={offline}
          onSave={(patch) => void runUpdate('dingtalk', () => updateDingTalkImChannel(patch, target))}
        />
        <PelagoImEmailDraftCard
          config={emConfig}
          status={statuses.emailDraft}
          busy={busyKey === 'email'}
          offline={offline}
          onSave={(patch) => void runUpdate('email', () => updateEmailDraftImChannel(patch, target))}
        />
        <PelagoImWeixinCard
          config={wxConfig}
          status={statuses.weixinIlink}
          qrState={qrState}
          busy={busyKey === 'weixin'}
          offline={offline}
          onUpdate={(patch) => void runUpdate('weixin', () => updateWeixinImChannel(patch, target))}
          onQrAction={(action) => void handleQrAction(action)}
        />
        <PelagoCloudTtsCard target={target} offline={offline} />
      </div>
    </div>
  )
}
