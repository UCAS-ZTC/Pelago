import { StyleSheet, Text, View } from 'react-native'
import { tuiAgentDisplayName } from '../../../../../src/shared/agent-launch/catalog/tui-agent-display-names'
import type { Translate } from '../../../i18n/mobile-i18n'
import { spacing, typography } from '../../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../../theme/themed-styles'

/** A quiet line across the transcript with a label in the middle. */
export function MobileNativeChatDivider({ label }: { label: string }): React.JSX.Element {
  const mobileNativeChatDividerStyles = useThemedStyles(mobileNativeChatDividerStylesSheet)
  return (
    <View
      style={mobileNativeChatDividerStyles.divider}
      accessibilityRole="text"
      accessibilityLabel={label}
    >
      <View style={mobileNativeChatDividerStyles.rule} />
      <Text style={mobileNativeChatDividerStyles.dividerLabel}>{label}</Text>
      <View style={mobileNativeChatDividerStyles.rule} />
    </View>
  )
}

/** Formats a localized harness-switch divider label with optional target model. */
export function formatMobileHarnessSwitchedLabel(
  look: { fromAgent: string; toAgent: string; toModel?: string },
  t: Translate
): string {
  const from = tuiAgentDisplayName(look.fromAgent) ?? look.fromAgent
  const to = tuiAgentDisplayName(look.toAgent) ?? look.toAgent
  const base = t(
    'components.native-chat.notices.harnessSwitched',
    'Switched from {{from}} to {{to}}',
    { from, to }
  )
  return look.toModel ? `${base} (${look.toModel})` : base
}

export const mobileNativeChatDividerStylesSheet = themedStyleSheet((colors) => ({
  divider: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.sm
  },
  rule: {
    flex: 1,
    minWidth: 16,
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.borderSubtle
  },
  dividerLabel: {
    color: colors.textMuted,
    fontSize: typography.metaSize,
    flexShrink: 1,
    textAlign: 'center'
  }
}))
