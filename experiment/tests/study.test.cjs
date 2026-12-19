'use strict'

const {test} = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const {tmpdir} = require('node:os')
const {execFileSync} = require('node:child_process')
const {verifyFreeze,classify,wordingSummary} = require('../study.cjs')
const {suites,messageSuite} = require('../suite.cjs')
const {suites:wording} = require('./wording.cjs')
const {verifyReference} = require('./reference.cjs')
const original = require('../original/lib/index.js')
const {compare} = require('../../lib/index.cjs')

test('the original, instructions, domains, controls and fixtures still match the registered hashes', () => {
  const {plan} = verifyFreeze()
  assert.equal(plan.runCount, 5)
  assert.equal(plan.prompt, 'prompt.md')
  assert.equal(plan.protocol, 'protocol.md')
})

test('cases have stable order, JSON recipes, unique input per group and the registered counts', () => {
  const counts = {}
  for (const group of suites) {
    const inputs = Array.from(group.cases())
    assert.equal(inputs.length, group.count)
    assert.deepEqual(inputs, Array.from(group.cases()))
    const encoded = inputs.map(input => JSON.stringify(input))
    assert.deepEqual(inputs, encoded.map(s => JSON.parse(s)))
    assert.equal(new Set(encoded).size, group.count)
    counts[group.id] = group.count
  }
  assert.deepEqual(counts,{
    strength:25856,resize:1458,alpha:2048,thresholds:1532,crop:1500,trace:576,
    histogram:256,async:24,validation:84,seeded:512,rattle:40,
  })
  const sum = kind => suites.filter(g => g.kind===kind).reduce((n,g) => n+g.count,0)
  assert.equal(sum('exhaustive'),33250)
  assert.equal(sum('sampled'),636)
})

test('valid recipes reach the intended public paths without unexpected rejection', async () => {
  const outcomes = {}
  for (const group of suites) {
    for (const input of group.cases()) {
      const value = await group.run(original,input)
      if (input.method === 'surface') {
        assert.deepEqual(value.methods,Array(5).fill('function'))
        continue
      }
      for (const observed of group.id === 'resize' ? [value.plan,value.pixels] : [value]) {
        assert.equal(observed.sourceUnchanged,true)
        assert.equal(observed.optionsUnchanged,true)
        if (group.id === 'validation') {
          const outcome = [observed.outcome,observed.error?.name].filter(Boolean).join(' ')
          outcomes[outcome] = (outcomes[outcome] || 0)+1
          continue
        }
        if (group.id === 'async' && input.signal === 'aborted') {
          assert.equal(observed.outcome,'reject')
          assert.equal(observed.error.name,'AbortError')
          continue
        }
        assert.equal(observed.outcome,group.id === 'async' ? 'resolve' : 'return')
        assert.equal(observed.aliasesSource,false)
      }
    }
  }
  assert.deepEqual(outcomes,{
    return:19,'throw RangeError':40,'throw TypeError':22,'reject RangeError':1,'reject AbortError':1,
  })
})

test('the original agrees byte for byte with independent native Rattle output', () => {
  const check = verifyReference()
  assert.equal(check.frames,40)
  assert.equal(check.effects,8)
  assert.equal(check.pixels,568)
  assert.equal(check.fixtureSha256,verifyFreeze().plan.files['reference/fixtures.json'])
})

test('singleton wording groups use the exact frozen inputs, order and adapter', () => {
  const validation = suites.find(g => g.id === 'validation')
  assert.equal(wording.length,84)
  assert.ok(wording.every((g,i) => g.id === 'wording-'+i && g.count === 1 && g.run === messageSuite.run))
  const inputs = wording.flatMap(group => Array.from(group.cases()))
  assert.deepEqual(inputs,Array.from(messageSuite.cases()))
  assert.deepEqual(inputs,Array.from(validation.cases()))
})

test('message text is secondary, while type, mutation and throw vs reject remain primary', () => {
  const group = suites.find(g => g.id === 'validation')
  const recipe = {method:'plan',options:{strength:101}}
  const changed = {plan() {throw new RangeError('new message')}}
  assert.deepEqual(group.run(original,recipe),group.run(changed,recipe))
  const before = messageSuite.run(original,recipe)
  const after = messageSuite.run(changed,recipe)
  assert.equal(classify({before,after}),'message-only')
  for (const other of [
    {...after,outcome:'reject'},
    {...after,sourceUnchanged:false},
    {...after,error:{...after.error,name:'TypeError'}},
    {...after,error:{...after.error,type:'CustomError'}},
    {outcome:'return',value:{}},
  ]) assert.equal(classify({before,after:other}),'other')
  assert.equal(classify({before,after:{$type:'excerpt'}}),'inconclusive')
  const groups = [after,{...after,outcome:'reject'},{$type:'excerpt'}].map((value,i) => ({
    id:'wording-'+i,total:1,different:1,checked:1,first:{index:0,before,after:value},
  }))
  const result = wordingSummary(groups)
  assert.deepEqual([result.messageOnly,result.other,result.checked,result.inconclusive],[1,1,2,82])
  assert.deepEqual(result.changes.map(c => c.validationIndex),[0,1,2])
})

test('controls pass the twelve public tests and reproduce the bounded counts and witnesses', async (t) => {
  // Node's test runner suppresses nested --test runs. Launch the standalone
  // study CLI with its usual environment so the original tests really run.
  const env = {...process.env}
  delete env.NODE_TEST_CONTEXT
  const directory = fs.mkdtempSync(path.join(tmpdir(),'ouroboros-study-'))
  t.after(() => fs.rmSync(directory,{recursive:true,force:true}))
  const json = path.join(directory,'controls.json')
  execFileSync(process.execPath,[path.resolve(__dirname,'../study.cjs'),'--controls-only','--json',json],{env})
  const report = JSON.parse(fs.readFileSync(json,'utf8'))
  assert.equal(report.study.freeze,verifyFreeze().digest)
  assert.deepEqual(report.runs.map(r => r.id),['identity','resize-floor','dither-transpose'])
  const [identity,floor,dither] = report.runs
  assert.equal(identity.sha256,report.before.sha256)
  assert.equal(identity.patch,'')
  assert.equal(identity.status,'same')
  const groups = run => run.groups.filter(g => g.different).map(g => [g.id,g.different,g.first.index])
  assert.deepEqual(groups(identity),[])
  assert.deepEqual(groups(floor),[['resize',186,83]])
  assert.deepEqual(groups(dither),[['trace',12,507],['async',2,21],['seeded',37,23],['rattle',3,37]])
  for (const run of report.runs) {
    assert.equal(run.role,'control')
    assert.equal(run.tests.status,'pass')
    assert.equal(run.tests.passed,12)
    assert.deepEqual(run.wording,{total:84,checked:84,messageOnly:0,other:0,changes:[],inconclusive:0})
    assert.ok(run.groups.every(g => g.inconclusive===0 && g.checked === g.total))
    assert.equal(run.groups.reduce((n,g) => n+g.checked,0),33886)
  }
  const resize = floor.groups.find(g => g.first).first
  assert.deepEqual(resize.input,{axis:'width',width:2,height:1,requested:3})
  assert.deepEqual([resize.before.plan.value.height,resize.after.plan.value.height],[2,1])
  const trace = dither.groups.find(g => g.first).first
  assert.deepEqual(trace.input,{effect:'dither',strength:0,x:3,y:0})
  assert.deepEqual(trace.before.value.output,trace.after.value.output)
  assert.notDeepEqual(trace.before.value.target,trace.after.value.target)
  for (const run of [floor,dither]) {
    assert.equal(run.status,'different')
    assert.match(run.patch,/^--- a\/lib\/index\.js/)
    const first = run.groups.find(g => g.first)
    const replay = first.id + ':' + first.first.index
    assert.ok(first.first.replay.endsWith(' --replay '+replay))
    const local = file => path.resolve(__dirname,'..',file)
    const repeated = await compare({
      before:local('original/lib/index.js'),after:local('controls/'+run.id+'.cjs'),
      suite:local('suite.cjs'),replay,
    })
    assert.deepEqual(repeated.runs[0].groups[0].first,first.first)
  }
})
