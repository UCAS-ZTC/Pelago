import type { ReactNode } from 'react'
import {
  NativeChatRoomContext,
  type useNativeChatComposerMentions
} from './native-chat-composer-room'
import {
  NativeChatBotChatChooserContext,
  NativeChatPelagoReferencesContext
} from './native-chat-room-context'

/** What a composer's `@` list and its bot pills read: the room's members, pelago:// references, and the chat chooser. */
export function NativeChatComposerRoomProvider({
  mentions,
  children
}: {
  mentions: Pick<ReturnType<typeof useNativeChatComposerMentions>, 'roomContext' | 'chooser'> & {
    pelagoReferences?: ReturnType<typeof useNativeChatComposerMentions>['pelagoReferences']
  }
  children: ReactNode
}): React.JSX.Element {
  return (
    <NativeChatRoomContext.Provider value={mentions.roomContext}>
      <NativeChatPelagoReferencesContext.Provider value={mentions.pelagoReferences}>
        <NativeChatBotChatChooserContext.Provider value={mentions.chooser}>
          {children}
        </NativeChatBotChatChooserContext.Provider>
      </NativeChatPelagoReferencesContext.Provider>
    </NativeChatRoomContext.Provider>
  )
}
