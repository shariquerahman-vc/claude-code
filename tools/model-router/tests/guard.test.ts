import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { refusalOf } from '../src/guard.ts'

describe('refusalOf', () => {
  test('lets a local request with no Origin through', () => {
    assert.equal(refusalOf({ host: '127.0.0.1:8790' }), undefined)
    assert.equal(refusalOf({ host: 'localhost:8790' }), undefined)
    assert.equal(refusalOf({ host: '[::1]:8790' }), undefined)
  })

  test('refuses any request a browser made', () => {
    assert.match(refusalOf({ host: '127.0.0.1:8790', origin: 'null' }) ?? '', /browser/)
  })

  test('refuses a cross-site or same-site fetch even without Origin', () => {
    assert.ok(refusalOf({ host: '127.0.0.1:8790', 'sec-fetch-site': 'cross-site' }))
    assert.ok(refusalOf({ host: '127.0.0.1:8790', 'sec-fetch-site': 'same-site' }))
  })

  test('echoes at most a short, quoted host name', () => {
    const refusal = refusalOf({ host: `${'a'.repeat(500)}.example` }) ?? ''

    assert.ok(refusal.length < 200)
  })

  test('refuses another host name, a lookalike or none', () => {
    assert.ok(refusalOf({ host: 'evil.example' }))
    assert.ok(refusalOf({ host: '127.0.0.1.evil.example:8790' }))
    assert.ok(refusalOf({}))
  })
})
