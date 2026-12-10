import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { modelOf, withModel } from '../src/body.ts'

describe('modelOf', () => {
  test('reads the model of a JSON request', () => {
    assert.equal(modelOf('{"model":"glm-4.6","messages":[]}'), 'glm-4.6')
  })

  test('is undefined for a body that is not a JSON object with a string model', () => {
    assert.equal(modelOf(''), undefined)
    assert.equal(modelOf('not json'), undefined)
    assert.equal(modelOf('[1]'), undefined)
    assert.equal(modelOf('{"model":5}'), undefined)
  })
})

describe('withModel', () => {
  test('swaps the model and keeps every other field', () => {
    const original = '{"model":"glm","max_tokens":5,"stream":true}'

    assert.deepEqual(JSON.parse(withModel(original, 'glm-4.6-upstream')), {
      model: 'glm-4.6-upstream',
      max_tokens: 5,
      stream: true,
    })
  })
})
