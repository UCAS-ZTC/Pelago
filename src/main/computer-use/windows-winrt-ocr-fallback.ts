import { execFile } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { ComputerVisualRef } from '../../shared/computer/computer-use-runtime-types'
import { normalizeVisualRefs, type RawVisualOcrRegion } from './ocr-visual-fallback'

const execFileAsync = promisify(execFile)

export type WindowsOcrFallbackRunner = (
  imagePath: string,
  languages: readonly string[]
) => Promise<RawVisualOcrRegion[]>

/**
 * Graceful zero-dependency Windows WinRT OCR helper over a captured PNG buffer.
 * Returns an empty list on non-Windows hosts or missing WinRT language packs.
 */
export async function runWindowsWinRtOcrFromPngBuffer(
  pngBuffer: Buffer,
  options: {
    platform?: NodeJS.Platform
    languages?: readonly string[]
    maxResults?: number
    coordinateScale?: number
    runner?: WindowsOcrFallbackRunner
  } = {}
): Promise<ComputerVisualRef[]> {
  if ((options.platform ?? process.platform) !== 'win32' || pngBuffer.length === 0) {
    return []
  }
  const tempDir = await mkdtemp(join(tmpdir(), 'pelago-winrt-ocr-'))
  const imagePath = join(tempDir, 'capture.png')
  try {
    await writeFile(imagePath, pngBuffer, { mode: 0o600 })
    const raw = options.runner
      ? await options.runner(imagePath, options.languages ?? [])
      : await invokePowerShellWinRtOcr(imagePath, options.languages ?? [])
    return normalizeVisualRefs(raw, {
      maxResults: options.maxResults,
      coordinateScale: options.coordinateScale,
      defaultSource: 'winrt-ocr'
    })
  } catch {
    return []
  } finally {
    await rm(tempDir, { recursive: true, force: true }).catch(() => undefined)
  }
}

async function invokePowerShellWinRtOcr(
  imagePath: string,
  languages: readonly string[]
): Promise<RawVisualOcrRegion[]> {
  const script = [
    '$ErrorActionPreference = "Stop"',
    'Add-Type -AssemblyName System.Runtime.WindowsRuntime',
    '[void][Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]',
    '[void][Windows.Globalization.Language, Windows.Foundation, ContentType = WindowsRuntime]',
    '[void][Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType = WindowsRuntime]',
    '[void][Windows.Storage.StorageFile, Windows.Foundation, ContentType = WindowsRuntime]',
    '$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq "AsTask" -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq "IAsyncOperation`1" })[0]',
    'function Await-WinRt($op, $t) { $m = $asTask.MakeGenericMethod($t); $task = $m.Invoke($null, @($op)); $task.Wait(10000) | Out-Null; $task.Result }',
    '$file = Await-WinRt ([Windows.Storage.StorageFile]::GetFileFromPathAsync($env:PELAGO_OCR_IMAGE)) ([Windows.Storage.StorageFile])',
    '$stream = Await-WinRt ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])',
    '$decoder = Await-WinRt ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])',
    '$bitmap = Await-WinRt ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])',
    '$engine = $null',
    'if ($env:PELAGO_OCR_LANGUAGES) { foreach ($tag in ($env:PELAGO_OCR_LANGUAGES -split ",")) { $trimmed = $tag.Trim(); if (-not $trimmed) { continue }; try { $lang = [Windows.Globalization.Language]::new($trimmed); if ([Windows.Media.Ocr.OcrEngine]::IsLanguageSupported($lang)) { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lang); if ($null -ne $engine) { break } } } catch {} } }',
    'if ($null -eq $engine) { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages() }',
    'if ($null -eq $engine) { Write-Output "[]"; exit 0 }',
    '$res = Await-WinRt ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])',
    '$out = @()',
    'foreach ($line in $res.Lines) {',
    '  $minX = [double]::PositiveInfinity; $minY = [double]::PositiveInfinity; $maxX = 0.0; $maxY = 0.0',
    '  foreach ($w in $line.Words) { $r = $w.BoundingRect; if ($r.X -lt $minX) { $minX = $r.X }; if ($r.Y -lt $minY) { $minY = $r.Y }; if (($r.X + $r.Width) -gt $maxX) { $maxX = $r.X + $r.Width }; if (($r.Y + $r.Height) -gt $maxY) { $maxY = $r.Y + $r.Height } }',
    '  if ($maxX -gt $minX -and $maxY -gt $minY) { $out += [pscustomobject]@{ text = $line.Text; confidence = 1.0; source = "winrt-ocr"; bounds = [pscustomobject]@{ x = $minX; y = $minY; width = ($maxX - $minX); height = ($maxY - $minY) } } }',
    '}',
    'ConvertTo-Json -InputObject $out -Compress -Depth 6'
  ].join('; ')
  const { stdout } = await execFileAsync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', script],
    {
      timeout: 12_000,
      maxBuffer: 2 * 1024 * 1024,
      env: {
        ...process.env,
        PELAGO_OCR_IMAGE: imagePath,
        PELAGO_OCR_LANGUAGES: languages.join(',')
      }
    }
  )
  const parsed: unknown = JSON.parse(stdout.trim() || '[]')
  return Array.isArray(parsed) ? (parsed as RawVisualOcrRegion[]) : []
}
