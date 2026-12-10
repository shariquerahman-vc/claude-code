import { readFile, stat } from 'node:fs/promises'

export const DEFAULT_PORT = 8790
export const DEFAULT_ANTHROPIC_BASE_URL = 'https://api.anthropic.com'
const MAX_PORT = 65535
const ENV_NAME = /^[A-Z_][A-Z0-9_]*$/
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]'])
const AUTH_STYLES = ['x-api-key', 'bearer'] as const
/** Variables that hold Claude credentials or the router's own secret: never a provider's key. */
const RESERVED_ENV_PREFIXES = ['ANTHROPIC_', 'CLAUDE_', 'MODEL_ROUTER_']
/** Group- or world-writable: someone else could point your login elsewhere. */
const WRITABLE_BY_OTHERS = 0o022

/** How the provider wants its key: Anthropic-style `x-api-key`, or `Authorization: Bearer`. */
export type AuthStyle = (typeof AUTH_STYLES)[number]

/** One third-party model the picker lists and the router sends to its provider. */
export type ProviderModel = {
  /** The id Claude Code sends, and the picker row's `model`. */
  readonly id: string
  readonly label: string
  readonly description: string | undefined
  /** The provider's Anthropic-compatible base URL; `/v1/messages` is appended. */
  readonly baseUrl: string
  /** The id the provider knows the model by. */
  readonly upstreamModel: string
  /** The environment variable that holds the provider's API key. */
  readonly apiKeyEnv: string
  readonly auth: AuthStyle
}

export type Config = {
  readonly port: number
  readonly anthropicBaseUrl: string
  readonly models: readonly ProviderModel[]
}

export type ConfigResult =
  | { readonly ok: true; readonly config: Config }
  | { readonly ok: false; readonly errors: readonly string[] }

type Fields = Readonly<Record<string, unknown>>

function isFields(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

/** Errors for a base URL: https, or http to this machine only. */
function urlErrors(where: string, value: unknown): string[] {
  if (typeof value !== 'string') {
    return [`${where}: must be a URL string`]
  }

  try {
    const url = new URL(value)
    const isLocal = LOCAL_HOSTS.has(url.hostname)

    return url.protocol === 'https:' || (url.protocol === 'http:' && isLocal)
      ? []
      : [`${where}: must use https (plain http is allowed only for 127.0.0.1/localhost)`]
  } catch {
    return [`${where}: is not a valid URL`]
  }
}

function modelErrors(where: string, raw: Fields): string[] {
  const id = optionalString(raw.id)

  return [
    ...(id === undefined ? [`${where}.id: must be a non-empty string`] : []),
    ...(id?.toLowerCase().startsWith('claude')
      ? [`${where}.id: must not start with "claude", so Claude models always keep your login`]
      : []),
    ...urlErrors(`${where}.baseUrl`, raw.baseUrl),
    ...(typeof raw.apiKeyEnv === 'string' && ENV_NAME.test(raw.apiKeyEnv)
      ? []
      : [`${where}.apiKeyEnv: must be an environment variable name like GLM_API_KEY`]),
    ...(typeof raw.apiKeyEnv === 'string' && RESERVED_ENV_PREFIXES.some(prefix => String(raw.apiKeyEnv).startsWith(prefix))
      ? [`${where}.apiKeyEnv: must not name a Claude or router credential (${RESERVED_ENV_PREFIXES.join('*, ')}*)`]
      : []),
    ...(raw.auth === undefined || AUTH_STYLES.includes(raw.auth as AuthStyle)
      ? []
      : [`${where}.auth: must be one of ${AUTH_STYLES.join(', ')}`]),
  ]
}

function modelOf(raw: Fields): ProviderModel {
  const id = String(raw.id).trim()

  return {
    id,
    label: optionalString(raw.label) ?? id,
    description: optionalString(raw.description),
    baseUrl: String(raw.baseUrl).replace(/\/+$/, ''),
    upstreamModel: optionalString(raw.upstreamModel) ?? id,
    apiKeyEnv: String(raw.apiKeyEnv),
    auth: (raw.auth as AuthStyle | undefined) ?? 'x-api-key',
  }
}

function portErrors(port: unknown): string[] {
  return port === undefined ||
    (typeof port === 'number' && Number.isInteger(port) && port > 0 && port <= MAX_PORT)
    ? []
    : [`port: must be an integer from 1 to ${MAX_PORT}`]
}

function duplicateErrors(models: readonly Fields[]): string[] {
  const ids = models.map(model => optionalString(model.id)).filter(id => id !== undefined)

  return [...new Set(ids.filter((id, index) => ids.indexOf(id) !== index))].map(
    id => `models: duplicate id "${id}"`,
  )
}

/**
 * Validates a parsed config file, collecting every problem rather than the first.
 */
export function parseConfig(raw: unknown): ConfigResult {
  if (!isFields(raw) || !Array.isArray(raw.models)) {
    return { ok: false, errors: ['config: must be an object with a "models" array'] }
  }

  const entries: readonly unknown[] = raw.models
  const errors = [
    ...portErrors(raw.port),
    ...(raw.anthropicBaseUrl === undefined ? [] : urlErrors('anthropicBaseUrl', raw.anthropicBaseUrl)),
    ...entries.flatMap((entry, index) =>
      isFields(entry) ? modelErrors(`models[${index}]`, entry) : [`models[${index}]: must be an object`],
    ),
    ...duplicateErrors(entries.filter(isFields)),
  ]

  if (errors.length > 0) {
    return { ok: false, errors }
  }

  return {
    ok: true,
    config: {
      port: typeof raw.port === 'number' ? raw.port : DEFAULT_PORT,
      anthropicBaseUrl: String(raw.anthropicBaseUrl ?? DEFAULT_ANTHROPIC_BASE_URL).replace(/\/+$/, ''),
      models: entries.filter(isFields).map(modelOf),
    },
  }
}

/**
 * Reads and validates the config file at `path`.
 *
 * @throws Error naming the file and every problem when it cannot be used
 */
export async function loadConfig(path: string): Promise<Config> {
  let text: string

  try {
    if (((await stat(path)).mode & WRITABLE_BY_OTHERS) !== 0) {
      throw new Error('it is writable by other users; run: chmod 600 ' + path)
    }

    text = await readFile(path, 'utf8')
  } catch (error: unknown) {
    throw new Error(`cannot read config ${path}: ${(error as Error).message}`)
  }

  let raw: unknown

  try {
    raw = JSON.parse(text)
  } catch (error: unknown) {
    throw new Error(`config ${path} is not valid JSON: ${(error as Error).message}`)
  }

  const result = parseConfig(raw)

  if (!result.ok) {
    throw new Error(`config ${path} has problems:\n  - ${result.errors.join('\n  - ')}`)
  }

  return result.config
}
