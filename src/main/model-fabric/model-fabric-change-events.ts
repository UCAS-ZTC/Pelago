// Lightweight leaf emitter notified when Model Fabric providers, keys, models or route groups change.
const listeners = new Set<() => void>()

export function onModelFabricProvidersChanged(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function notifyModelFabricProvidersChanged(): void {
  listeners.forEach((listener) => listener())
}
