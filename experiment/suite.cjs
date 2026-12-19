'use strict'

// This module defines the study inputs and observations independently of the
// implementation being evaluated. Only the named public methods are called.
const { isDeepStrictEqual } = require('node:util')
const fixtures = require('./reference/fixtures.json')
const effects = ['none', 'duotone', 'mono', 'invert', 'threshold', 'poster', 'solarize', 'dither']
const palette = { shadow: '#205DA0', highlight: '#FA9137' }

// Small asymmetric frames make a one-column or one-row sampling error visible.
// Prefix and suffix bytes are outside the RGBA view. A view is not necessarily
// the entire backing store, even when its byte count is correct.
function frame(width, height, { storage = 'uint8', bytes, offset = 0 } = {}) {
  const count = width * height * 4
  const Type = storage === 'clamped' ? Uint8ClampedArray : Uint8Array
  const raw = new Type(count + offset * 2).fill(173)
  const data = raw.subarray(offset, offset + count)
  if (bytes) data.set(bytes)
  else for (let i = 0; i < count; i++) data[i] = (17 + 73 * i + 37 * (i >> 2)) % 256
  return { width, height, data }
}

function apiSurface(api) {
  return {
    keys: Object.keys(api).sort(),
    methods: ['plan', 'transform', 'trace', 'transformAsync', 'histogram'].map(key => typeof api[key]),
    effects: api.effects, defaults: api.defaults, limits: api.limits,
    frozen: [api, api.effects, api.defaults, api.limits].map(Object.isFrozen),
  }
}

// Preserve synchrony, success vs throw/reject, error class, full return value
// and observable writes/aliasing. The secondary pass alone includes messages.
function observe(api, spec, messages = false) {
  const { method = 'transform', image, options, x, y, signal } = spec
  if (method === 'surface') return apiSurface(api)
  const sourceView = image?.data
  const typed = ArrayBuffer.isView(sourceView)
  const originalBytes = typed ? new Uint8Array(sourceView.buffer).slice() : null
  const original = structuredClone(image)
  const previousOptions = structuredClone(options)
  const args = [image]
  if (method !== 'histogram') args.push(options)
  if (method === 'trace') args.push(x, y)
  if (method === 'transformAsync' && signal !== 'omitted') {
    const controller = new AbortController()
    if (signal === 'aborted') controller.abort()
    args.push(controller.signal)
  }

  function finish(outcome, value) {
    const sourceUnchanged = image?.data === sourceView && isDeepStrictEqual(original, image) &&
      (!typed || (!sourceView.buffer.detached && isDeepStrictEqual(originalBytes, new Uint8Array(sourceView.buffer))))
    const optionsUnchanged = isDeepStrictEqual(options, previousOptions)
    const common = { outcome, sourceUnchanged, optionsUnchanged }
    if (outcome === 'throw' || outcome === 'reject') {
      const error = { type: value?.constructor?.name ?? typeof value, name: value?.name }
      if (messages) error.message = value?.message
      return { ...common, error }
    }
    const aliasesSource = typed && (value?.data?.buffer === sourceView.buffer || value?.buffer === sourceView.buffer)
    return { ...common, aliasesSource, value }
  }

  let value
  try { value = api[method](...args) }
  catch (error) { return finish('throw', error) }
  if (value && typeof value.then === 'function') {
    return Promise.resolve(value).then(result => finish('resolve', result), error => finish('reject', error))
  }
  return finish('return', value)
}

const strength = {
  id: 'strength', title: 'Strength rounding', kind: 'exhaustive', count: 256 * 101,
  domain: 'Every byte x and integer strength 0–100. One duotone pixel with RGB (x, 255−x, (37x+3) mod 256), alpha 91 and brightness −21.',
  order: 'Byte 0–255, then strength 0–100.',
  *cases() {
    for (let byte = 0; byte < 256; byte++) for (let strength = 0; strength <= 100; strength++) {
      yield { byte, strength }
    }
  },
  run(api, { byte, strength }) {
    const image = frame(1, 1, { bytes: [byte, 255-byte, (37*byte+3)%256, 91] })
    const options = { effect:'duotone', strength, brightness:-21, ...palette }
    return observe(api, { image, options })
  },
}

const resize = {
  id: 'resize', title: 'Resize ties', kind: 'exhaustive', count: 2 * 9 ** 3,
  domain: 'All 1–9 pixel crop widths and heights, one-pixel border, with just the output width or height set to 1–9. Compare both plan and pixels.',
  order: 'Requested width before height, then crop width, crop height and requested size ascending.',
  *cases() {
    for (const axis of ['width', 'height']) for (let width = 1; width <= 9; width++) {
      for (let height = 1; height <= 9; height++) for (let requested = 1; requested <= 9; requested++) {
        yield { axis, width, height, requested }
      }
    }
  },
  async run(api, { axis, width, height, requested }) {
    function args() {
      const image = frame(width + 2, height + 2)
      const options = { crop:{ left:1, top:1, width, height }, size:{ [axis]:requested } }
      return { image, options }
    }
    const plan = await observe(api, { method:'plan', ...args() })
    const pixels = await observe(api, args())
    return { plan, pixels }
  },
}

const alpha = {
  id:'alpha', title:'Alpha and filters', kind:'exhaustive', count:effects.length * 256,
  domain:'All eight effects and 256 common alpha levels on a fixed 4×1 clamped RGBA strip. Strength 37, brightness 13.',
  order:'Effect in wire order, then alpha 0–255.',
  *cases() { for (const effect of effects) for (let alpha=0; alpha<256; alpha++) yield { effect, alpha } },
  run(api, { effect, alpha }) {
    const bytes = [22,180,87,alpha, 255,0,0,alpha, 0,255,255,alpha, 117,117,117,alpha]
    return observe(api, { image:frame(4,1,{ storage:'clamped',bytes }), options:{ effect,strength:37,brightness:13 } })
  },
}

const thresholds = {
  id:'thresholds', title:'Thresholds', kind:'exhaustive', count:2*(3*256-2),
  domain:'Threshold and solarize at every cutoff 0–255, with all in-range values at and one step either side of the cutoff on a two-pixel strip.',
  order:'Threshold before solarize, then cutoff and byte ascending.',
  *cases() {
    for (const effect of ['threshold','solarize']) for (let cutoff=0; cutoff<=255; cutoff++) {
      for (let byte=Math.max(0,cutoff-1); byte<=Math.min(255,cutoff+1); byte++) yield {effect, cutoff, byte}
    }
  },
  run(api, { effect, cutoff, byte }) {
    const image = frame(2, 1, { bytes:[byte,byte,byte,117, byte,255-byte,(3*byte)%256,0] })
    return observe(api, { image, options:{ effect,cutoff,strength:69 } })
  },
}

const crop = {
  id:'crop', title:'Crop projection', kind:'exhaustive', count:10*6*5*5,
  domain:'All 60 nonempty rectangles on a fixed 4×3 RGBA subarray with each explicit output width and height from 1 through 5.',
  order:'Crop top, left, height, width, then output width and height ascending.',
  *cases() {
    for (let top=0; top<3; top++) for (let left=0; left<4; left++) {
      for (let h=1; h<=3-top; h++) for (let w=1; w<=4-left; w++) {
        for (let width=1; width<=5; width++) for (let height=1; height<=5; height++) {
          yield {crop:{top,left,height:h,width:w}, size:{width,height}}
        }
      }
    }
  },
  run(api, input) {
    return observe(api, { image:frame(4,3,{offset:7}), options:structuredClone(input) })
  },
}

const tracing = {
  id:'trace', title:'Pixel tracing', kind:'exhaustive', count:effects.length * 3 * 6 * 4,
  domain:'Every 6×4 output position after a 4×3 crop, all eight effects and strengths 0, 37, 100. Compare all trace fields.',
  order:'Effect, strength, y, x. Coordinates increase from zero.',
  *cases() {
    for (const effect of effects) for (const strength of [0,37,100]) {
      for (let y=0; y<4; y++) for (let x=0; x<6; x++) yield {effect,strength,x,y}
    }
  },
  run(api, {effect,strength,x,y}) {
    const options = {effect,strength,brightness:47,cutoff:63,...palette,
      crop:{ left:1,top:1,width:4,height:3 }, size:{width:6,height:4}}
    return observe(api,{method:'trace',image:frame(5,4,{offset:9}),options,x,y})
  },
}

const histograms = {
  id:'histogram', title:'Histograms', kind:'exhaustive', count:256,
  domain:'Every channel level 0–255 on strips with three primary colors at alpha 0, 127 and 255. All 256 bins count.',
  order:'Channel level ascending.',
  *cases() { for (let level=0; level<256; level++) yield {level} },
  run(api,{level}) {
    const bytes = [level,0,0,0, 0,level,0,127, 0,0,level,255]
    return observe(api,{method:'histogram',image:frame(1,3,{bytes,offset:4})})
  },
}

const asynchronous = {
  id:'async', title:'Async transforms', kind:'exhaustive', count:effects.length * 3,
  domain:'Every effect on one 7×5 frame resized to 5×8 with no signal, active signal or an already-aborted signal.',
  order:'Effect in wire order, then omitted, active, aborted.',
  *cases() { for (const effect of effects) for (const signal of ['omitted','active','aborted']) yield {effect,signal} },
  run(api,{effect,signal}) {
    const options = {effect,brightness:-19,cutoff:55,strength:94,size:{width:5,height:8}}
    return observe(api,{method:'transformAsync',image:frame(7,5,{storage:'clamped'}),options,signal})
  },
}

// Fixed, hand-selected cases. All recipes are JSON, even when the adapter
// needs to build a value such as NaN or an explicitly undefined size field.
function validationCases() {
  const requests = [
    {method:'surface'},
    ...['plan','transform','histogram','trace'].map(method => ({method})),
    ...['null','missing','width-zero','fractional-height','short','long','wide','plain','u16','null-data']
      .map(source => ({method:'plan',source})),
    ...['nan','infinity','undefined-size','undefined-strength','undefined-height','negative-zero']
      .map(special => ({method:'plan',special})),
  ]
  const settings = [
    null, [], 1, {}, {extra:0}, {effect:'NONE'}, {effect:null}, {effect:'__proto__'},
    {strength:-1}, {strength:0}, {strength:100}, {strength:101}, {strength:0.125},
    {brightness:-256}, {brightness:-255}, {brightness:255}, {brightness:256}, {brightness:'0'},
    {cutoff:-1}, {cutoff:0}, {cutoff:255}, {cutoff:256}, {cutoff:true},
    {shadow:'#fFF'}, {shadow:'#ABCDEG'}, {highlight:'#abcdef'}, {highlight:'#01FF00\n'},
    {highlight:'112233'}, {highlight:'#11223344'}, {shadow:false},
    {crop:null}, {crop:false}, {crop:{}}, {crop:[0,0,1,1]},
    {crop:{left:1,top:0,width:1,height:2}}, {crop:{left:1,top:0,width:2,height:2}},
    {crop:{left:0,top:2,width:1,height:1}}, {crop:{left:0,top:0,width:2,height:2,extra:'x'}},
    {size:null}, {size:[]}, {size:{}}, {size:{width:null}}, {size:{height:1.5}},
    {size:{width:0,height:1}}, {size:{width:16385,height:1}}, {size:{width:1,height:16384}},
    {size:{width:6000,height:4000}}, {size:{width:6001,height:4000}},
    {size:{width:2,height:3,scale:1}}, {size:{width:1,height:1}},
    {crop:{left:1,top:0,width:1,height:2},size:{width:10000}},
    {brightness:999, strength:-1}, {shadow:'bad', cutoff:-1},
  ]
  for (const options of settings) requests.push({method:'plan',options})
  for (const [x,y] of [[0,0],[2,1],[0,2],[-1,1],[1.5,1],[0,null]]) {
    requests.push({method:'trace',x,y,options:{size:{width:2,height:2}}})
  }
  requests.push({method:'histogram',source:'short'}, {method:'transform',options:{effect:'off'}},
    {method:'transformAsync',signal:'active',options:{strength:-1}},
    {method:'transformAsync',signal:'aborted',options:{strength:-1}})
  return requests
}

function validationSpec(recipe) {
  const r = structuredClone(recipe)
  let image = frame(2,2)
  switch (r.source) {
    case 'null': image = null; break
    case 'missing': image = {}; break
    case 'width-zero': image.width = 0; break
    case 'fractional-height': image.height = 1.5; break
    case 'short': image.data = new Uint8Array(15); break
    case 'long': image.data = new Uint8Array(17); break
    case 'wide': image.width = 16385; break
    case 'plain': image.data = Array.from(image.data); break
    case 'u16': image.data = new Uint16Array(16); break
    case 'null-data': image.data = null; break
  }
  switch (r.special) {
    case 'nan': r.options = {brightness:NaN}; break
    case 'infinity': r.options = {strength:Infinity}; break
    case 'undefined-size': r.options = {size:undefined}; break
    case 'undefined-strength': r.options = {strength:undefined}; break
    case 'undefined-height': r.options = {size:{width:1,height:undefined}}; break
    case 'negative-zero': r.options = {strength:-0,brightness:-0}; break
  }
  return {...r,image}
}

const validation = {
  id:'validation', title:'Plan validation', kind:'sampled', count:validationCases().length,
  domain:'Public API shape, 2×2 defaults, valid and invalid settings, dimensions, view types, trace coordinates and abort order. Error classes count, wording is evaluated separately.',
  order:'Hand-listed in validationCases(), from public exports through rejected async calls.',
  *cases() { yield* validationCases() },
  run(api,recipe) { return observe(api,validationSpec(recipe)) },
}

// Small fixed-seed generator. Each invocation restarts the sequence.
function randomBytes(seed) {
  let state = seed >>> 0
  return max => {
    state = (Math.imul(state,1664525) + 1013904223) >>> 0
    return Math.floor((state / 2 ** 32) * max)
  }
}

const sampled = {
  id:'seeded', title:'Seeded frames', kind:'sampled', count:512,
  domain:'512 RGBA frames with source axes 1–8, crops, output axes 1–9, mixed palettes, settings and offset views. Eight effects in rotation.',
  order:'Fixed seed 0x1decaf, then generated order. Input includes the full frame and options.',
  *cases() {
    const n = randomBytes(0x1decaf)
    const color = () => '#' + n(2 ** 24).toString(16).padStart(6,'0')
    for (let i=0; i<512; i++) {
      const width = 1+n(8), height = 1+n(8)
      const left = n(width), top = n(height)
      const crop = {left,top,width:1+n(width-left),height:1+n(height-top)}
      const size = {width:1+n(9),height:1+n(9)}
      const bytes = Array.from({length:width*height*4}, () => n(256))
      const image = {width,height,bytes,offset:n(8),storage:n(2)?'clamped':'uint8'}
      const options = {effect:effects[i%effects.length],brightness:n(511)-255,strength:n(101),
        cutoff:n(256),shadow:color(),highlight:color(),crop,size}
      yield {image,options}
    }
  },
  run(api, {image,options}) {
    return observe(api,{image:frame(image.width,image.height,image),options:structuredClone(options)})
  },
}

const reference = {
  id:'rattle', title:'Rattle fixtures', kind:'sampled', count:fixtures.cases.length,
  domain:'40 independent input frames from the compiled Rattle image pipeline. This group compares the JavaScript versions. Baseline parity is checked separately.',
  order:'Wire effect order, then strengths 0, 7, 50, 99, 100 from reference/fixtures.json.',
  *cases() {
    for (const {image,options} of fixtures.cases) yield structuredClone({image,options})
  },
  run(api,{image,options}) {
    const source = frame(image.width,image.height,{bytes:image.data})
    return observe(api,{image:source,options:structuredClone(options)})
  },
}

const suites = [strength,resize,alpha,thresholds,crop,tracing,histograms,asynchronous,validation,sampled,reference]
const messageSuite = {
  ...validation, id:'wording', title:'Validation with messages',
  domain:'Same validation cases and primary observations, augmented with exact error message text.',
  run(api,recipe) { return observe(api,validationSpec(recipe),true) },
}

module.exports = { suites, messageSuite }
