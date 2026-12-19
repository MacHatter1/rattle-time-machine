'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { mkdtempSync, writeFileSync, readFileSync, rmSync } = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { compare } = require('../lib/index.cjs')

const ROOT = path.resolve(__dirname, '..')
const example = name => path.join(ROOT, 'examples', name + '.cjs')
const demo = { before:example('before'), after:example('after') }
function folder(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'ouroboros test '))
  t.after(() => rmSync(dir, {recursive:true,force:true}))
  return (name, code) => {
    const file = path.join(dir, name)
    writeFileSync(file, code)
    return file
  }
}
function suite(cases, run, count = 3) {
  return 'module.exports.suites=[{id:"x",title:"Demo",kind:"sampled",domain:"Three",order:"Declared",count:' +
    count + ',*cases(){' + cases + '},run:' + run + '}]'
}
async function check(options) {
  const report = await compare(options)
  assert.equal(report.version, 1)
  assert.equal(report.runs.length, 1)
  const run = report.runs[0]
  assert.equal(run.role, 'candidate')
  for (const g of run.groups) {
    assert.equal(g.checked + g.inconclusive, g.total)
    assert.ok(g.different <= g.checked)
    assert.equal(Boolean(g.first), g.different > 0)
  }
  return run
}

test('complete behavior comparison finds the first observed difference in order', async () => {
  const r = await check(demo)
  const g = r.groups[0]
  assert.equal(r.status, 'different')
  assert.equal(g.total, 256)
  assert.equal(g.checked, 256)
  assert.equal(g.different, 160)
  assert.equal(g.first.index, 96)
  assert.equal(g.first.before, 96)
  assert.equal(g.first.after, 95)
  assert.equal(r.sha256, createHash('sha256').update(readFileSync(demo.after)).digest('hex'))
  assert.match(g.first.replay, /--replay integers:96$/)
})

test('identical paths and different source texts can agree', async () => {
  for (const after of [demo.before, example('equivalent')]) {
    const r = await check({ ...demo, after })
    assert.equal(r.status,'same')
    assert.equal(r.groups[0].different,0)
    assert.equal(r.groups[0].first,null)
  }
})

test('ordered JSON suites, async work, typed observations and one-case replay', async () => {
  const opts = { ...demo, suite:example('suite') }
  const {groups} = await check(opts)
  assert.deepEqual(groups.map(g => g.id), ['volume','packets'])
  assert.equal(groups[1].first.index, 0)
  assert.deepEqual(groups[1].first.input, [4,255,5])
  assert.equal(groups[1].first.after.samples.$type, 'Uint8Array')
  const replay = await check({ ...opts, replay:'packets:4' })
  assert.equal(replay.groups[0].kind, 'sampled')
  assert.equal(replay.groups[0].first.index, 4)
  assert.deepEqual(replay.groups[0].first.input, [4,96,5])
  assert.equal(replay.groups[0].total, 1)
  assert.equal((await check({ ...opts, replay:'packets:1' })).status, 'same')
  assert.equal((await check({ ...opts, replay:'packets:6' })).status, 'inconclusive')
})

test('ESM named exports and negative inputs are supported', async t => {
  const write = folder(t)
  const before = write('a.mjs','export function clip(x) { return Math.max(x,0) }')
  const after = write('b.cjs','exports.clip=async x=>x')
  const r = await check({before,after,exportName:'clip',min:-8,max:8})
  assert.equal(r.groups[0].first.input,-8)
  assert.equal(r.groups[0].different,8)
  const bad = await check({before,after,exportName:'missing',min:1,max:1})
  assert.equal(bad.status,'inconclusive')
  assert.match(bad.note, /callable/)
})

test('fresh arguments and records with reordered properties compare by value', async t => {
  const write = folder(t)
  const before = write('a.cjs','module.exports=x=>({a:x[0],b:x[0]++})')
  const after = write('b.cjs','module.exports=x=>({b:x[0],a:x[0]})')
  const file = write('s.cjs',suite('const a=[0]; yield a;yield a;yield a', '(fn,x)=>fn(x)'))
  const r = await check({before,after,suite:file})
  assert.equal(r.status,'same')
  assert.equal(r.groups[0].checked,3)
})

test('both returned and thrown outcomes retain class, message and value distinctions', async t => {
  const write = folder(t)
  const before = write('a.cjs','module.exports=x=>{throw new Error("e")}')
  const after = write('b.cjs',[
    'module.exports=async x=>{',
    ' if(x===0) throw new Error("e");',
    ' if(x===1) throw new TypeError("e");',
    ' if(x===2) throw new Error("other");',
    ' return new Error("e")',
    '}'
  ].join('\n'))
  const g = (await check({before,after,min:0,max:3})).groups[0]
  assert.equal(g.checked,4)
  assert.equal(g.different,3)
  assert.equal(g.first.index,1)
  assert.equal(g.first.after.$type,'throw')
  assert.equal(g.first.after.value.name,'TypeError')
})

test('in-process state and per-process values are unresolved', async t => {
  const write = folder(t)
  for (const [code,reason] of [
    ['let n=0; module.exports=()=>n++', /Repeated calls/],
    ['module.exports=()=>process.pid', /fresh processes/]
  ]) {
    const after = write('state.cjs',code)
    const r = await check({...demo,after,min:0,max:2})
    assert.equal(r.status,'inconclusive')
    assert.equal(r.groups[0].checked,0)
    assert.match(r.groups[0].note,reason)
  }
})

test('a confirmed difference survives unresolved observations without inflating agreement', async t => {
  const write = folder(t)
  const after = write('unsupported.cjs','module.exports=x=>x===0?new Date(0):x===1?1:3')
  const r = await check({...demo,after,min:0,max:2})
  assert.equal(r.status,'different')
  const g = r.groups[0]
  assert.equal(g.checked,2)
  assert.equal(g.inconclusive,1)
  assert.equal(g.first.index,2)
  assert.match(g.note,/Unsupported object/)
})

test('a fixed process boundary tolerates log chatter without report corruption', async t => {
  const write = folder(t)
  const after = write('logs.cjs','console.log("setup");module.exports=x=>{console.error("test");return x}')
  assert.equal((await check({...demo,after,min:0,max:3})).status,'same')
})

test('case count, input stability and malformed declarations fail conservatively', async t => {
  const write = folder(t)
  for (const code of [
    suite('yield 1;yield 2','(fn,x)=>fn(x)'),
    suite('yield 1;yield 2;yield 3;yield 4','(fn,x)=>fn(x)'),
    suite('yield process.pid;yield process.pid;yield process.pid','(fn,x)=>fn(x)'),
    suite('yield undefined;yield undefined;yield undefined','(fn,x)=>fn(x)'),
    suite('yield 3','(fn,x)=>fn(x)',100_001),
    'module.exports.suites=[]'
  ]) {
    const r = await check({...demo,suite:write('samples.cjs',code)})
    assert.equal(r.status,'inconclusive')
    assert.ok(r.groups.every(g=>g.checked===0))
  }
})

test('load errors, early exits and hanging functions are distinct from ordinary throws', async t => {
  const write = folder(t)
  for (const [code, reason] of [
    ['throw new Error("load")',/Loading implementation/],
    ['module.exports=()=>process.exit(0)',/exited|interrupted/i],
    ['module.exports=x=>{if (x===1) while(true){}; return x}',/Timed out/],
    ['module.exports=()=>new Promise(()=>{})',/Timed out/]
  ]) {
    const after = write('stop.cjs',code)
    const r = await check({...demo,after,min:0,max:3,timeoutMs:1200})
    assert.equal(r.status,'inconclusive')
    assert.match(r.note,reason)
    assert.ok(r.groups[0].inconclusive > 0)
  }
})

test('invalid requests never start comparisons', async () => {
  for (const override of [
    {min:1,max:0},{max:100_000},{min:0.1},{max:Infinity},{timeoutMs:0},
    {exportName:''},{before:ROOT},{replay:'x:-1'},{suite:example('suite'), min:0}
  ]) await assert.rejects(compare({...demo,...override}))
})

test('the zero-only domain preserves undefined, NaN and signed-zero observations', async t => {
  const write = folder(t)
  for (const [a,b,different] of [
    ['undefined','undefined',false], ['NaN','NaN',false], ['-0','+0',true],
    ['undefined','null',true], ['NaN','null',true],
    ['new Uint8Array([0])','new Uint8ClampedArray([0])',true],
    ['new Uint8Array([0])','new Uint8Array([0])',false]
  ]) {
    const before = write('a.cjs','module.exports=x=>'+a)
    const after = write('b.cjs','module.exports=x=>'+b)
    const r = await check({before,after,min:0,max:0})
    const g = r.groups[0]
    assert.equal(g.checked,1)
    assert.equal(g.different, Number(different))
    if (different) assert.equal(g.first.input,0)
  }
})

test('changing an entry file invalidates all observations', async t => {
  const write = folder(t)
  const after = write('moving.cjs',"require('node:fs').appendFileSync(__filename,'\\n');module.exports=x=>x")
  const r = await check({...demo,after,min:1,max:2})
  assert.equal(r.status,'inconclusive')
  assert.equal(r.groups[0].checked,0)
  assert.match(r.note,/entry file changed/)
})

test('caller cancellation can stop a synchronous infinite loop', async t => {
  const write = folder(t)
  const after = write('blocking.cjs','module.exports=()=>{for(;;){}}')
  const controller = new AbortController()
  const pending = compare({...demo,after,timeoutMs:3000,signal:controller.signal})
  const timer = setTimeout(()=>controller.abort(),200)
  t.after(()=>clearTimeout(timer))
  await assert.rejects(pending, {name:'AbortError'})
})
