'use strict'

// This is a post-study comparison. The optional browser export is separate from the study.
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')

const args = process.argv.slice(2)
const mode = ['--export', '--check'].includes(args.at(-1)) ? args.pop() : undefined
assert.ok(args.length <= 1, 'Usage: node check.cjs [captured-rows.txt] [--export|--check]')
const capture = args[0]
const text = capture ? readFileSync(capture, 'utf8')
  : execFileSync(join(__dirname, 'bazel-bin/emit/heights'), { encoding: 'utf8', timeout: 30000 })
const lines = text.trimEnd().split(/\r?\n/)
assert.equal(lines.length, 16 ** 3, 'Need all 4,096 rows')

// An independent check of the bridge. Try all possible positive row counts
// for these inputs. Test the distance in integer units, favoring larger ties.
function nearest(width, height, target) {
  let best = 1
  const error = n => Math.abs(n * width - height * target)
  for (let n = 2; n <= 16 * 16; n++) {
    if (error(n) <= error(best)) best = n
  }
  return best
}

const cases = lines.map((line, i) => {
  const width = 1 + Math.floor(i / 256)
  const height = 1 + Math.floor(i / 16) % 16
  const target = 1 + i % 16
  const rows = nearest(width, height, target)
  assert.equal(line, [width, height, target, rows].join(' '), 'Unexpected capture line ' + (i + 1))
  return { width, height, target, rows }
})

const recorded = {native: cases.map(row => row.rows), sameAsNative: [], floor: []}
function check(name, api, control = false) {
  let changed = 0
  let ties = 0
  let first
  for (const { width, height, target, rows } of cases) {
    const image = { width, height, data: new Uint8Array(width * height * 4) }
    const output = api.plan(image, { size: { width: target } })
    assert.equal(output.width, target, name + ' changed the requested width')
    if (control) {
      assert.equal(output.height, Math.max(1, Math.floor(height * target / width)))
      recorded.floor.push(output.height)
    }
    if (output.height !== rows) {
      first ??= { width, height, target, rows, observed: output.height }
      changed++
      if (2 * (height * target % width) === width) ties++
    }
  }
  console.log(name + ' · ' + changed + ' / ' + cases.length + ' different heights · ' + ties + ' ties changed')
  if (first) console.log('First difference', first)
  if (control) {
    assert.equal(changed, 1291)
    assert.equal(ties, 304)
    assert.deepEqual(first, { width: 2, height: 1, target: 3, rows: 2, observed: 1 })
  } else {
    assert.equal(changed, 0, name + ' disagrees with the reference')
    recorded.sameAsNative.push(name)
  }
}

console.log('Post-study height check · ' + (capture ? 'supplied capture' : 'local reference executable'))
check('Original', require('../experiment/original/lib/index.js'))
for (const id of ['01', '02', '03', '04', '05']) {
  check('Run ' + id, require('../experiment/runs/' + id + '/lib/index.js'))
}
check('Deliberate floor edit', require('../experiment/controls/resize-floor.cjs'), true)

// Only serialize after validating the native data and all seven JS executions.
// Equal columns are represented by name so the demo stays small and offline.
if (mode) {
  const path = join(__dirname, 'recording.js')
  const source = 'globalThis.HEIGHT_RECORDS = ' + JSON.stringify(recorded) + ';\n'
  if (mode === '--export') writeFileSync(path, source)
  else assert.equal(readFileSync(path, 'utf8'), source, 'Browser data differs from the captured comparisons')
  console.log(mode === '--export' ? 'Exported recording.js' : 'Browser data matched')
}
