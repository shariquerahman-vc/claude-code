import type { ProviderModel } from './config.ts'

/**
 * The header Claude Code sends (via ANTHROPIC_CUSTOM_HEADERS) to prove it was
 * started by the launcher. Checked by the router; never forwarded anywhere.
 */
export const TOKEN_HEADER = 'x-model-router-token'

/** Incoming headers as node:http hands them over. */
export type IncomingHeaders = Readonly<Record<string, string | readonly string[] | undefined>>

export type OutgoingHeaders = Readonly<Record<string, string>>

/**
 * The only request headers a third-party provider ever receives from Claude
 * Code. An allow-list, not a deny-list: a new header Claude Code starts sending
 * (a credential, a session id) is dropped until someone adds it here on purpose.
 */
const PROVIDER_ALLOWED = ['content-type', 'accept', 'anthropic-version'] as const

/** Headers that describe one hop, which the proxy re-does itself. */
const HOP_BY_HOP = new Set([
  'host',
  'connection',
  'keep-alive',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'content-length',
  'accept-encoding',
  // undici's fetch refuses it, so passing it on turns the request into a 502.
  'expect',
  TOKEN_HEADER,
])

/**
 * The only response headers a provider's answer brings back: what Claude Code
 * reads (type, retry and rate-limit hints, a request id). No cookies, no
 * redirects, no CORS.
 */
const PROVIDER_RESPONSE_ALLOWED = new Set(['content-type', 'retry-after', 'request-id', 'x-request-id'])
const PROVIDER_RESPONSE_PREFIXES = ['anthropic-ratelimit-', 'x-ratelimit-']

/** Response headers that no longer hold once fetch has decoded the body. */
const RESPONSE_DROPPED = new Set(['content-encoding', 'content-length', 'transfer-encoding', 'connection', 'keep-alive'])

function valueOf(value: string | readonly string[] | undefined): string | undefined {
  return typeof value === 'string' ? value : value?.join(', ')
}

/**
 * Headers for a third-party provider: the allow-list, plain encoding, and the
 * provider's own key. Never the subscription login.
 */
export function providerHeadersOf(incoming: IncomingHeaders, model: ProviderModel, apiKey: string): OutgoingHeaders {
  const kept = Object.fromEntries(
    PROVIDER_ALLOWED.flatMap(name => {
      const value = valueOf(incoming[name])

      return value === undefined ? [] : [[name, value]]
    }),
  )
  const auth: OutgoingHeaders =
    model.auth === 'bearer' ? { authorization: `Bearer ${apiKey}` } : { 'x-api-key': apiKey }

  return { ...kept, 'accept-encoding': 'identity', ...auth }
}

/**
 * Headers for Anthropic: everything Claude Code sent (its login and betas
 * included, as the docs require of a gateway), minus hop-by-hop headers.
 */
export function passthroughHeadersOf(incoming: IncomingHeaders): OutgoingHeaders {
  const kept = Object.entries(incoming).flatMap(([name, raw]) => {
    const value = valueOf(raw)

    return value === undefined || HOP_BY_HOP.has(name.toLowerCase()) ? [] : [[name.toLowerCase(), value]]
  })

  return { ...Object.fromEntries(kept), 'accept-encoding': 'identity' }
}

/**
 * Upstream response headers to send back, minus framing and encoding headers.
 */
export function responseHeadersOf(upstream: Headers): OutgoingHeaders {
  return Object.fromEntries([...upstream.entries()].filter(([name]) => !RESPONSE_DROPPED.has(name)))
}

/**
 * A provider's response headers, through the allow-list.
 */
export function providerResponseHeadersOf(upstream: Headers): OutgoingHeaders {
  return Object.fromEntries(
    [...upstream.entries()].filter(
      ([name]) => PROVIDER_RESPONSE_ALLOWED.has(name) || PROVIDER_RESPONSE_PREFIXES.some(prefix => name.startsWith(prefix)),
    ),
  )
}
