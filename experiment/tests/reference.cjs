'use strict'

const fs = require('node:fs')
const path = require('node:path')
const {createHash} = require('node:crypto')
const assert = require('node:assert/strict')
const {suites} = require('../suite.cjs')

function verifyReference() {
  const original = require('../original/lib/index.js')
  const raw = fs.readFileSync(path.resolve(__dirname, '../reference/fixtures.json'))
  const fixtures = JSON.parse(raw)
  const fixtureSha256 = createHash('sha256').update(raw).digest('hex')
  assert.equal(fixtureSha256, 'ebb4986e4e653cafdecff168ed14229a4b370eb2395a9d4df342745d057fa998')
  assert.equal(fixtures.cases.length, 40)
  const group = suites.find(g => g.id === 'rattle')
  const cases = Array.from(group.cases())
  assert.equal(cases.length, fixtures.cases.length)
  const effects = new Set()
  let pixels = 0
  for (const [i,input] of cases.entries()) {
    const {image,options,expected} = fixtures.cases[i]
    assert.deepEqual(input, {image,options})
    const observed = group.run(original,input)
    assert.equal(observed.outcome,'return')
    assert.equal(observed.sourceUnchanged,true)
    assert.equal(observed.aliasesSource,false)
    const {width,height,data} = observed.value
    assert.equal(width,options.size.width)
    assert.equal(height,options.size.height)
    assert.equal(data.length,4*width*height)
    assert.deepEqual({width,height,data:Array.from(data)},expected,'Rattle fixture '+i)
    effects.add(options.effect)
    pixels += width * height
  }
  assert.equal(effects.size,8)
  assert.equal(pixels,568)
  return {
    frames:cases.length, effects:effects.size, pixels, fixtureSha256,
    executableSha256:fixtures.executableSha256,
  }
}

if (require.main === module) console.log(JSON.stringify(verifyReference(),null,2))
module.exports = {verifyReference}
