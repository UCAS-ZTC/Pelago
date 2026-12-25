import type { PairingOffer } from '../../../src/shared/remote-runtime/pairing/mobile-relay-pairing-offer'

/** A runtime-scope link pairs as another Pelago client: the host refuses the phone's capabilities and hides its chats. */
export class RuntimeAccessLinkError extends Error {
  constructor() {
    super('pairing link is for another Pelago client, not Pelago Mobile')
  }
}

export function assertMobilePairingOffer(offer: PairingOffer): void {
  if (offer.scope === 'runtime') {
    throw new RuntimeAccessLinkError()
  }
}
