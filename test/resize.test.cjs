'use strict'

const {test} = require('node:test')
const assert = require('node:assert/strict')
require('../resize-proof/recording.js')
const {native, floor, sameAsNative} = HEIGHT_RECORDS

test('the post-study recording has exactly 4,096 ordered heights and six matching JS plans', () => {
  assert.deepEqual(sameAsNative, ['Original', 'Run 01', 'Run 02', 'Run 03', 'Run 04', 'Run 05'])
  assert.equal(native.length, 4096)
  assert.equal(floor.length, native.length)
  let lost = 0
  let ties = 0
  let masked = 0
  for (let i = 0; i < native.length; i++) {
    const w = (i >> 8) + 1
    const h = ((i >> 4) & 15) + 1
    const t = (i & 15) + 1
    const rows = native[i]
    assert.ok(Number.isInteger(rows) && rows > 0)
    assert.ok(2 * h * t < 2 * w * rows + w)
    assert.ok(rows === 1 || 2 * w * rows <= 2 * h * t + w)
    assert.equal(floor[i], Math.max(1, Math.floor(h * t / w)))
    if (floor[i] !== rows) {
      assert.equal(rows - floor[i], 1)
      lost++
    }
    if ((2 * h * t) % (2 * w) === w) {
      ties++
      if (floor[i] === rows) masked++
    }
  }
  assert.deepEqual({lost, ties, masked}, {lost: 1291, ties: 324, masked: 20})
})

test('the first changed height reproduces the original study witness without changing the study', () => {
  const {runs} = require('../experiment/results.json')
  const {first} = runs.find(r => r.id === 'resize-floor').groups.find(g => g.id === 'resize')
  const {width, height, requested} = first.input
  const i = (width - 1) * 256 + (height - 1) * 16 + requested - 1
  assert.equal(i, native.findIndex((n,j) => n !== floor[j]))
  assert.equal(native[i], first.before.plan.value.height)
  assert.equal(floor[i], first.after.plan.value.height)
})
