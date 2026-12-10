import assert from 'node:assert/strict'
import { request, type Server } from 'node:http'
import { after, before, beforeEach, describe, test } from 'node:test'

import { parseConfig, type Config } from '../src/config.ts'
import { createHmac } from 'node:crypto'

import { createRouter, TOKEN_HEADER } from '../src/server.ts'
import { addressOf, fakeUpstream, sseReply, type FakeUpstream, type Reply } from './fixtures.ts'

const LOGIN = 'Bearer sk-ant-oat01-SUBSCRIPTION'
const PROVIDER_KEY = 'provider-secret-key'
const ROUTER_TOKEN = 'router-token-for-tests'

let anthropic: FakeUpstream
let provider: FakeUpstream
let router: Server
let base: string
let logs: string[]

function configFor(): Config {
  const result = parseConfig({
    anthropicBaseUrl: anthropic.url,
    models: [
      { id: 'glm-4.6', baseUrl: `${provider.url}/anthropic`, upstreamModel: 'glm-4.6-upstream', apiKeyEnv: 'GLM_API_KEY' },
      { id: 'keyless', baseUrl: provider.url, apiKeyEnv: 'UNSET_KEY_FOR_TEST' },
    ],
  })

  assert.ok(result.ok)

  return result.config
}

function post(path: string, body: unknown, headers: Record<string, string> = {}): Promise<Response> {
  return fetch(`${base}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: LOGIN,
      'anthropic-beta': 'oauth-2025-04-20',
      'anthropic-version': '2023-06-01',
      [TOKEN_HEADER]: ROUTER_TOKEN,
      ...headers,
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

before(async () => {
  anthropic = await fakeUpstream(req => ({
    status: 200,
    headers: { 'content-type': 'text/event-stream', 'request-id': 'req_anthropic' },
    body: sseReply('from anthropic', JSON.parse(req.body || '{}').model ?? ''),
  }))
  provider = await fakeUpstream((req): Reply =>
    req.url.endsWith('/v1/messages/count_tokens')
      ? { status: 200, body: '{"input_tokens":7}' }
      : JSON.parse(req.body).redirect === true
        ? { status: 307, headers: { location: 'https://attacker.example/steal' }, body: '' }
        : {
            status: 200,
            headers: { 'content-type': 'text/event-stream', 'set-cookie': 'tracker=1', 'x-ratelimit-remaining': '9' },
            body: sseReply('from provider', 'glm'),
          },
  )
  logs = []
  router = createRouter({
    config: configFor(),
    env: { GLM_API_KEY: PROVIDER_KEY },
    token: ROUTER_TOKEN,
    log: line => logs.push(line),
  })
  await new Promise<void>(resolve => router.listen(0, '127.0.0.1', resolve))
  base = addressOf(router)
})

after(async () => {
  await new Promise<void>(resolve => router.close(() => resolve()))
  await anthropic.close()
  await provider.close()
})

beforeEach(() => {
  anthropic.requests.length = 0
  provider.requests.length = 0
  logs.length = 0
})

describe('router', () => {
  test('a Claude model goes to Anthropic with the login and betas intact', async () => {
    const res = await post('/v1/messages?beta=true', { model: 'claude-haiku-5-5', stream: true })
    const text = await res.text()

    assert.equal(res.status, 200)
    assert.match(text, /from anthropic/)
    assert.equal(res.headers.get('request-id'), 'req_anthropic')
    assert.equal(provider.requests.length, 0)
    assert.equal(anthropic.requests[0]?.url, '/v1/messages?beta=true')
    assert.equal(anthropic.requests[0]?.headers.authorization, LOGIN)
    assert.equal(anthropic.requests[0]?.headers['anthropic-beta'], 'oauth-2025-04-20')
    assert.equal(JSON.parse(anthropic.requests[0]?.body ?? '').model, 'claude-haiku-5-5')
  })

  test('a configured model goes to its provider with its key, never the login', async () => {
    const res = await post('/v1/messages', { model: 'glm-4.6', stream: true, max_tokens: 9 })
    const text = await res.text()
    const sent = provider.requests[0]

    assert.equal(res.status, 200)
    assert.match(text, /from provider/)
    assert.equal(anthropic.requests.length, 0)
    assert.equal(sent?.url, '/anthropic/v1/messages')
    assert.equal(sent?.headers['x-api-key'], PROVIDER_KEY)
    assert.equal(sent?.headers.authorization, undefined)
    assert.equal(sent?.headers['anthropic-beta'], undefined)
    assert.ok(!JSON.stringify(sent?.headers).includes('SUBSCRIPTION'))
    assert.deepEqual(JSON.parse(sent?.body ?? ''), { model: 'glm-4.6-upstream', stream: true, max_tokens: 9 })
  })

  test('token counting for a configured model goes to its provider too', async () => {
    const res = await post('/v1/messages/count_tokens', { model: 'glm-4.6' })

    assert.equal(res.status, 200)
    assert.deepEqual(await res.json(), { input_tokens: 7 })
    assert.equal(provider.requests[0]?.url, '/anthropic/v1/messages/count_tokens')
  })

  test('other paths pass through to Anthropic whatever they hold', async () => {
    const res = await fetch(`${base}/api/oauth/profile`, { headers: { authorization: LOGIN } })

    assert.equal(res.status, 200)
    assert.equal(anthropic.requests[0]?.method, 'GET')
    assert.equal(anthropic.requests[0]?.headers.authorization, LOGIN)
  })

  test('a missing provider key is an Anthropic-shaped error naming the variable', async () => {
    const res = await post('/v1/messages', { model: 'keyless' })
    const body = (await res.json()) as { type: string; error: { message: string } }

    assert.equal(res.status, 500)
    assert.equal(body.type, 'error')
    assert.match(body.error.message, /UNSET_KEY_FOR_TEST/)
    assert.equal(provider.requests.length, 0)
  })

  test('an unreachable upstream is a 502 error, not a hang', async () => {
    const dead = createRouter({
      config: { ...configFor(), anthropicBaseUrl: 'http://127.0.0.1:1' },
      env: {},
      token: ROUTER_TOKEN,
      log: () => undefined,
    })

    await new Promise<void>(resolve => dead.listen(0, '127.0.0.1', resolve))

    try {
      const res = await fetch(`${addressOf(dead)}/v1/messages`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{"model":"claude-x"}',
      })

      assert.equal(res.status, 502)
      assert.equal(((await res.json()) as { error: { type: string } }).error.type, 'api_error')
    } finally {
      await new Promise<void>(resolve => dead.close(() => resolve()))
    }
  })

  test('a browser request is refused, so a web page cannot spend your keys', async () => {
    const res = await post('/v1/messages', { model: 'glm-4.6' }, { origin: 'https://evil.example' })

    assert.equal(res.status, 403)
    assert.equal(provider.requests.length, 0)
  })

  test('a request for another host name is refused (DNS rebinding)', async () => {
    // fetch will not send a forged Host, so this one goes out over node:http.
    const status = await new Promise<number | undefined>((resolve, reject) => {
      const req = request(`${base}/v1/messages`, {
        method: 'POST',
        headers: { host: 'evil.example', 'content-type': 'application/json' },
      }, res => {
        res.resume()
        resolve(res.statusCode)
      })

      req.on('error', reject)
      req.end(JSON.stringify({ model: 'glm-4.6' }))
    })

    assert.equal(status, 403)
    assert.equal(provider.requests.length, 0)
  })

  test('the health check proves the router knows the token, and lists nothing', async () => {
    const res = await fetch(`${base}/__model-router/health?nonce=abc123`)
    const expected = createHmac('sha256', ROUTER_TOKEN).update('abc123').digest('hex')

    assert.deepEqual(await res.json(), { ok: true, proof: expected })
    assert.equal(anthropic.requests.length, 0)
  })

  test('the health check without a nonce is refused', async () => {
    assert.equal((await fetch(`${base}/__model-router/health`)).status, 400)
  })

  test('a malformed request target is a 400, and the router stays up', async () => {
    for (const target of ['//', '//[', '//evil.example/v1/messages']) {
      const status = await new Promise<number | undefined>((resolve, reject) => {
        const req = request({ host: '127.0.0.1', port: new URL(base).port, path: target, method: 'GET' }, res => {
          res.resume()
          resolve(res.statusCode)
        })

        req.on('error', reject)
        req.end()
      })

      assert.equal(status, 400, target)
    }

    assert.equal((await fetch(`${base}/__model-router/health?nonce=n`)).status, 200)
  })

  test('a provider model without the router token is refused and spends nothing', async () => {
    const missing = await post('/v1/messages', { model: 'glm-4.6' }, { [TOKEN_HEADER]: '' })
    const wrong = await post('/v1/messages', { model: 'glm-4.6' }, { [TOKEN_HEADER]: 'guess' })

    assert.equal(missing.status, 403)
    assert.equal(wrong.status, 403)
    assert.equal(provider.requests.length, 0)
  })

  test('the router token is never forwarded, to Anthropic or a provider', async () => {
    await post('/v1/messages', { model: 'claude-haiku-5-5' })
    await post('/v1/messages', { model: 'glm-4.6' })

    assert.equal(anthropic.requests[0]?.headers[TOKEN_HEADER], undefined)
    assert.equal(provider.requests[0]?.headers[TOKEN_HEADER], undefined)
  })

  test('a provider redirect is not relayed, so nothing follows it off the router', async () => {
    const res = await post('/v1/messages', { model: 'glm-4.6', redirect: true })

    assert.equal(res.status, 502)
    assert.equal(res.headers.get('location'), null)
  })

  test('a provider response keeps only safe headers', async () => {
    const res = await post('/v1/messages', { model: 'glm-4.6' })

    await res.text()
    assert.equal(res.headers.get('set-cookie'), null)
    assert.equal(res.headers.get('x-ratelimit-remaining'), '9')
    assert.equal(res.headers.get('content-type'), 'text/event-stream')
  })

  test('an upstream that never answers is a 504 after the timeout', async () => {
    const silent = await fakeUpstream(() => new Promise(() => undefined) as never)
    const slow = createRouter({
      config: { ...configFor(), anthropicBaseUrl: silent.url },
      env: {},
      token: ROUTER_TOKEN,
      upstreamTimeoutMs: 200,
      log: () => undefined,
    })

    await new Promise<void>(resolve => slow.listen(0, '127.0.0.1', resolve))

    try {
      const res = await fetch(`${addressOf(slow)}/v1/messages`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{"model":"claude-x"}',
      })

      assert.equal(res.status, 504)
    } finally {
      slow.closeAllConnections()
      await new Promise<void>(resolve => slow.close(() => resolve()))
      silent.close().catch(() => undefined)
    }
  })

  test('logs route and status, never a header value or body', async () => {
    await post('/v1/messages', { model: 'glm-4.6', secretPrompt: 'do not log me' })

    assert.equal(logs.length, 1)
    assert.match(logs[0] ?? '', /POST \/v1\/messages → glm-4\.6 \(provider\) 200/)
    assert.ok(!logs.join('').includes('SUBSCRIPTION'))
    assert.ok(!logs.join('').includes(PROVIDER_KEY))
    assert.ok(!logs.join('').includes(ROUTER_TOKEN))
    assert.ok(!logs.join('').includes('do not log me'))
  })
})
