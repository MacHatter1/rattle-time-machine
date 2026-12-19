'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const cwd = path.resolve(__dirname,'..')
const cli = 'bin/time-machine.cjs'
const before = 'examples/before.cjs'
const after = 'examples/after.cjs'
const equivalent = 'examples/equivalent.cjs'
function command(expected, ...args) {
  const result = spawnSync(process.execPath, [cli,...args], {
    cwd, shell:false, encoding:'utf8', timeout:20_000
  })
  assert.equal(result.status, expected, result.stderr || result.stdout)
  return result
}

function sandbox(t) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'time-machine-cli-'))
  t.after(() => fs.rmSync(temp,{recursive:true,force:true}))
  return name => path.join(temp,name)
}

test('help and version do not need a checkout, runtime dependencies or modules', () => {
  assert.match(command(0,'--help').stdout,/Ouroboros/)
  assert.equal(command(0,'--version').stdout.trim(),require('../package.json').version)
})

test('exit policy distinguishes agreement, difference and incomplete comparisons', () => {
  assert.match(command(0,before,equivalent).stdout, /256\/256 checked/)
  assert.match(command(1,before,after).stdout,/First difference · integers:96\n  Input   96/)
  const json = command(2,before,after,'--export','missing','--json','-')
  assert.equal(JSON.parse(json.stdout).runs[0].status,'inconclusive')
})

test('JSON, offline HTML and replay agree on the original first differing input', t => {
  const file = sandbox(t)
  const output = file('report.json'), html = file('report.html')
  command(1,before,after,'--suite','examples/suite.cjs','--json',output,'--html',html)
  const report = JSON.parse(fs.readFileSync(output,'utf8'))
  const page = fs.readFileSync(html,'utf8')
  assert.match(page,/<!doctype html>/i)
  assert.ok(page.includes('examples/suite.cjs'))
  const first = report.runs[0].groups[0].first
  assert.equal(first.replay,'node bin/time-machine.cjs examples/before.cjs examples/after.cjs --suite examples/suite.cjs --replay volume:96')
  const replay = JSON.parse(command(1,...first.replay.split(' ').slice(2),'--json','-').stdout)
  assert.equal(replay.runs[0].groups[0].checked,1)
  assert.deepEqual(replay.runs[0].groups[0].first,first)
})

test('quote paths with shell metacharacters in the replay without invoking a shell', t => {
  const file = sandbox(t)
  const target = file("after's copy; echo text.cjs")
  fs.copyFileSync(path.join(cwd,after),target)
  const result = JSON.parse(command(1,before,target,'--json','-').stdout)
  const first = result.runs[0].groups[0].first
  assert.equal(first.input,96)
  assert.ok(first.replay.includes("after'\\''s copy; echo text.cjs'"))
})

test('reject malformed options and unsafe report paths before executing targets', t => {
  const file = sandbox(t)
  const sentinel = file('not-started')
  const target = file('target.cjs')
  const source = "require('node:fs').writeFileSync(" + JSON.stringify(sentinel) + ",'ran')"
  fs.writeFileSync(target,source)
  for (const args of [
    ['--json',target], ['--json',file('same'),'--html',file('same')],
    ['--nope'], ['--min','2.5'], ['--max','0','--max','1'], ['--timeout-ms','0'],
    ['--min','2','--max','1'], ['--export'], ['--replay','bad']
  ]) command(2,before,target,...args)
  assert.equal(fs.readFileSync(target,'utf8'),source)
  assert.equal(fs.existsSync(sentinel),false)
})
