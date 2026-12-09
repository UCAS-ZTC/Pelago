import type { SpeechModelManifest } from '../../shared/speech/speech-types'
import transcribeCppPackages from '../../shared/speech/native-recognizer/transcribe-cpp-packages.json'
import { hasLocalSpeechRecognizer } from './stt-worker-paths'

export function supportsLocalSpeechRecognition(
  platform: NodeJS.Platform = process.platform,
  architecture: string = process.arch
): boolean {
  return Object.hasOwn(transcribeCppPackages, `${platform}-${architecture}`)
}

export function getSupportedSpeechModels(
  models: SpeechModelManifest[],
  platform: NodeJS.Platform = process.platform,
  architecture: string = process.arch,
  localRecognizerAvailable = true
): SpeechModelManifest[] {
  if (localRecognizerAvailable && supportsLocalSpeechRecognition(platform, architecture)) {
    return models
  }
  // Offer cloud models when the packaged speech engine is omitted or has no native build for this host.
  return models.filter((model) => model.provider !== 'local')
}

export function getAvailableSpeechModels(
  models: SpeechModelManifest[],
  platform: NodeJS.Platform = process.platform,
  architecture: string = process.arch
): SpeechModelManifest[] {
  const localAvailable =
    platform === process.platform && architecture === process.arch
      ? hasLocalSpeechRecognizer()
      : true
  return getSupportedSpeechModels(models, platform, architecture, localAvailable)
}

export function assertLocalSpeechRecognizerAvailable(): void {
  if (!hasLocalSpeechRecognizer()) {
    throw new Error(
      'Local speech engine is omitted in this slim build; choose a cloud model or rebuild with PELAGO_BUNDLE_SPEECH=1.'
    )
  }
}

export function getSupportedSpeechModelSelection(
  selectedModelId: string,
  models: SpeechModelManifest[],
  platform: NodeJS.Platform = process.platform,
  architecture: string = process.arch,
  localRecognizerAvailable = true
): string {
  if (!selectedModelId) {
    return ''
  }
  return getSupportedSpeechModels(models, platform, architecture, localRecognizerAvailable).some(
    (model) => model.id === selectedModelId
  )
    ? selectedModelId
    : ''
}
