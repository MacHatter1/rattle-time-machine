'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const {createHash} = require('node:crypto')
const {isDeepStrictEqual, parseArgs} = require('node:util')
const {compare} = require('../lib/index.cjs')

const seal = '0acb9e32eb55f2bc3995e1a3519ef76b3c85a65c2d23a99d8fd3c5fc88bdda8c'
const here = (...names) => path.join(__dirname, ...names)
const read = (...names) => fs.readFileSync(here(...names), 'utf8')
const hash = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const before = here('original/lib/index.js')

function verifyFreeze() {
  const digest = hash(here('freeze.json'))
  assert.equal(digest, seal, 'Expected the registered study manifest')
  const plan = JSON.parse(read('freeze.json'))
  assert.equal(plan.version, 1)
  assert.equal(plan.runCount, 5)
  for (const [name, expected] of Object.entries(plan.files)) {
    assert.equal(hash(here(name)), expected, 'Frozen file changed: ' + name)
  }
  return {digest, plan}
}

// Compare all fields of a changed validation result except error.message.
// The engine compares complete observations even if it returns only an excerpt.
// An excerpt by itself cannot establish a wording-only difference.
function classify({before, after}) {
  if ([before,after].some(value => value?.$type === 'excerpt')) return 'inconclusive'
  if (!['throw','reject'].includes(before?.outcome) || before.outcome !== after?.outcome ||
      !before.error || !after.error) return 'other'
  const [a,b] = structuredClone([before,after])
  delete a.error.message
  delete b.error.message
  return isDeepStrictEqual(a,b) && !isDeepStrictEqual(before.error.message, after.error.message)
    ? 'message-only' : 'other'
}

function wordingSummary(groups) {
  const {messageSuite} = require('./suite.cjs')
  const result = {total:messageSuite.count, checked:0, messageOnly:0, other:0, changes:[]}
  groups.forEach((group, validationIndex) => {
    assert.equal(group.id, 'wording-' + validationIndex)
    assert.equal(group.total, 1)
    if (group.checked === 0) return
    if (group.different) {
      const kind = classify(group.first)
      result.changes.push({validationIndex,kind,...group.first})
      if (kind === 'inconclusive') return
      if (kind === 'message-only') result.messageOnly++
      else result.other++
    }
    result.checked++
  })
  result.inconclusive = result.total - result.checked
  return result
}

function agentEntry(index) {
  const folder = 'runs/' + String(index).padStart(2,'0')
  const metadata = JSON.parse(read(folder,'metadata.json'))
  const {id,label,role,model,settings,tests,note,inconclusive} = metadata
  assert.ok(id && label && role === 'agent', 'Missing agent metadata for ' + folder)
  assert.ok(['pass','fail','inconclusive'].includes(tests?.status), 'Missing public test result for ' + folder)
  if (tests.status === 'pass') {
    assert.ok(tests.passed === 12 && tests.total === 12 && tests.failed === 0,
      'A recorded pass requires all twelve tests')
  }
  const file = here(folder,'lib/index.js')
  if (metadata.sha256) assert.equal(hash(file), metadata.sha256, 'Agent source changed: ' + folder)
  return {file,id,label,role,model,settings,tests,note,inconclusive,patch:read(folder,'change.patch')}
}

function controlEntries() {
  const {edits,check,publicTests} = require('./controls/index.cjs')
  return edits.map(edit => {
    const {id,label,file,note} = edit
    return {id,label,file,note,role:'control',patch:check(edit).patch,tests:publicTests(edit)}
  })
}

function unmeasured() {
  return require('./suite.cjs').suites.map(({id,title,kind,domain,order,count}) => ({
    id,title,kind,domain,order,total:count,checked:0,different:0,inconclusive:count,first:null,
  }))
}

async function measure(entry, originalHash) {
  const {file,note,inconclusive,...details} = entry
  const sha256 = hash(file)
  if (inconclusive) return {
    ...details,sha256,status:'inconclusive',groups:unmeasured(),wording:wordingSummary([]),
    note:note || 'The submission was marked incomplete. Comparison skipped.',
  }
  async function check(suite) {
    const report = await compare({before,after:file,suite:here(suite)})
    assert.equal(report.before.sha256, originalHash, 'Baseline changed during the study')
    const [run] = report.runs
    assert.equal(run.sha256, sha256, 'Implementation changed during the study')
    return run
  }
  const primary = await check('suite.cjs')
  const secondary = await check('tests/wording.cjs')
  assert.equal(hash(file), sha256, 'Implementation changed during the study')
  const wording = wordingSummary(secondary.groups)
  const notes = [note,primary.note]
  if (wording.messageOnly || wording.inconclusive) {
    notes.push('Separate validation pass found ' + wording.messageOnly +
      ' wording-only differences among ' + wording.checked + ' comparable cases' +
      (wording.inconclusive ? ' (' + wording.inconclusive + ' unresolved)' : '') + '.')
  }
  const groups = primary.groups.length ? primary.groups : unmeasured()
  return {
    ...details,sha256,status:primary.status,groups,wording,
    ...(notes.some(Boolean) && {note:notes.filter(Boolean).join(' ')}),
  }
}

async function runStudy({controlsOnly=false} = {}) {
  const {plan,digest} = verifyFreeze()
  const originalHash = plan.files['original/lib/index.js']
  const {frames,effects,pixels} = require('./tests/reference.cjs').verifyReference()
  const entries = controlsOnly ? [] : Array.from({length:plan.runCount}, (_,i) => agentEntry(i+1))
  entries.push(...controlEntries())
  assert.equal(new Set(entries.map(entry => entry.id)).size, entries.length, 'Duplicate run ID')
  const runs = []
  for (const entry of entries) runs.push(await measure(entry,originalHash))
  verifyFreeze()
  return {
    version:1,title:'Ouroboros',
    subtitle:controlsOnly ? 'One unchanged copy and two deliberate edits to the same image processor.' :
      'Five independent runs of the same model refactored one image processor. We checked each against the original on 33,886 inputs.',
    before:{label:'Rattle Image original',sha256:originalHash},runs,
    study:{
      kind:'image-refactor',
      prompt:read(plan.prompt),
      freeze:digest,
      method:(controlsOnly ? 'Controls only. ' :
        'Five independent runs of ' + plan.agentModel + ' used the same task, source and twelve public tests. The agents were each instructed to finish within six minutes and 20 tool calls at the same effort setting. ') +
        'Each comparison uses 33,886 inputs in eleven groups and fresh processes on each side. ' +
        'We compare API results, input preservation and error classes. We assess error wording separately on 84 validation cases. ' +
        'The three controls check whether the comparison catches deliberate changes.',
      reference:'The original matched native Rattle outputs on ' + frames + ' frames across ' + effects +
        ' effects (' + pixels + ' output pixels). Output dimensions came from the request. ' +
        'The Rattle fixtures group compares the two JavaScript versions on those inputs.',
      limits:'Exhaustive coverage applies only to the listed axes. Sampled cases share some inputs with public tests. ' +
        'Differences require interpretation. Matches do not prove equivalence. This single task cannot rank coding models.',
    },
  }
}

function summarize(report) {
  return report.runs.map(run => {
    const sum = field => run.groups.reduce((n,g) => n + g[field],0)
    return [
      run.role,run.id,'· public ' + run.tests.status + ' ' + run.tests.passed + '/' + run.tests.total,
      '· ' + sum('different') + ' differences in ' + sum('checked') + ' checked',
      '· ' + sum('inconclusive') + ' unresolved',
      '· wording only ' + run.wording.messageOnly + '/' + run.wording.checked,
    ].join(' ')
  }).join('\n')
}

const usage = [
  'Usage: node experiment/study.cjs [--controls-only] [--dry-run] [--json FILE] [--html FILE]',
  'Full study writes experiment/results.json and demo.html unless output options are given.',
  'Controls only and dry runs print a summary. Explicit destinations must be new files.',
  'Run trusted implementations only. Child processes have your user permissions.',
].join('\n')

async function main(args) {
  const {values} = parseArgs({args,options:{
    help:{type:'boolean'},'controls-only':{type:'boolean'},'dry-run':{type:'boolean'},
    json:{type:'string'},html:{type:'string'},
  }})
  if (values.help) return console.log(usage)
  const controlsOnly = Boolean(values['controls-only'])
  const explicit = values.json !== undefined || values.html !== undefined
  if (explicit && values['dry-run']) throw Error('Choose output files or a dry run')
  const writeDefaults = !explicit && !controlsOnly && !values['dry-run']
  const json = writeDefaults ? here('results.json') : values.json
  const html = writeDefaults ? here('../demo.html') : values.html
  if (json && html && path.resolve(json) === path.resolve(html)) throw Error('Choose distinct output files')
  for (const file of [json,html]) {
    if (file === undefined) continue
    const existing = fs.lstatSync(file,{throwIfNoEntry:false})
    if (!file || (existing && (explicit || !existing.isFile() || existing.nlink !== 1))) {
      throw Error('Choose a new output file: ' + file)
    }
  }
  const report = await runStudy({controlsOnly})
  console.log(summarize(report))
  const content = html && require('../report/index.cjs').render(report)
  const flag = explicit ? 'wx' : 'w'
  if (json) fs.writeFileSync(json,JSON.stringify(report,null,2) + '\n',{flag})
  if (html) fs.writeFileSync(html,content,{flag})
  for (const file of [json,html]) if (file) console.log('Wrote',path.relative(process.cwd(),file))
}

if (require.main === module) main(process.argv.slice(2)).catch(error => {
  console.error('Study failed.',error.message)
  process.exitCode = 2
})

module.exports = {runStudy,verifyFreeze,classify,wordingSummary,summarize}
