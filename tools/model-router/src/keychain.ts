import { spawnSync } from 'node:child_process'

import type { Config } from './config.ts'

/** The Keychain service every provider key is stored under; the account is the key's variable name. */
export const KEYCHAIN_SERVICE = 'claude-model-router'
const SECURITY = '/usr/bin/security'

export type RunResult = { readonly status: number | null; readonly stdout: string }

/**
 * Runs `security` with `args`. `interactive` hands it the terminal, so it can
 * prompt for the key itself and the key never passes through this process.
 */
export type Runner = (args: readonly string[], interactive: boolean) => RunResult

export const runSecurity: Runner = (args, interactive) => {
  const result = spawnSync(SECURITY, args, {
    encoding: 'utf8',
    stdio: interactive ? 'inherit' : ['ignore', 'pipe', 'ignore'],
  })

  return { status: result.status, stdout: result.stdout ?? '' }
}

/** macOS only. `MODEL_ROUTER_NO_KEYCHAIN=1` turns it off (tests, or keys kept in the environment only). */
export function isKeychainAvailable(
  platform: string = process.platform,
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  return platform === 'darwin' && env.MODEL_ROUTER_NO_KEYCHAIN !== '1'
}

/** The key stored for `name`, or undefined when there is none (or no Keychain). */
export function readKey(name: string, run: Runner = runSecurity): string | undefined {
  if (!isKeychainAvailable()) {
    return undefined
  }

  const { status, stdout } = run(['find-generic-password', '-s', KEYCHAIN_SERVICE, '-a', name, '-w'], false)
  const key = stdout.replace(/\r?\n$/, '')

  return status === 0 && key !== '' ? key : undefined
}

/**
 * Asks for the key for `name` on the terminal and stores it, replacing any
 * earlier one. `-w` is last and has no value, so `security` prompts for it:
 * the key is never an argument, so `ps` cannot show it.
 *
 * @throws Error when `security` fails or is cancelled
 */
export function storeKey(name: string, run: Runner = runSecurity): void {
  const { status } = run(['add-generic-password', '-U', '-s', KEYCHAIN_SERVICE, '-a', name, '-w'], true)

  if (status !== 0) {
    throw new Error(`could not store ${name} in the Keychain (security exited ${status ?? 'on a signal'})`)
  }
}

/** Whether a key for `name` is stored, without reading it. */
export function hasKey(name: string, run: Runner = runSecurity): boolean {
  if (!isKeychainAvailable()) {
    return false
  }

  const { status } = run(['find-generic-password', '-s', KEYCHAIN_SERVICE, '-a', name], false)

  return status === 0
}

export type KeySource = 'env' | 'keychain' | 'missing'

export type ResolvedKeys = {
  /** A copy of `env` with each missing key filled from the Keychain. */
  readonly env: Readonly<Record<string, string | undefined>>
  readonly sources: ReadonlyMap<string, KeySource>
}

/**
 * Finds each model's key: the environment wins, then the Keychain. Returns a
 * new environment for the router; `env` itself is not changed.
 */
export function resolveKeys(
  config: Config,
  env: Readonly<Record<string, string | undefined>>,
  read: (name: string) => string | undefined = name => readKey(name),
): ResolvedKeys {
  const names = [...new Set(config.models.map(model => model.apiKeyEnv))]
  const found = names.map(name => {
    const fromEnv = env[name]

    if (fromEnv !== undefined && fromEnv !== '') {
      return { name, source: 'env' as const, value: fromEnv }
    }

    const fromKeychain = read(name)

    return fromKeychain === undefined
      ? { name, source: 'missing' as const, value: undefined }
      : { name, source: 'keychain' as const, value: fromKeychain }
  })
  const filled = Object.fromEntries(found.filter(key => key.source === 'keychain').map(key => [key.name, key.value]))

  return {
    env: { ...env, ...filled },
    sources: new Map(found.map(key => [key.name, key.source])),
  }
}
