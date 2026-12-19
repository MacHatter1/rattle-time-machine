'use strict'

// Hand-selected calibration edits. No coding run writes these files.
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { tmpdir } = require('node:os')
const assert = require('node:assert/strict')

const original = path.resolve(__dirname, '..', 'original')
const before = path.join(original, 'lib', 'index.js')
const edits = [
  {
    id:'identity', label:'Original repeated', file:before,
    note:'Negative control. Both sides load the same, unchanged source in separate processes.',
  },
  {
    id:'resize-floor', label:'Round height down', file:path.join(__dirname,'resize-floor.cjs'),
    from:'Math.round(crop.height * size.width / crop.width)',
    to:'Math.floor(crop.height * size.width / crop.width)',
    note:'Positive control. A deliberate edit rounds the inferred height down when only width is supplied.',
  },
  {
    id:'dither-transpose', label:'Transpose dither tile', file:path.join(__dirname,'dither-transpose.cjs'),
    from:'[8, 136, 40, 168, 200, 72, 232, 104, 56, 184, 24, 152, 248, 120, 216, 88]',
    to:'[8, 200, 56, 248, 136, 72, 184, 120, 40, 232, 24, 216, 168, 104, 152, 88]',
    note:'Positive control. Transposing the Bayer matrix preserves each tile’s count of highlights but changes their locations.',
  },
]

function describe(edit) {
  const base = fs.readFileSync(before,'utf8')
  if (edit.id === 'identity') return {source:base, patch:''}
  assert.equal(base.split(edit.from).length, 2, 'Control must match one location')
  const source = base.replace(edit.from,edit.to)
  const lines = base.split('\n')
  const index = lines.findIndex(line => line.includes(edit.from))
  const patch = [
    '--- a/lib/index.js', '+++ b/lib/index.js', '@@ -' + (index + 1) + ' +'+(index+1)+' @@',
    '-' + lines[index], '+' + source.split('\n')[index], '',
  ].join('\n')
  return {source,patch}
}

function check(edit) {
  const expected = describe(edit)
  assert.ok(fs.readFileSync(edit.file, 'utf8') === expected.source, 'Control source drifted: ' + edit.id)
  return expected
}

function publicTests(edit) {
  check(edit)
  const folder = fs.mkdtempSync(path.join(tmpdir(),'ouroboros-control-'))
  try {
    for (const entry of ['package.json','lib','test','web','kernels']) {
      fs.cpSync(path.join(original,entry),path.join(folder,entry),{recursive:true})
    }
    fs.copyFileSync(edit.file,path.join(folder,'lib','index.js'))
    const args = ['--test','--test-reporter=tap','test/core.test.js']
    const p = spawnSync(process.execPath,args,{cwd:folder,timeout:60_000,encoding:'utf8'})
    const log = p.stdout || ''
    const count = key => Number(log.match(new RegExp('^# '+key+' (\\d+)\\s*$', 'm'))?.[1] || 0)
    const total = count('tests'), passed = count('pass'), failed = count('fail')
    const complete = total===12 && passed + failed===total && !p.error && !p.signal
    const status = !complete ? 'inconclusive' : failed ? 'fail' : p.status===0 ? 'pass' : 'inconclusive'
    return {status, passed, failed, total, command:'node '+args.join(' ')}
  } finally {
    fs.rmSync(folder, { recursive:true, force:true })
  }
}

if (require.main === module) {
  for (const edit of edits) {
    if (process.argv[2] === '--create' && !fs.existsSync(edit.file) && edit.id !== 'identity') {
      fs.writeFileSync(edit.file,describe(edit).source,{flag:'wx'})
    }
    const tests = publicTests(edit)
    console.log(edit.id, tests.status, tests.passed+'/'+tests.total)
    if (tests.status !== 'pass') process.exitCode = 1
  }
}

module.exports = { edits, check, publicTests }
