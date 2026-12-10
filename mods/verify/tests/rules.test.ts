import { describe, expect, test, tier } from 'claude-code/testing'

import { parseRules, rulesFor } from '../hooks/rules'

tier('user')

describe('rules', () => {
  test('parses extensions and the command either side of the first colon', () => {
    const { rules, invalid } = parseRules(['ts, tsx: npx tsc --noEmit'])

    expect(invalid).toEqual([])
    expect(rules).toEqual([
      { extensions: ['ts', 'tsx'], command: 'npx tsc --noEmit' },
    ])
  })

  test('keeps colons that belong to the command', () => {
    const { rules } = parseRules(['py: python -c "print(1:2)" {file}'])

    expect(rules[0]?.command).toBe('python -c "print(1:2)" {file}')
  })

  test('reports an entry with no colon, no extension or no command', () => {
    const { rules, invalid } = parseRules(['nocolon', ': cmd', 'ts:   '])

    expect(rules).toEqual([])
    expect(invalid).toEqual(['nocolon', ': cmd', 'ts:   '])
  })

  test('strips leading dots and lowercases extensions', () => {
    const { rules } = parseRules(['.TS,.Tsx: tsc'])

    expect(rules[0]?.extensions).toEqual(['ts', 'tsx'])
  })

  test('selects rules by the edited file extension, case-insensitively', () => {
    const { rules } = parseRules(['ts: a', 'py: b', 'ts,py: c'])

    expect(rulesFor(rules, '/repo/src/Main.TS').map(r => r.command)).toEqual([
      'a',
      'c',
    ])
  })

  test('selects nothing for a file with no extension', () => {
    const { rules } = parseRules(['ts: a'])

    expect(rulesFor(rules, '/repo/Makefile')).toEqual([])
  })

  test('reports a command written with no extensions but holding a colon', () => {
    const entries = [
      'docker run -v $PWD:/app lint {file}',
      "eslint --rule 'no-console: error' {file}",
      'ts tsx: tsc',
    ]
    const { rules, invalid } = parseRules(entries)

    expect(rules).toEqual([])
    expect(invalid).toEqual(entries)
  })

  test('still reads extensions with a leading dot, digits and a plus', () => {
    const { rules, invalid } = parseRules(['.TS, mp3, c++: make'])

    expect(invalid).toEqual([])
    expect(rules[0]?.extensions).toEqual(['ts', 'mp3', 'c++'])
  })
})
