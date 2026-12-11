import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import type { ProviderModel } from '../src/config.ts'
import { passthroughHeadersOf, providerHeadersOf, responseHeadersOf } from '../src/headers.ts'

const SUBSCRIPTION_TOKEN = 'sk-ant-oat01-SECRET'

const INCOMING = {
  host: '127.0.0.1:8790',
  connection: 'keep-alive',
  'content-length': '123',
  'content-type': 'application/json',
  accept: 'text/event-stream',
  'accept-encoding': 'gzip, br',
  authorization: `Bearer ${SUBSCRIPTION_TOKEN}`,
  'x-api-key': SUBSCRIPTION_TOKEN,
  cookie: 'session=abc',
  'anthropic-version': '2023-06-01',
  'anthropic-beta': 'oauth-2025-04-20,claude-code-20250219',
  'x-claude-code-session-id': 'abc',
  'user-agent': 'claude-cli/2',
  'x-model-router-token': 'router-token',
  expect: '100-continue',
}

const model = (auth: ProviderModel['auth']): ProviderModel => ({
  id: 'glm',
  label: 'GLM',
  description: undefined,
  baseUrl: 'https://p.example',
  upstreamModel: 'glm',
  apiKeyEnv: 'K',
  auth,
})

describe('providerHeadersOf', () => {
  test('never carries the subscription token, in any header', () => {
    for (const auth of ['x-api-key', 'bearer'] as const) {
      const headers = providerHeadersOf(INCOMING, model(auth), 'provider-key')

      assert.ok(
        Object.values(headers).every(value => !value.includes(SUBSCRIPTION_TOKEN)),
        `token leaked with auth ${auth}`,
      )
    }
  })

  test('keeps only the allow-listed headers and adds the provider key', () => {
    assert.deepEqual(providerHeadersOf(INCOMING, model('x-api-key'), 'provider-key'), {
      'content-type': 'application/json',
      accept: 'text/event-stream',
      'anthropic-version': '2023-06-01',
      'accept-encoding': 'identity',
      'x-api-key': 'provider-key',
    })
  })

  test('sends the key as a bearer token when the provider asks for that', () => {
    const headers = providerHeadersOf(INCOMING, model('bearer'), 'provider-key')

    assert.equal(headers.authorization, 'Bearer provider-key')
    assert.equal(headers['x-api-key'], undefined)
  })

  test('drops Claude-only betas, cookies and session ids', () => {
    const headers = providerHeadersOf(INCOMING, model('x-api-key'), 'k')

    assert.equal(headers['anthropic-beta'], undefined)
    assert.equal(headers.cookie, undefined)
    assert.equal(headers['x-claude-code-session-id'], undefined)
  })
})

describe('passthroughHeadersOf', () => {
  test('forwards the login and betas to Anthropic unchanged, minus hop-by-hop', () => {
    const headers = passthroughHeadersOf(INCOMING)

    assert.equal(headers.authorization, `Bearer ${SUBSCRIPTION_TOKEN}`)
    assert.equal(headers['anthropic-beta'], 'oauth-2025-04-20,claude-code-20250219')
    assert.equal(headers.host, undefined)
    assert.equal(headers.connection, undefined)
    assert.equal(headers['content-length'], undefined)
    assert.equal(headers['accept-encoding'], 'identity')
    assert.equal(headers['x-model-router-token'], undefined)
    // undici's fetch refuses `expect`, so passing it on made every such request a 502.
    assert.equal(headers.expect, undefined)
  })

  test('joins a header that arrived more than once', () => {
    assert.equal(passthroughHeadersOf({ 'x-a': ['1', '2'] })['x-a'], '1, 2')
  })
})

describe('responseHeadersOf', () => {
  test('drops encoding and framing headers the proxy re-does', () => {
    const upstream = new Headers({
      'content-type': 'text/event-stream',
      'content-encoding': 'gzip',
      'content-length': '9',
      'transfer-encoding': 'chunked',
      connection: 'close',
      'request-id': 'req_1',
    })

    assert.deepEqual(responseHeadersOf(upstream), {
      'content-type': 'text/event-stream',
      'request-id': 'req_1',
    })
  })
})
