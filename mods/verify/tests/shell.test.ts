import { describe, expect, test, tier } from 'claude-code/testing'

import { commandFor, quote } from '../hooks/shell'

tier('user')

describe('shell', () => {
  test('quotes a plain path in single quotes', () => {
    expect(quote('/repo/a.ts')).toBe("'/repo/a.ts'")
  })

  test('escapes single quotes so a path cannot end its own quoting', () => {
    expect(quote("/repo/it's.ts")).toBe(`'/repo/it'\\''s.ts'`)
  })

  test('a path with shell syntax stays one inert word', () => {
    expect(quote('/repo/$(rm -rf x);.ts')).toBe("'/repo/$(rm -rf x);.ts'")
  })

  test('substitutes every {file} with the quoted path', () => {
    expect(commandFor('lint {file} && fmt {file}', '/r/a b.ts')).toBe(
      "lint '/r/a b.ts' && fmt '/r/a b.ts'",
    )
  })

  test('leaves a command with no {file} as written', () => {
    expect(commandFor('npx tsc --noEmit', '/r/a.ts')).toBe('npx tsc --noEmit')
  })
})
