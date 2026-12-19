#!/usr/bin/env node
'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { compare } = require('../lib/index.cjs')
const { version } = require('../package.json')

const help = `Ouroboros ${version} · Rattle Time Machine
Usage: node bin/time-machine.cjs BEFORE AFTER [options]

  BEFORE, AFTER         Files exporting trusted deterministic functions
  --min N --max N       Inclusive integer domain, defaults to 0 through 255
  --export NAME         Compare this named export instead of the default
  --suite FILE          Use a JS suite instead of the built-in integer domain
  --replay GROUP:INDEX  Compare one case at its original zero-based index
  --timeout-ms N        Limit each worker's full pass, default 120000
  --json FILE|-         Save complete results or print JSON to stdout
  --html FILE           Save a single offline HTML report
  --version             Show version
  --help                Show this help

Example:
  node bin/time-machine.cjs examples/before.cjs examples/after.cjs
  node bin/time-machine.cjs examples/before.cjs examples/after.cjs --replay integers:96

Exit 0 for complete agreement on these inputs, 1 for confirmed differences,
2 for invalid or inconclusive results. Check the unresolved counts on partial runs.
Local code runs with the permissions of this process. Only use trusted files.`

function parse(argv) {
  const options = Object.create(null)
  const files = []
  const fields = {
    '--suite':'suite', '--export':'exportName', '--min':'min', '--max':'max', '--replay':'replay',
    '--timeout-ms':'timeoutMs', '--json':'json', '--html':'html'
  }
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i]
    if (flag === '--') {
      files.push(...argv.slice(i + 1))
      break
    }
    if (!flag.startsWith('-')) {
      files.push(flag)
      continue
    }
    if (!Object.hasOwn(fields, flag)) throw new Error('Unknown option ' + flag)
    const name = fields[flag]
    if (Object.hasOwn(options, name)) throw new Error('Duplicate option ' + flag)
    const value = argv[++i]
    if (!value || value.startsWith('--')) throw new Error('Missing argument after ' + flag)
    if (['min', 'max', 'timeoutMs'].includes(name)) {
      if (!/^-?\d+$/.test(value)) throw new Error('Expected an integer after ' + flag)
      options[name] = Number(value)
    } else options[name] = value
  }
  if (files.length !== 2) throw new Error('Specify BEFORE and AFTER. See --help.')
  return { ...options, before:files[0], after:files[1] }
}

function destinations(options) {
  const paths = new Set()
  for (const input of [options.before, options.after, options.suite]) {
    if (input != null && fs.existsSync(input)) paths.add(fs.realpathSync(input))
  }
  for (const [file, kind] of [[options.json, 'json'], [options.html, 'html']]) {
    if (!file || (kind === 'json' && file === '-')) continue
    const target = path.resolve(file)
    const parent = path.dirname(target)
    if (!fs.statSync(parent, {throwIfNoEntry:false})?.isDirectory())
      throw new Error('Missing ' + kind.toUpperCase() + ' output directory')
    const canonical = path.join(fs.realpathSync(parent), path.basename(target))
    const stat = fs.lstatSync(target, {throwIfNoEntry:false})
    if (paths.has(canonical) || (stat && !stat.isFile()) || file === '-' || /\.[cm]?[tj]sx?$/i.test(file))
      throw new Error('Use a distinct regular output file for ' + kind.toUpperCase())
    paths.add(canonical)
  }
}

function write(file, data) {
  const dir = fs.mkdtempSync(path.join(path.dirname(path.resolve(file)), '.time-machine-'))
  const tmp = path.join(dir, 'report')
  try {
    fs.writeFileSync(tmp, data, { encoding:'utf8', flag:'wx', mode:0o600 })
    fs.renameSync(tmp, file)
  } finally {
    fs.rmSync(dir, { recursive:true, force:true })
  }
}

function summary(report) {
  const run = report.runs[0]
  const rows = ['Ouroboros · ' + report.before.label + ' → ' + run.label]
  const show = value => {
    const text = JSON.stringify(value)
    return text.length > 1200 ? text.slice(0, 1200) + '…' : text
  }
  for (const group of run.groups) {
    rows.push(group.id + ' · ' + group.checked + '/' + group.total + ' checked · ' +
      group.different + ' different · ' + group.inconclusive + ' inconclusive')
    if (group.first) {
      const first = group.first
      rows.push('  First difference · ' + group.id + ':' + first.index, '  Input   ' + show(first.input))
      rows.push('  Before  ' + show(first.before), '  After   ' + show(first.after))
      rows.push('  Replay  ' + first.replay)
    }
    if (group.note) rows.push('  ' + group.note)
  }
  rows.push('Result · ' + run.status + ' on the compared inputs')
  if (run.note) rows.push(run.note)
  return rows.join('\n') + '\n'
}

async function main(argv) {
  if (argv.length === 1 && ['--help', '-h'].includes(argv[0])) { console.log(help); return 0 }
  if (argv.length === 1 && argv[0] === '--version') { console.log(version); return 0 }
  const options = parse(argv)
  destinations(options)
  const controller = new AbortController()
  const stop = () => controller.abort()
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  let report
  try {
    report = await compare({ ...options, signal:controller.signal })
    controller.signal.throwIfAborted()
  } finally {
    process.off('SIGINT', stop)
    process.off('SIGTERM', stop)
  }
  if (options.html) {
    const { render } = require('../report/index.cjs')
    write(options.html, render(report))
  }
  if (options.json) {
    const json = JSON.stringify(report, null, 2) + '\n'
    if (options.json === '-') process.stdout.write(json)
    else write(options.json, json)
  }
  if (options.json !== '-') process.stdout.write(summary(report))
  return { same:0, different:1, inconclusive:2 }[report.runs[0].status]
}

main(process.argv.slice(2)).then(code => { process.exitCode = code }).catch(error => {
  console.error('Ouroboros could not complete the comparison.', error.message)
  process.exitCode = error.name === 'AbortError' ? 130 : 2
})
