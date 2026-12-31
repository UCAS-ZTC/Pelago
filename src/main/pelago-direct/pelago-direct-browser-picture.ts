// Saves a picture of the controlled browser as a file, for the built-in tool and its command alike.
import { writeFile } from 'node:fs/promises'
import { ensureSandboxedParentDir, resolveSandboxedWritePath } from './pelago-direct-path-sandbox'
import { checkNewOnlySharedDeliverableCollision } from './pelago-direct-shared-file-guard'
import type { DirectToolExecutionOutput, DirectToolRunContext } from './pelago-direct-tool-runner'

type BrowserPicture = { mediaType: string; data: string }

async function savePicture(
  path: string,
  image: BrowserPicture | undefined,
  ctx: DirectToolRunContext
): Promise<string> {
  if (!image?.data) {
    throw new Error('the browser gave no picture.')
  }
  const isJpeg = image.mediaType === 'image/jpeg'
  if (!(isJpeg ? /\.jpe?g$/i : /\.png$/i).test(path)) {
    throw new Error(`the name must end in ${isJpeg ? '.jpg' : '.png'}.`)
  }
  const resolved = await resolveSandboxedWritePath(ctx.launchDirectory, path, ctx)
  await ensureSandboxedParentDir(resolved.realRoot, resolved.targetPath)
  try {
    // Only a new file: a picture never takes the place of something that is there.
    await writeFile(resolved.targetPath, Buffer.from(image.data, 'base64'), { flag: 'wx' })
  } catch (error) {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only `code` is read, and it may be absent.
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      const collision = await checkNewOnlySharedDeliverableCollision(resolved.targetPath, 'browser_screenshot', ctx)
      throw new Error(collision ?? 'there is a file of that name already. Choose another name.', { cause: error })
    }
    throw error
  }
  return resolved.displayPath
}

export async function withSavedPicture(
  output: DirectToolExecutionOutput,
  path: string,
  image: BrowserPicture | undefined,
  ctx: DirectToolRunContext
): Promise<DirectToolExecutionOutput> {
  if (output.isError) {
    return output
  }
  try {
    const saved = await savePicture(path, image, ctx)
    return { ...output, text: `${output.text}\nSaved screenshot to: ${saved}` }
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error)
    return { ...output, text: `Could not save the picture: ${why} Nothing was saved.`, isError: true }
  }
}
