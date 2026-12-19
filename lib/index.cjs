'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { start, Interrupted } = require('./processes.cjs')
const { witness, LIMITS } = require('./values.cjs')

function file(name, role) {
  if (typeof name !== 'string' || !name || !fs.statSync(name, {throwIfNoEntry:false})?.isFile())
    throw new TypeError('Expected a regular file for ' + role)
  return path.resolve(name)
}

async function hash(file) {
  const sha = createHash('sha256')
  for await (const chunk of fs.createReadStream(file)) sha.update(chunk)
  return sha.digest('hex')
}

function options(args) {
  const before = file(args.before, 'before')
  const after = file(args.after, 'after')
  const suite = args.suite == null ? null : file(args.suite, 'suite')
  const { min = 0, max = 255, timeoutMs = 120_000, exportName = null } = args
  if (suite && (args.min !== undefined || args.max !== undefined || exportName !== null))
    throw new TypeError('Use a suite or an integer domain, not both')
  if (!Number.isSafeInteger(min) || !Number.isSafeInteger(max) || min > max || max - min + 1 > LIMITS.cases)
    throw new RangeError('Expected an ordered range of up to ' + LIMITS.cases + ' safe integers')
  if (exportName != null && (typeof exportName !== 'string' || !exportName.length || exportName.length > 256))
    throw new TypeError('Expected an export name with up to 256 characters')
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2**31 - 1)
    throw new RangeError('Timeout must be an integer from 1 to 2147483647 milliseconds')
  let replay = null
  if (args.replay != null) {
    const m = typeof args.replay === 'string' && /^([\w.-]{1,80}):(\d+)$/.exec(args.replay)
    if (!m || !Number.isSafeInteger(Number(m[2]))) throw new TypeError('Replay must be GROUP:INDEX')
    replay = { id:m[1], index:Number(m[2]) }
  }
  return { before, after, suite, min, max, timeoutMs, exportName, replay }
}

function shellWord(word) {
  return /^[\w@.:/+-]+$/.test(word) ? word : "'" + word.replaceAll("'", "'\\''") + "'"
}

function relative(file) {
  const name = path.relative(process.cwd(), file).replaceAll(path.sep, '/')
  return name.startsWith('-') ? './' + name : name
}

function command(config, id, index) {
  const { before, after, suite, min, max, exportName, timeoutMs } = config
  const list = ['node', relative(path.resolve(__dirname, '../bin/time-machine.cjs')), relative(before), relative(after)]
  if (suite) list.push('--suite', relative(suite))
  else {
    if (exportName) list.push('--export', exportName)
    if (min !== 0) list.push('--min', String(min))
    if (max !== 255) list.push('--max', String(max))
  }
  if (timeoutMs !== 120_000) list.push('--timeout-ms', String(timeoutMs))
  list.push('--replay', id + ':' + index)
  return list.map(shellWord).join(' ')
}

function issue(rows) {
  for (let i = 0; i < rows.length; i++) {
    if (rows[i][3]) return (i < 2 ? 'Before' : 'After') + ' · ' + rows[i][3]
  }
  if (rows.some(r => r[1] !== rows[0][1])) return 'Input order or values changed between passes'
  if (rows[0][2] !== rows[1][2]) return 'Before · fresh processes disagree'
  if (rows[2][2] !== rows[3][2]) return 'After · fresh processes disagree'
}

async function measure(group, next, config) {
  const issues = new Map()
  for (let i = 0; i < group.total; i++) {
    const index = config.replay?.index ?? i
    const rows = await next()
    if (rows.some(row => !Array.isArray(row) || row[0] !== index))
      throw new Interrupted('Unexpected input sequence')
    const why = issue(rows)
    if (why) {
      if (!issues.has(why)) issues.set(why, { count:0, first:index })
      issues.get(why).count++
      group.note = [...issues].map(([note, r]) => note + ' (' + r.count + ', first at ' + r.first + ')').join('. ')
      continue
    }
    group.checked++
    group.inconclusive--
    if (rows[0][2] === rows[2][2]) continue
    group.different++
    if (!group.first) {
      const [before, after] = witness(rows[0][2], rows[2][2])
      group.first = {
        index, input:JSON.parse(rows[0][1]), before, after,
        replay:command(config, group.id, index)
      }
    }
  }
  const ends = await next()
  if (ends.some(end => end.groupEnd !== group.id))
    throw new Interrupted('Group did not finish as declared')
}

async function run(config, signal) {
  let groups = []
  let current
  let interrupted
  const workers = []
  const abort = () => { for (const worker of workers) worker.close() }
  signal?.addEventListener('abort', abort, { once:true })
  const next = () => Promise.all(workers.map(worker => worker.next()))
  try {
    const { before, after, timeoutMs, ...common } = config
    // Independent process pairs isolate module globals. The second worker on
    // each side additionally repeats each call with a fresh copy of its input.
    for (const target of [before, after])
      for (const repeat of [false, true])
        workers.push(start({ ...common, target, repeat }, timeoutMs))

    const headers = await next()
    const expected = JSON.stringify(headers[0].groups)
    if (!expected || headers.some(h => JSON.stringify(h.groups) !== expected))
      throw new Interrupted('Suite metadata changed between processes')
    groups = headers[0].groups.map(info => ({
      ...info, checked:0, different:0, inconclusive:info.total, first:null
    }))
    for (const group of groups) {
      current = group
      await measure(group, next, config)
    }
    const markers = await next()
    if (markers.some(m => !m.completed)) throw new Interrupted('Missing completion marker')
    await Promise.all(workers.map(w => w.checkExit()))
  } catch (error) {
    if (!(error instanceof Interrupted)) throw error
    interrupted = error.message
    if (current) {
      const invalidCount = /count .*declared count|Unexpected input sequence/.test(interrupted)
      if (invalidCount || current.inconclusive === 0) {
        // An invalid declaration, or a missing final acknowledgement, cannot
        // be described as full coverage even if some rows were received.
        Object.assign(current, { checked:0, different:0, first:null, inconclusive:current.total })
      }
      current.note = [current.note, interrupted].filter(Boolean).join('. ')
    }
  } finally {
    signal?.removeEventListener('abort', abort)
    await Promise.all(workers.map(w => w.close()))
  }
  const differences = groups.some(g => g.different > 0)
  const partial = Boolean(interrupted) || !groups.length || groups.some(g => g.inconclusive > 0)
  const status = differences ? 'different' : partial ? 'inconclusive' : 'same'
  const note = interrupted || (partial ? 'Some inputs could not be compared reliably.' : '')
  return { status, groups, ...(note && { note }) }
}

async function compare(args) {
  const config = options(args)
  const inputs = [config.before, config.after, config.suite].filter(Boolean)
  const revisions = await Promise.all(inputs.map(hash))
  const [beforeHash, afterHash] = revisions
  const label = target => path.basename(config.before) === path.basename(config.after)
    ? path.basename(path.dirname(target)) + '/' + path.basename(target) : path.basename(target)
  args.signal?.throwIfAborted()
  const result = await run(config, args.signal)
  args.signal?.throwIfAborted()
  // Reject results against moving source files instead of attaching stale
  // entry-point hashes to a report. Imported dependencies remain caller-owned.
  const final = await Promise.all(inputs.map(f => hash(f).catch(() => null)))
  if (final.some((sha, i) => sha !== revisions[i])) {
    result.status = 'inconclusive'
    result.note = 'An entry file changed or disappeared during the comparison.'
    for (const group of result.groups) {
      Object.assign(group, {
        checked:0, different:0, inconclusive:group.total, first:null, note:result.note
      })
    }
  }
  return {
    version:1, title:'Ouroboros',
    subtitle:config.replay ? 'Replay of one selected input in its original order.' :
      'Observed behavior on the declared inputs, including repeat checks in separate processes.',
    before:{ label:label(config.before), sha256:beforeHash },
    runs:[{
      id:'candidate', label:label(config.after), role:'candidate', sha256:afterHash,
      ...result
    }]
  }
}

module.exports = { compare }
