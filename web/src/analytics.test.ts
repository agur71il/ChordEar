import { describe, expect, it } from 'vitest'
import { toParams } from './analytics'

describe('toParams', () => {
  it('keeps valid Google Analytics params only', () => {
    expect(toParams({ title: 'x'.repeat(150), synced: true, lines: 3, skip: undefined, 'bad.key': 1 })).toEqual({
      title: 'x'.repeat(100),
      synced: 'true',
      lines: 3,
    })
  })

  it('caps the number of params at 25', () => {
    const many = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`p${i}`, i]))
    expect(Object.keys(toParams(many))).toHaveLength(25)
  })
})
