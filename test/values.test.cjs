'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const { encode, witness, Unsupported } = require('../lib/values.cjs')

test('distinct observations retain JS types and cannot collide with literal tags', () => {
  const values = [
    undefined, null, NaN, 'NaN', 0, -0, false, Infinity, -Infinity, 1, '1', 1n,
    new Uint8Array([7]), new Uint8ClampedArray([7]), Buffer.from([7]), [7],
    [undefined], Array(1), { $type:'undefined' }, { $type:'hole' },
    { $type:'Uint8Array', values:[7] }, {}, Object.create(null),
    new Error('example'), new TypeError('example')
  ]
  const texts = values.map(v => encode(v))
  assert.equal(new Set(texts).size, texts.length)
  assert.equal(new Set(texts.concat(values.map(v => encode(v, {thrown:true})))).size, 2 * texts.length)
})

test('canonical keys, own __proto__, and sparse array holes survive serialization', () => {
  assert.equal(encode({xyz:1, abc:12}), encode({abc:12, xyz:1}))
  const data = JSON.parse('{"__proto__":"preserved"}')
  assert.equal(encode(data), JSON.stringify(data))
  assert.notEqual(encode({a:undefined}), encode({}))
  assert.notEqual(encode([,2]), encode([undefined,2]))
  assert.equal(JSON.parse(encode(new Float64Array([-0]))).values[0].$type, '-0')
  assert.equal(JSON.parse(encode(new BigInt64Array([12n]))).values[0].value, '12')
})

test('errors compare by observable class and details, stack excluded', () => {
  const a = new RangeError('too loud', {cause:new Error('a')})
  const b = new RangeError('too loud', {cause:new Error('a')})
  assert.equal(encode(a), encode(b))
  b.code = 'OTHER'
  assert.notEqual(encode(a), encode(b))
  assert.notEqual(encode(new Error('1')), encode(new Error('2')))
})

test('inputs are plain JSON and object key order is retained', () => {
  for (const x of [undefined, NaN, -0, 2n, Array(2), new Uint8Array([1]), new Set([4])])
    assert.throws(() => encode(x, {input:true}), Unsupported)
  assert.notEqual(encode({b:1,a:2}, {input:true}), encode({a:2,b:1}, {input:true}))
})

test('unsupported, cyclic, deeply nested and oversized values fail conservatively', () => {
  const loop = {}
  loop.self = loop
  let nested = 1
  for (let i = 0; i < 40; i++) nested = [nested]
  let getterCalls = 0
  const getter = { get value() { getterCalls++; return 42 } }
  const hidden = Object.defineProperty({}, 'x', {value:1})
  for (const v of [loop, nested, getter, hidden, new Map(), new Date(), Symbol('x'), () => {},
    new Proxy({}, {}), { [Symbol('x')]:42 }, new Uint8Array(66_000), 'x'.repeat(1_100_000)])
    assert.throws(() => encode(v), Unsupported)
  assert.equal(getterCalls, 0)
})

test('large witnesses give the actual differing leaf, even at the final byte', () => {
  const left = new Uint8Array(4096)
  const right = left.slice()
  right[4095] = 88
  const [a, b] = witness(encode({data:left}), encode({data:right}))
  assert.deepEqual(a.path, ['data','values',4095])
  assert.equal(a.value, 0)
  assert.equal(b.value, 88)
  assert.notEqual(a.sha256, b.sha256)
  const [x,y] = witness(encode('a'.repeat(5000)),encode('a'.repeat(4999)+'b'))
  assert.notEqual(x.text,y.text)
  assert.equal(x.start,4959)
})
