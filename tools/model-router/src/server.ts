import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream } from 'node:stream/web'

import { modelOf, withModel } from './body.ts'
import type { Config } from './config.ts'
import { refusalOf } from './guard.ts'
import {
  passthroughHeadersOf,
  providerHeadersOf,
  providerResponseHeadersOf,
  responseHeadersOf,
  TOKEN_HEADER,
  type OutgoingHeaders,
} from './headers.ts'
import { routeOf, type Route } from './route.ts'

export { TOKEN_HEADER } from './headers.ts'

/** The Messages API paths whose body names a model; only these are ever re-routed. */
const MODEL_PATHS = new Set(['/v1/messages', '/v1/messages/count_tokens'])
export const HEALTH_PATH = '/__model-router/health'
/** Claude Code's largest requests (long transcripts, images) stay well under this. */
const MAX_BODY_BYTES = 64 * 1024 * 1024
/** How long an upstream may take to start answering; a stream may then run on. */
const DEFAULT_UPSTREAM_TIMEOUT_MS = 5 * 60 * 1000
const MAX_NONCE_CHARS = 128
const BODYLESS = new Set(['GET', 'HEAD'])
const REDIRECT_MIN = 300
const REDIRECT_MAX = 399

export type RouterDeps = {
  readonly config: Config
  /** Where provider keys are looked up, by each model's `apiKeyEnv`. */
  readonly env: Readonly<Record<string, string | undefined>>
  /** The secret the launcher gave Claude Code; required to use a provider. */
  readonly token: string
  readonly upstreamTimeoutMs?: number
  /** One line per request; never given header values or bodies. */
  readonly log: (line: string) => void
}

type Upstream = {
  readonly url: string
  readonly headers: OutgoingHeaders
  readonly body: Buffer | string | undefined
  readonly label: string
  readonly isProvider: boolean
}

class RouterError extends Error {
  readonly status: number
  readonly type: string

  constructor(status: number, type: string, message: string) {
    super(message)
    this.status = status
    this.type = type
  }
}

function sendError(res: ServerResponse, error: RouterError): void {
  if (res.headersSent) {
    res.destroy()

    return
  }

  res.writeHead(error.status, { 'content-type': 'application/json' })
  res.end(JSON.stringify({ type: 'error', error: { type: error.type, message: `model-router: ${error.message}` } }))
}

function sendJson(res: ServerResponse, value: unknown): void {
  res.writeHead(200, { 'content-type': 'application/json' })
  res.end(JSON.stringify(value))
}

/** Constant-time comparison of two secrets of any length. */
function isSameSecret(given: string, expected: string): boolean {
  const digest = (text: string): Buffer => createHash('sha256').update(text).digest()

  return timingSafeEqual(digest(given), digest(expected))
}

/**
 * The request target, which must be a path: one `/`, never `//` (a
 * network-path reference that would change the host) and never a full URL.
 */
function targetOf(req: IncomingMessage): URL {
  const raw = req.url ?? ''

  if (!raw.startsWith('/') || raw.startsWith('//')) {
    throw new RouterError(400, 'invalid_request_error', 'request target must be a path')
  }

  try {
    return new URL(raw, 'http://router.local')
  } catch {
    throw new RouterError(400, 'invalid_request_error', 'request target is not a valid path')
  }
}

async function readBody(req: IncomingMessage): Promise<Buffer> {
  if (Number(req.headers['content-length'] ?? 0) > MAX_BODY_BYTES) {
    throw new RouterError(413, 'request_too_large', `request body is over ${MAX_BODY_BYTES} bytes`)
  }

  const chunks: Buffer[] = []
  let size = 0

  for await (const chunk of req) {
    size += (chunk as Buffer).length

    if (size > MAX_BODY_BYTES) {
      throw new RouterError(413, 'request_too_large', `request body is over ${MAX_BODY_BYTES} bytes`)
    }

    chunks.push(chunk as Buffer)
  }

  return Buffer.concat(chunks)
}

function anthropicUpstream(deps: RouterDeps, req: IncomingMessage, target: URL, body: Buffer | undefined): Upstream {
  const base = new URL(deps.config.anthropicBaseUrl)
  const url = new URL(`${base.pathname.replace(/\/$/, '')}${target.pathname}${target.search}`, base)

  if (url.origin !== base.origin) {
    throw new RouterError(400, 'invalid_request_error', 'request target leaves the Anthropic API')
  }

  return { url: url.href, headers: passthroughHeadersOf(req.headers), body, label: 'anthropic', isProvider: false }
}

function providerUpstream(
  deps: RouterDeps,
  req: IncomingMessage,
  route: Extract<Route, { kind: 'provider' }>,
  path: string,
  body: Buffer,
): Upstream {
  const { model } = route
  const given = req.headers[TOKEN_HEADER]

  if (typeof given !== 'string' || !isSameSecret(given, deps.token)) {
    throw new RouterError(403, 'permission_error', 'third-party models need the token the launcher gives Claude Code')
  }

  const apiKey = deps.env[model.apiKeyEnv]

  if (apiKey === undefined || apiKey === '') {
    throw new RouterError(500, 'api_error', `set ${model.apiKeyEnv} to the API key for "${model.id}"`)
  }

  // Only the path goes on: the query string may carry Claude-only flags.
  return {
    url: `${model.baseUrl}${path}`,
    headers: providerHeadersOf(req.headers, model, apiKey),
    body: withModel(body.toString('utf8'), model.upstreamModel),
    label: `${model.id} (provider)`,
    isProvider: true,
  }
}

async function upstreamResponse(upstream: Upstream, method: string, signal: AbortSignal, timeoutMs: number): Promise<Response> {
  const timeout = new AbortController()
  const timer = setTimeout(() => timeout.abort(), timeoutMs)

  try {
    return await fetch(upstream.url, {
      method,
      headers: upstream.headers,
      body: upstream.body,
      redirect: 'manual',
      signal: AbortSignal.any([signal, timeout.signal]),
    })
  } catch (error: unknown) {
    const origin = new URL(upstream.url).origin

    throw timeout.signal.aborted
      ? new RouterError(504, 'api_error', `${origin} did not answer within ${timeoutMs}ms`)
      : new RouterError(502, 'api_error', `could not reach ${origin}: ${(error as Error).message}`)
  } finally {
    clearTimeout(timer)
  }
}

async function forward(deps: RouterDeps, upstream: Upstream, method: string, res: ServerResponse, signal: AbortSignal): Promise<number> {
  const response = await upstreamResponse(upstream, method, signal, deps.upstreamTimeoutMs ?? DEFAULT_UPSTREAM_TIMEOUT_MS)

  // A provider's redirect is never relayed: Claude Code would follow it itself,
  // off the router, with headers the router does not control.
  if (upstream.isProvider && response.status >= REDIRECT_MIN && response.status <= REDIRECT_MAX) {
    await response.body?.cancel()
    throw new RouterError(502, 'api_error', `the provider answered with a redirect (${response.status}), which is not followed`)
  }

  const headers = upstream.isProvider ? providerResponseHeadersOf(response.headers) : responseHeadersOf(response.headers)

  res.writeHead(response.status, headers)

  if (response.body === null) {
    res.end()
  } else {
    await pipeline(Readable.fromWeb(response.body as ReadableStream<Uint8Array>), res)
  }

  return response.status
}

function health(deps: RouterDeps, target: URL, res: ServerResponse): void {
  const nonce = target.searchParams.get('nonce') ?? ''

  if (nonce === '' || nonce.length > MAX_NONCE_CHARS) {
    throw new RouterError(400, 'invalid_request_error', 'health needs a nonce')
  }

  // Proves this is the router holding your token, not a squatter on the port.
  sendJson(res, { ok: true, proof: createHmac('sha256', deps.token).update(nonce).digest('hex') })
}

async function route(deps: RouterDeps, req: IncomingMessage, res: ServerResponse, signal: AbortSignal): Promise<string> {
  const refusal = refusalOf(req.headers)

  if (refusal !== undefined) {
    throw new RouterError(403, 'permission_error', refusal)
  }

  const target = targetOf(req)
  const method = req.method ?? 'GET'

  if (target.pathname === HEALTH_PATH) {
    health(deps, target, res)

    return 'health 200'
  }

  const body = await readBody(req)
  const isModelRequest = method === 'POST' && MODEL_PATHS.has(target.pathname)
  const chosen = routeOf(deps.config.models, isModelRequest ? modelOf(body.toString('utf8')) : undefined)
  const upstream =
    chosen.kind === 'provider'
      ? providerUpstream(deps, req, chosen, target.pathname, body)
      : anthropicUpstream(deps, req, target, BODYLESS.has(method) ? undefined : body)
  const status = await forward(deps, upstream, method, res, signal)

  return `${upstream.label} ${status}`
}

async function handle(deps: RouterDeps, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const started = Date.now()
  const method = req.method ?? 'GET'
  // For the log only, and never parsed: the target may be malformed.
  const shown = (req.url ?? '').split('?')[0]?.slice(0, 80) ?? ''
  const controller = new AbortController()

  // Claude Code cancelled (Esc): stop the upstream request too.
  res.on('close', () => {
    if (!res.writableFinished) {
      controller.abort()
    }
  })

  try {
    const outcome = await route(deps, req, res, controller.signal)

    deps.log(`${method} ${shown} → ${outcome} ${Date.now() - started}ms`)
  } catch (error: unknown) {
    if (controller.signal.aborted && !(error instanceof RouterError)) {
      deps.log(`${method} ${shown} → cancelled by client`)

      return
    }

    const known = error instanceof RouterError ? error : new RouterError(502, 'api_error', (error as Error).message)

    deps.log(`${method} ${shown} → ${known.status} ${known.message}`)
    sendError(res, known)
  }
}

/**
 * The router's HTTP server, not yet listening. Bind it to 127.0.0.1 only.
 */
export function createRouter(deps: RouterDeps): Server {
  return createServer((req, res) => {
    handle(deps, req, res).catch((error: unknown) => {
      // handle() catches everything it can; this is the last line, never a crash.
      deps.log(`internal error: ${(error as Error).message}`)
      sendError(res, new RouterError(500, 'api_error', 'internal error'))
    })
  })
}
