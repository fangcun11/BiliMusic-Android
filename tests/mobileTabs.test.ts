import assert from 'node:assert/strict'
import test from 'node:test'
import { MOBILE_TABS, normalizeMobileTabs } from '../src/utils/mobileTabs.ts'

test('settings is mandatory, ordered last, and invalid or duplicate entries cannot enter the bar', () => {
  assert.deepEqual(normalizeMobileTabs([]), ['settings'])
  assert.deepEqual(normalizeMobileTabs(['settings', 'downloads', 'downloads', 'unknown', null]), ['downloads', 'settings'])
  assert.equal(normalizeMobileTabs(undefined).length, 7)
  for (let count = 1; count <= 7; count++) {
    const selected = normalizeMobileTabs(MOBILE_TABS.slice(0, count - 1).map(tab => tab.id))
    assert.equal(selected.length, count)
    assert.equal(selected.at(-1), 'settings')
  }
})
