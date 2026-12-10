import type { IncomingHeaders } from './headers.ts'

const LOCAL_NAMES = new Set(['127.0.0.1', 'localhost', '[::1]'])
/** Fetch metadata a browser adds to a request another site's page made. */
const BROWSER_SITES = new Set(['cross-site', 'same-site'])
const MAX_ECHOED_HOST = 64

/**
 * Why a request may not use the router, or undefined when it may.
 *
 * Claude Code sends no `Origin` or `Sec-Fetch-Site`; a browser does on a
 * request another site's page made, so a page cannot make the router spend
 * your provider keys. A `Host` other than this machine is DNS rebinding.
 */
export function refusalOf(headers: IncomingHeaders): string | undefined {
  const site = headers['sec-fetch-site']

  if (headers.origin !== undefined || (typeof site === 'string' && BROWSER_SITES.has(site))) {
    return 'browser requests are not accepted'
  }

  const host = typeof headers.host === 'string' ? headers.host : ''
  const name = host.startsWith('[') ? host.slice(0, host.indexOf(']') + 1) : host.split(':')[0]

  return LOCAL_NAMES.has(name ?? '')
    ? undefined
    : `host ${JSON.stringify(host.slice(0, MAX_ECHOED_HOST))} is not this machine`
}
