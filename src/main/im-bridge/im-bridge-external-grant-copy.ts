// Localized IM approval card summaries for chat-scoped external read & write grants.
import type {
  PelagoExternalReadGrant,
  PelagoExternalWriteGrant
} from '../../shared/ztc-bots/pelago-governance-contract'
import type { ImBridgeLocale } from './im-bridge-i18n'

export function formatImExternalGrantSummary(
  mode: 'read' | 'write',
  grant: PelagoExternalReadGrant | PelagoExternalWriteGrant,
  locale?: ImBridgeLocale
): string {
  if (mode === 'read') {
    if (locale === 'zh-Hant') {
      return grant.kind === 'file'
        ? `\u67e5\u770b\u6a94\u6848 ${grant.path} \u7684\u5167\u5bb9\uff08\u53ea\u770b\u4e0d\u6539\uff09\uff0c\u672c\u6b21\u5c0d\u8a71\u5167\u4e0d\u518d\u554f\u3002`
        : `\u67e5\u770b ${grant.path} \u88e1\u7684\u5167\u5bb9\uff08\u53ea\u770b\u4e0d\u6539\uff09\uff0c\u672c\u6b21\u5c0d\u8a71\u5167\u4e0d\u518d\u554f\u3002`
    }
    if (locale === 'en') {
      return grant.kind === 'file'
        ? `View file ${grant.path} (read-only), and won't ask again in this chat.`
        : `View contents of ${grant.path} (read-only), and won't ask again in this chat.`
    }
    return grant.kind === 'file'
      ? `\u770b\u6587\u4ef6 ${grant.path} \u7684\u5185\u5bb9\uff08\u53ea\u770b\u4e0d\u6539\uff09\uff0c\u672c\u6b21\u5bf9\u8bdd\u5185\u4e0d\u518d\u95ee\u3002`
      : `\u770b ${grant.path} \u91cc\u7684\u5185\u5bb9\uff08\u53ea\u770b\u4e0d\u6539\uff09\uff0c\u672c\u6b21\u5bf9\u8bdd\u5185\u4e0d\u518d\u95ee\u3002`
  }
  if (locale === 'zh-Hant') {
    return grant.kind === 'file'
      ? `\u4fee\u6539\u6a94\u6848 ${grant.path}\uff0c\u6bcf\u6b21\u6539\u52d5\u90fd\u80fd\u64a4\u92b7\uff0c\u672c\u6b21\u5c0d\u8a71\u5167\u4e0d\u518d\u554f\u3002`
      : `\u4fee\u6539 ${grant.path} \u88e1\u7684\u6a94\u6848\uff0c\u6bcf\u6b21\u6539\u52d5\u90fd\u80fd\u64a4\u92b7\uff0c\u672c\u6b21\u5c0d\u8a71\u5167\u4e0d\u518d\u554f\u3002`
  }
  if (locale === 'en') {
    return grant.kind === 'file'
      ? `Edit file ${grant.path}. Every change can be undone, and won't ask again in this chat.`
      : `Edit files in ${grant.path}. Every change can be undone, and won't ask again in this chat.`
  }
  return grant.kind === 'file'
    ? `\u6539\u6587\u4ef6 ${grant.path}\uff0c\u6bcf\u6b21\u6539\u52a8\u90fd\u80fd\u64a4\u9500\uff0c\u672c\u6b21\u5bf9\u8bdd\u5185\u4e0d\u518d\u95ee\u3002`
    : `\u6539 ${grant.path} \u91cc\u7684\u6587\u4ef6\uff0c\u6bcf\u6b21\u6539\u52a8\u90fd\u80fd\u64a4\u9500\uff0c\u672c\u6b21\u5bf9\u8bdd\u5185\u4e0d\u518d\u95ee\u3002`
}
