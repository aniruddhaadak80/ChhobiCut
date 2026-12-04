import { describe, expect, it } from 'vitest'
import { en } from './en'
import { dictionaries, LOCALES } from './index'

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()

describe('i18n', () => {
  it('registers English, Bengali and Hindi', () => {
    expect(LOCALES.map((l) => l.id)).toEqual(['en', 'bn', 'hi'])
  })

  for (const { id } of LOCALES) {
    it(`${id} has every key, non-empty, with the same placeholders`, () => {
      const dict = dictionaries[id]
      for (const key of Object.keys(en) as (keyof typeof en)[]) {
        const value = dict[key]
        expect(value, `missing translation ${id}:${key}`).toBeTruthy()
        expect(placeholders(value ?? ''), `${id}:${key}`).toEqual(placeholders(en[key]))
      }
      expect(Object.keys(dict).sort()).toEqual(Object.keys(en).sort())
    })
  }
})
