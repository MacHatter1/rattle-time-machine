'use strict'

// Compare values, never their object addresses. The $type key is escaped on
// ordinary records so that a real tag cannot collide with user data.
const { types } = require('node:util')
const { createHash } = require('node:crypto')

const LIMITS = {
  nodes: 65_536, depth: 32, input: 256 * 1024, observation: 1024 * 1024,
  cases: 100_000, groups: 128
}
class Unsupported extends Error {}
const typed = Object.getPrototypeOf(Uint8Array.prototype)
const typedGetter = key => Object.getOwnPropertyDescriptor(typed, key).get
const lengthOf = typedGetter('length')
const storageOf = typedGetter('buffer')
const kindOf = typedGetter(Symbol.toStringTag)

function fail(message) {
  throw new Unsupported(message)
}

function property(object, key) {
  const descriptor = Object.getOwnPropertyDescriptor(object, key)
  if (!descriptor || !Object.hasOwn(descriptor, 'value') || !descriptor.enumerable) {
    fail('Accessor or hidden property')
  }
  return descriptor.value
}

function errorProperty(error, key) {
  for (let current = error; current; current = Object.getPrototypeOf(current)) {
    if (types.isProxy(current)) fail('Proxy error')
    const descriptor = Object.getOwnPropertyDescriptor(current, key)
    if (!descriptor) continue
    if (!Object.hasOwn(descriptor, 'value')) fail('Accessor on an error')
    return descriptor.value
  }
}

function encode(value, { input = false, thrown = false } = {}) {
  let remaining = LIMITS.nodes
  let bytes = input ? LIMITS.input : LIMITS.observation
  const active = new Set()

  function count(s) {
    bytes -= Buffer.byteLength(s, 'utf8')
    if (bytes < 0) fail('Value exceeds byte limit')
    return s
  }

  function tag(name, details) {
    if (input) fail('Input must be plain JSON')
    return { $type: name, ...details }
  }

  function visit(v, depth) {
    if (--remaining < 0 || depth > LIMITS.depth) fail('Value exceeds structural limits')
    if (v === null || typeof v === 'boolean') return v
    if (typeof v === 'string') return count(v)
    if (typeof v === 'number') {
      if (Object.is(v, -0)) return tag('-0')
      return Number.isFinite(v) ? v : tag(String(v))
    }
    if (typeof v === 'bigint') return tag('bigint', { value: count(String(v)) })
    if (v === undefined) return tag('undefined')
    if (typeof v !== 'object' || types.isProxy(v)) fail('Unsupported output type')
    if (active.has(v)) fail('Cyclic value')
    active.add(v)
    try {
      if (types.isNativeError(v)) {
        const details = {}
        for (const k of ['name', 'message', 'code', 'cause', 'errors']) {
          const item = errorProperty(v, k)
          if (item !== undefined) details[k] = visit(item, depth + 1)
        }
        return tag('error', details)
      }
      if (types.isTypedArray(v)) {
        if (input) fail('Input must be plain JSON')
        const length = lengthOf.call(v)
        if (length > remaining) fail('Typed array exceeds element limit')
        const buffer = storageOf.call(v)
        if (types.isSharedArrayBuffer(buffer) || buffer.detached) fail('Shared or detached view')
        if (Reflect.ownKeys(v).length !== length) fail('Extra typed array property')
        const name = Buffer.isBuffer(v) ? 'Buffer' : kindOf.call(v)
        if (Object.getPrototypeOf(v) !== globalThis[name]?.prototype) fail('Subclassed typed array')
        const values = []
        for (let i = 0; i < length; i++) values.push(visit(v[i], depth + 1))
        return tag(name, { values })
      }
      if (Object.getOwnPropertySymbols(v).length) fail('Symbol property')
      const keys = Object.getOwnPropertyNames(v)
      if (Array.isArray(v)) {
        if (Object.getPrototypeOf(v) !== Array.prototype) fail('Subclassed array')
        if (v.length > remaining) fail('Array exceeds element limit')
        let own = 1 // length
        const result = []
        for (let i = 0; i < v.length; i++) {
          if (Object.hasOwn(v, i)) {
            own++
            result.push(visit(property(v, i), depth + 1))
          } else {
            if (--remaining < 0) fail('Value exceeds structural limits')
            result.push(tag('hole'))
          }
        }
        if (own !== keys.length) fail('Extra array property')
        return result
      }
      const proto = Object.getPrototypeOf(v)
      if (proto !== null && proto !== Object.prototype) fail('Unsupported object prototype')
      if (keys.length > remaining) fail('Object exceeds property limit')
      // Input key order can be observed by the suite. Output records instead
      // have structural, order-independent equality.
      if (!input) keys.sort()
      const object = Object.create(null)
      for (const k of keys) object[count(k)] = visit(property(v, k), depth + 1)
      if (proto === null) return tag('null-prototype', { entries: object })
      return !input && Object.hasOwn(v, '$type') ? tag('record', { entries: object }) : object
    } finally {
      active.delete(v)
    }
  }

  const result = visit(value, 0)
  const json = JSON.stringify(thrown ? { $type: 'throw', value: result } : result)
  if (Buffer.byteLength(json) > (input ? LIMITS.input : LIMITS.observation)) fail('Value exceeds byte limit')
  return json
}

// Preserve the first differing leaf of a large result in the report. Equality
// always uses the full encoded observations, never an excerpt or a hash.
function witness(left, right) {
  if (left.length + right.length < 6000) return [JSON.parse(left), JSON.parse(right)]
  let a = JSON.parse(left)
  let b = JSON.parse(right)
  const path = []
  const absent = Symbol('absent')
  while (a && b && typeof a === 'object' && typeof b === 'object' && Array.isArray(a) === Array.isArray(b)) {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)])
    const key = [...keys].find(k => !Object.hasOwn(a, k) || !Object.hasOwn(b, k) ||
      JSON.stringify(a[k]) !== JSON.stringify(b[k]))
    if (key === undefined) break
    path.push(Array.isArray(a) ? Number(key) : key)
    a = Object.hasOwn(a, key) ? a[key] : absent
    b = Object.hasOwn(b, key) ? b[key] : absent
  }
  let offset = 0
  if (typeof a === 'string' && typeof b === 'string') {
    while (offset < a.length && a[offset] === b[offset]) offset++
  }
  const entry = (item, raw) => {
    const value = item === absent ? { $type:'absent' } : item
    const excerpt = { $type:'excerpt', path, sha256:createHash('sha256').update(raw).digest('hex') }
    if (typeof item === 'string' && item.length > 600) {
      const start = Math.max(offset - 40, 0)
      return { ...excerpt, start, length:item.length, text:item.slice(start, start + 320) }
    }
    const text = JSON.stringify(value)
    return text.length > 1800 ? { ...excerpt, preview:text.slice(0, 1500) + '…' } : { ...excerpt, value }
  }
  return [entry(a, left), entry(b, right)]
}

module.exports = { encode, witness, LIMITS, Unsupported }
