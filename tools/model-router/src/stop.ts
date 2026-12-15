import { execFileSync } from 'node:child_process'
import { createHmac, randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { HEALTH_PATH } from './server.ts'

const NONCE_BYTES = 16
const HEALTH_TIMEOUT_MS = 1000
const STOP_ATTEMPTS = 30
const STOP_WAIT_MS = 100

/** Where the launcher keeps the per-user secret. */
export function tokenFileOf(env: Readonly<Record<string, string | undefined>> = process.env): string {
  return join(env.XDG_STATE_HOME ?? join(homedir(), '.local', 'state'), 'claude-model-router', 'token')
}

export type RouterState = 'ours' | 'other' | 'none'

/** Whether what answers on `port` is our router: it must prove it holds `token`. */
export async function routerState(port: number, token: string | undefined): Promise<RouterState> {
  const nonce = randomBytes(NONCE_BYTES).toString('hex')
  let answer: unknown

  try {
    const response = await fetch(`http://127.0.0.1:${port}${HEALTH_PATH}?nonce=${nonce}`, {
      signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS),
    })

    answer = await response.json().catch(() => undefined)
  } catch {
    return 'none'
  }

  const expected = token === undefined ? undefined : createHmac('sha256', token).update(nonce).digest('hex')
  const proof = typeof answer === 'object' && answer !== null ? (answer as { proof?: unknown }).proof : undefined

  return expected !== undefined && proof === expected ? 'ours' : 'other'
}

function listeningPids(port: number): readonly number[] {
  try {
    const out = execFileSync('lsof', ['-ti', `tcp:${port}`, '-sTCP:LISTEN'], { encoding: 'utf8' })

    return out.split('\n').map(Number).filter(pid => Number.isInteger(pid) && pid > 0)
  } catch {
    return []
  }
}

async function readToken(path: string): Promise<string | undefined> {
  const text = await readFile(path, 'utf8').catch(() => undefined)

  return text === undefined || text.trim() === '' ? undefined : text.trim()
}

export type StopResult = 'stopped' | 'not-running' | 'not-ours' | 'still-running'

/**
 * Stops the router on `port` so the launcher starts a fresh one with the new
 * config and keys. Refuses to signal anything that cannot prove it is ours.
 */
export async function stopRouter(port: number, tokenFile: string = tokenFileOf()): Promise<StopResult> {
  const token = await readToken(tokenFile)
  const state = await routerState(port, token)

  if (state !== 'ours') {
    return state === 'none' ? 'not-running' : 'not-ours'
  }

  for (const pid of listeningPids(port)) {
    process.kill(pid, 'SIGTERM')
  }

  for (let attempt = 0; attempt < STOP_ATTEMPTS; attempt += 1) {
    if ((await routerState(port, token)) === 'none') {
      return 'stopped'
    }

    await new Promise(resolve => setTimeout(resolve, STOP_WAIT_MS))
  }

  return 'still-running'
}
