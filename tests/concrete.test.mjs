import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { compare, compareContacts, compareSweeps } from './vanilla-concrete/check.mjs'
import { versions } from './vanilla-concrete/line.mjs'

for (const version in versions) {
  const sample = (name) =>
    readFileSync(
      new URL('./vanilla-concrete/' + version + '-' + name + '.tsv', import.meta.url),
      'utf8',
    ).replaceAll('\r', '')

  test(
    version + ' six faces of 12 concrete powder contacts, including wet slab, hatch and stairs',
    () => {
      assert.equal(compareContacts(version, sample('contact'), true), 12)
    },
  )
  test(
    version + ' fast powder crosses a source, grazing edge, flowing water, wet block or wall',
    () => {
      assert.equal(compareSweeps(version, sample('sweep')), 15)
    },
  )
  test(
    version + ' three-lane casting and sand line, all blocks and falls from gt 0 through 352',
    () => {
      const { readings, hashes } = compare(version)
      assert.equal(readings, 1390)
      assert.equal(hashes, sample('line'))
    },
  )
}
