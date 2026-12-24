import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

export const WORKSPACE_EXEC_METHOD_NAME = 'workspace.exec' as const
export const WORKSPACE_EXEC_MAX_COMMAND_CHARS = 32_768
export const WORKSPACE_EXEC_MIN_TIMEOUT_MS = 500
export const WORKSPACE_EXEC_MAX_TIMEOUT_MS = 300_000

export const WorkspaceExecParams = lazyZodSchema(() =>
  z
    .object({
      worktree: z
        .unknown()
        .transform((v) => (typeof v === 'string' ? v : ''))
        .pipe(z.string().min(1, 'Missing worktree selector')),
      command: z
        .unknown()
        .transform((v) => (typeof v === 'string' ? v : ''))
        .pipe(
          z
            .string()
            .min(1, 'Missing shell command')
            .max(WORKSPACE_EXEC_MAX_COMMAND_CHARS, 'Shell command exceeds maximum length')
        ),
      cwd: z.string().max(4096).optional(),
      timeoutMs: z
        .number()
        .int()
        .min(WORKSPACE_EXEC_MIN_TIMEOUT_MS)
        .max(WORKSPACE_EXEC_MAX_TIMEOUT_MS)
        .optional()
    })
    .strict()
)

export type WorkspaceExecInput = z.infer<typeof WorkspaceExecParams>

export type WorkspaceExecResult = {
  exitCode: number | null
  signal: string | null
  timedOut: boolean
  outputTruncated: boolean
  stdout: string
  stderr: string
  combinedText: string
  isError: boolean
}
