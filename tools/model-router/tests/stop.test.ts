import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'

import { parseConfig } from '../src/config.ts'
import { createRouter } from '../src/server.ts'
import { routerState, stopRouter, tokenFileOf } from '../src/stop.ts'

const TOKEN = 'a'.repeat(64)
const dir = mkdtempSync(join(tmpdir(), 'model-router-stop-'))
let router: Server
let impostor: Server

function portOf(server: Server): number {
  return (server.address() as AddressInfo).port
}

async function listen(server: Server): Promise<Server> {
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))

  return server
}

before(async () => {
  const parsed = parseConfig({ models: [] })

  assert.ok(parsed.ok)
  router = await listen(createRouter({ config: parsed.config, env: {}, token: TOKEN, log: () => {} }))
  impostor = await listen(
    createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end('{"ok":true,"proof":"nope"}')
    }),
  )
})

after(() => {
  router.close()
  impostor.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('routerState', () => {
  test('our router proves it holds the token', async () => {
    assert.equal(await routerState(portOf(router), TOKEN), 'ours')
  })

  test('a wrong token, a missing token, or an impostor is "other"', async () => {
    assert.equal(await routerState(portOf(router), 'b'.repeat(64)), 'other')
    assert.equal(await routerState(portOf(router), undefined), 'other')
    assert.equal(await routerState(portOf(impostor), TOKEN), 'other')
  })

  test('nothing listening is "none"', async () => {
    const closed = await listen(createServer())
    const port = portOf(closed)

    await new Promise(resolve => closed.close(resolve))

    assert.equal(await routerState(port, TOKEN), 'none')
  })
})

describe('stopRouter', () => {
  test('never signals what cannot prove it is ours', async () => {
    const tokenFile = join(dir, 'token')

    writeFileSync(tokenFile, TOKEN)

    assert.equal(await stopRouter(portOf(impostor), tokenFile), 'not-ours')
    assert.equal(await routerState(portOf(impostor), TOKEN), 'other')
  })

  test('the token file follows XDG_STATE_HOME', () => {
    assert.equal(tokenFileOf({ XDG_STATE_HOME: '/state' }), '/state/claude-model-router/token')
  })
})
