// Signs in to one saved server with exactly what the owner saved: no local keys, no agent, no ssh config.
import { createHash } from 'node:crypto'
import type { Client, ConnectConfig, Prompt } from 'ssh2'
import type { PelagoComputer } from '../../../shared/ztc-bots/pelago-company-tool'
import {
  PELAGO_COMPUTER_PROBLEMS,
  type PelagoComputerProblem
} from '../../../shared/ztc-bots/pelago-computer-words'
import { isKeyboardInteractivePasswordPrompt } from '../../ssh/authentication/ssh-keyboard-interactive'
import { loadSsh2 } from '../../ssh/authentication/ssh2-module-load'
import { formatHostKeyFingerprint } from '../../ssh/host-keys/ssh-known-hosts'

const SIGN_IN_TIMEOUT_MS = 20_000

export type ComputerSignIn = {
  entryId: string
  computer: PelagoComputer
  /** The password or the private key. */
  secret: string
  passphrase: string | null
}

export class PelagoComputerError extends Error {
  readonly problem: PelagoComputerProblem
  constructor(problem: PelagoComputerProblem) {
    super(PELAGO_COMPUTER_PROBLEMS[problem])
    this.name = 'PelagoComputerError'
    this.problem = problem
  }
}

export const hostKeyOf = (key: Buffer): string =>
  formatHostKeyFingerprint(createHash('sha256').update(key).digest('base64'))

/** What a paste through a web page or a Windows editor does to a key. */
function tidyKey(secret: string): string {
  return `${secret.replace(/\r\n?/g, '\n').trim()}\n`
}

function readableKey(secret: string, passphrase: string | null): string {
  const key = tidyKey(secret)
  const parsed = loadSsh2().utils.parseKey(key, passphrase ?? undefined)
  const first = Array.isArray(parsed) ? parsed[0] : parsed
  if (!first || first instanceof Error || !first.isPrivateKey()) {
    throw new PelagoComputerError('key_unreadable')
  }
  return key
}

function problemOf(error: Error): PelagoComputerProblem {
  const level = 'level' in error ? error.level : undefined
  return level === 'client-authentication'
    ? 'refused'
    : level === 'client-timeout'
      ? 'timed_out'
      : 'unreachable'
}

/** Resolves once signed in; `hostKey` is what the server showed. */
export function signInToComputer(
  input: ComputerSignIn,
  timeoutMs: number = SIGN_IN_TIMEOUT_MS
): Promise<{ client: Client; hostKey: string }> {
  const { computer, secret, passphrase } = input
  const byPassword = computer.signIn === 'password'
  return new Promise((resolve, reject) => {
    const config: ConnectConfig = {
      host: computer.host,
      port: computer.port,
      username: computer.user,
      readyTimeout: timeoutMs,
      keepaliveInterval: 15_000,
      ...(byPassword
        ? { password: secret, tryKeyboard: true }
        : { privateKey: readableKey(secret, passphrase), ...(passphrase ? { passphrase } : {}) })
    }
    const client = new (loadSsh2().Client)()
    let hostKey = ''
    let problem: PelagoComputerProblem | null = null
    let isAnswered = false
    let isSettled = false
    config.hostVerifier = (key: Buffer): boolean => {
      hostKey = hostKeyOf(key)
      if (computer.hostKey !== null && computer.hostKey !== hostKey) {
        problem = 'host_key_changed'
        return false
      }
      return true
    }
    const fail = (error: Error): void => {
      if (isSettled) {
        return
      }
      isSettled = true
      client.destroy()
      reject(new PelagoComputerError(problem ?? problemOf(error)))
    }
    client.on(
      'keyboard-interactive',
      (_name: string, _instructions: string, _lang: string, prompts: Prompt[], finish) => {
        if (prompts.length === 0) {
          finish([])
          return
        }
        // Once: a password asked for again was refused, and asking on would lock the account.
        if (!isAnswered && prompts.length === 1 && isKeyboardInteractivePasswordPrompt(prompts[0]!)) {
          isAnswered = true
          finish([secret])
          return
        }
        if (!isAnswered || !prompts.every(isKeyboardInteractivePasswordPrompt)) {
          problem = 'one_time_code'
        }
        finish([])
      }
    )
    // Stays: a signed-in connection may still fail later, and an unheard error would end the process.
    client.on('error', fail)
    client.on('close', () => fail(new Error('closed')))
    client.on('ready', () => {
      isSettled = true
      resolve({ client, hostKey })
    })
    client.connect(config)
  })
}
