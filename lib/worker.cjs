'use strict'

// Loaded only in a child. The dedicated pipe keeps module logs out of the
// comparison stream. This is process isolation for trusted local code.
const { Socket } = require('node:net')
const { once } = require('node:events')
const { pathToFileURL } = require('node:url')
const { encode, LIMITS, Unsupported } = require('./values.cjs')

const config = JSON.parse(process.argv[2])
const pipe = new Socket({ fd:3, readable:false, writable:true })
pipe.on('error', () => process.exit(2))
let sent = 0

async function send(value) {
  const line = JSON.stringify(value) + '\n'
  sent += Buffer.byteLength(line)
  if (sent > 512 * 1024 * 1024) throw new Unsupported('Observation stream exceeds 512 MiB')
  if (!pipe.write(line)) await once(pipe, 'drain')
}

async function load(file) {
  if (file.endsWith('.mjs')) return import(pathToFileURL(file).href)
  try {
    return require(file)
  } catch (error) {
    if (error.code !== 'ERR_REQUIRE_ASYNC_MODULE') throw error
    return import(pathToFileURL(file).href)
  }
}

function integers({ min, max, exportName }) {
  return [{
    id:'integers', title:exportName || 'Integer inputs', kind:'exhaustive',
    domain:min + ' through ' + max + ', inclusive', order:'Ascending integer',
    count:max - min + 1,
    *cases() { for (let x = min; x <= max; x++) yield x },
    run(fn, x) { return fn(x) }
  }]
}

function label(text) {
  return typeof text === 'string' && text.trim().length && text.length <= 1024
}

function plan(suites, replay) {
  if (!Array.isArray(suites) || !suites.length || suites.length > LIMITS.groups)
    throw new Unsupported('Suites must be a nonempty array with up to ' + LIMITS.groups + ' groups')
  const ids = new Set()
  const selected = []
  let count = 0
  for (const suite of suites) {
    const { id, title, kind, domain, order } = suite
    if (typeof id !== 'string' || !/^[\w.-]{1,80}$/.test(id) || ids.has(id))
      throw new Unsupported('Each suite needs a unique, short ASCII ID')
    ids.add(id)
    if (![title, domain, order].every(label) || !['sampled', 'exhaustive'].includes(kind))
      throw new Unsupported('Invalid metadata for ' + id)
    if (typeof suite.cases !== 'function' || typeof suite.run !== 'function')
      throw new Unsupported('Missing cases or run method on ' + id)
    if (!Number.isSafeInteger(suite.count) || suite.count < 1)
      throw new Unsupported('Invalid count for ' + id)
    count += suite.count
    if (replay && replay.id !== id) continue
    if (replay && replay.index >= suite.count)
      throw new Unsupported('Replay index is outside the declared range')
    const info = replay ? {
      id, title, kind:'sampled', total:1, domain:'Replay of ' + id + ':' + replay.index + ' from ' + domain,
      order:'One case at original index ' + replay.index
    } : { id, title, kind, domain, order, total:suite.count }
    selected.push({ suite, info })
  }
  if (!selected.length) throw new Unsupported('Unknown replay group')
  if (count > LIMITS.cases) throw new Unsupported('More than ' + LIMITS.cases + ' declared cases')
  return selected
}

async function observe(suite, api, original) {
  const input = structuredClone(original)
  let value, thrown = false
  try {
    value = await suite.run(api, input)
  } catch (error) {
    value = error
    thrown = true
  }
  return encode(value, { thrown })
}

async function record(suite, api, input, index) {
  let source = null
  try {
    source = encode(input, { input:true })
    const first = await observe(suite, api, input)
    if (config.repeat && (await observe(suite, api, input)) !== first)
      return [index, source, null, 'Repeated calls disagree']
    return [index, source, first, null]
  } catch (error) {
    const reason = error instanceof Unsupported ? error.message : 'Observation could not be encoded'
    return [index, source, null, reason]
  }
}

async function run() {
  const { target, suite:file, replay, exportName } = config
  let stage = 'Loading suite'
  try {
    const suites = file ? (await load(file)).suites : integers(config)
    const groups = plan(suites, replay)
    await send({ groups:groups.map(group => group.info) })
    stage = 'Loading implementation'
    let api = await load(target)
    if (!file) {
      if (exportName) api = Object.hasOwn(api, exportName) ? api[exportName] : null
      else if (typeof api !== 'function') api = api?.default
      if (typeof api !== 'function') throw new Unsupported('Expected a callable export')
    }
    for (const { suite, info } of groups) {
      stage = 'Generating inputs for ' + info.id
      let index = 0
      for await (const input of suite.cases()) {
        if (index >= suite.count) throw new Unsupported('Case count exceeds the declared count')
        if (!replay || replay.index === index) {
          await send(await record(suite, api, input, index))
          if (replay) { index++; break }
        }
        index++
      }
      if (index !== (replay ? replay.index + 1 : suite.count))
        throw new Unsupported('Case count is below the declared count')
      await send({ groupEnd:info.id })
    }
    await send({ completed:true })
    return 0
  } catch (error) {
    const reason = error instanceof Unsupported ? error.message : stage + ' failed'
    return { problem:reason }
  }
}

// A never-settled promise alone would otherwise let Node exit with code 0.
// The parent enforces the deadline even if this event loop is blocked.
const pending = setInterval(() => {}, 2 ** 30)
run().then(result => {
  clearInterval(pending)
  const code = result === 0 ? 0 : 2
  pipe.end(code ? JSON.stringify(result) + '\n' : '', () => process.exit(code))
}).catch(() => process.exit(2))
