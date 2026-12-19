'use strict'

// Review the checked-out code before use. Both the test suite and the
// implementations run with the invoking user's privileges.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { spawnSync, execFileSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const { runStudy, verifyFreeze, summarize } = require('../experiment/study.cjs')
const { render } = require('../report/index.cjs')

const root = path.resolve(__dirname, '..')
const study = path.join(root, 'experiment')
const read = (...file) => fs.readFileSync(path.join(study,...file), 'utf8')
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const args = ['--test','--test-reporter=tap','test/core.test.js']
const env = {...process.env}
for (const name of ['GIT_DIR','GIT_WORK_TREE','GIT_INDEX_FILE']) delete env[name]

function counts(log) {
  const get = key => {
    const hits = [...log.matchAll(new RegExp('^# '+key+' (\\d+)\\r?$','gm'))]
    assert.equal(hits.length,1,'Expected one TAP count for '+key)
    return Number(hits[0][1])
  }
  return {total:get('tests'),passed:get('pass'),failed:get('fail'),skipped:get('skipped'),cancelled:get('cancelled')}
}

function checkSubmission(id,plan) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ouroboros-replay-'))
  try {
    fs.cpSync(path.join(study,'original'), tmp, {recursive:true})
    let recorded, expectedExit = 0
    if (id === 'original') {
      recorded = counts(read('original.tap'))
      assert.equal(recorded.passed,12)
    } else {
      const file = name => read('runs', id, name)
      const entry = JSON.parse(file('metadata.json'))
      const patch = file('change.patch'), tap = file('public.tap')
      assert.equal(entry.id,id)
      assert.equal(entry.role,'agent')
      assert.equal(entry.model,plan.agentModel)
      assert.equal(entry.node,plan.node)
      assert.equal(entry.promptSha256,plan.files['prompt.md'])
      assert.equal(entry.briefSha256,plan.files['agent-brief.txt'])
      assert.deepEqual(entry.changedFiles,['lib/index.js'])
      assert.equal(digest(patch),entry.patchSha256)
      assert.equal(digest(tap),entry.tapSha256)
      assert.equal(digest(file('lib/index.js')),entry.sha256)
      assert.equal(entry.tests.command,'node '+args.join(' '))
      recorded = counts(tap)
      for (const key of ['total','passed','failed']) assert.equal(recorded[key],entry.tests[key])
      expectedExit = entry.tests.exitCode
      assert.equal(entry.tests.status,expectedExit===0 && recorded.passed===12?'pass':'fail')
      // Restrict the published patches to the one implementation file.
      const apply = (...params) => execFileSync('git',['apply',...params,'-'],{env,cwd:tmp,input:patch})
      const stat = apply('--numstat').toString().trim()
      assert.match(stat,/^\d+\s+\d+\s+lib\/index\.js$/)
      apply('--check')
      apply('--whitespace=nowarn')
      const actual=fs.readFileSync(path.join(tmp,'lib','index.js'),'utf8')
      assert.equal(actual,file('lib/index.js'),'Reconstructed source disagrees for '+id)
    }
    const tests = spawnSync(process.execPath,args,{cwd:tmp,encoding:'utf8',timeout:60000})
    assert.ifError(tests.error)
    assert.equal(tests.signal,null)
    assert.equal(tests.status,expectedExit,tests.stderr || tests.stdout)
    assert.deepEqual(counts(tests.stdout),recorded)
    console.log(id+' · '+recorded.passed+'/'+recorded.total+' public tests · '+(id==='original'?'original verified':'patch and source agree'))
  } finally {
    fs.rmSync(tmp,{recursive:true,force:true})
  }
}

async function main() {
  process.chdir(root)
  const { plan } = verifyFreeze()
  checkSubmission('original',plan)
  for (let i=1;i<=plan.runCount;i++) checkSubmission(String(i).padStart(2,'0'),plan)
  const generated = await runStudy()
  console.log(summarize(generated))
  const json=JSON.stringify(generated,null,2)+'\n'
  assert.equal(digest(json),digest(read('results.json')),'Results have changed. Compare a fresh study with the checked-in JSON.')
  const html=fs.readFileSync(path.join(root,'demo.html'),'utf8')
  assert.equal(digest(render(generated)),digest(html),'The HTML report is stale.')
  console.log('Reproduced the comparison data and the offline report byte for byte.')
}

main().catch(error => { console.error(error.message);process.exitCode=1 })
