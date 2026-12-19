'use strict'

// Produce independent RI01 frames for trusted builds. No code from any of
// the JS versions under comparison is loaded by this file.
const {spawnSync} = require('node:child_process')
const {resolve} = require('node:path')
const {readFileSync} = require('node:fs')
const {createHash} = require('node:crypto')
const assert = require('node:assert/strict')
const effects = ['none', 'duotone', 'mono', 'invert', 'threshold', 'poster', 'solarize', 'dither']

function *inputs() {
  for (const [mode, effect] of effects.entries()) {
    for (const [j, strength] of [0, 7, 50, 99, 100].entries()) {
      const [width, height] = [[1,1],[3,2],[4,4],[4,3],[5,6]][j]
      const [ow, oh] = [[1,1],[5,3],[4,4],[3,5],[6,4]][j]
      const left = j === 3 ? 1 : 0
      const top = j === 4 ? 1 : 0
      const crop = {left, top, width:width-left, height:height-top}
      const brightness = [-255, -16, 0, 39, 4][j]
      const cutoff = [0, 255, 128, 192, 64][j]
      const options = {
        effect, strength, brightness, cutoff, crop, size:{width:ow,height:oh},
        shadow:'#1C37D2', highlight:'#FFAF10'
      }
      const data = []
      for (let i = 0; i < width*height; i++) {
        const r = (i*37+mode*13+j) % 256
        data.push(r, 255-r, (i*i+42*j)%256, [0,1,127,128,254,255][i%6])
      }
      const header = Buffer.alloc(32)
      header.write('RI01', 0, 'ascii')
      const dims = [width, height, left, top, crop.width, crop.height, ow, oh]
      dims.forEach((value,i) => header.writeUInt16LE(value, 4+i*2))
      header.set([mode, Math.floor((strength*255+50)/100),
        Math.max(0, brightness), Math.max(0, -brightness), cutoff, 0,
        28,55,210,255,175,16],20)
      yield {image:{width,height,data},options,frame:Buffer.concat([header,Buffer.from(data)])}
    }
  }
}

function capture(binary) {
  const cases = []
  for (const {image,options,frame} of inputs()) {
    const native = spawnSync(binary, [], {input:frame, timeout:10_000, maxBuffer:1024*1024})
    if (native.error) throw native.error
    assert.equal(native.status, 0, native.stderr.toString())
    const {width, height} = options.size
    assert.equal(native.stdout.length, width * height * 4)
    cases.push({image,options,expected:{width,height,data:Array.from(native.stdout)}})
  }
  return {
    description:'Forty deterministic RGBA frames. Pixel bytes come from the compiled Rattle image_pipe. Frame dimensions are supplied by the caller.',
    executableSha256:createHash('sha256').update(readFileSync(binary)).digest('hex'),
    cases
  }
}

if (require.main === module) {
  if (!process.argv[2]) throw new Error('Supply the path of a trusted image_pipe executable.')
  const data = capture(resolve(process.argv[2]))
  if (process.argv[3] === '--check') {
    const expected = JSON.parse(readFileSync(resolve(__dirname,'fixtures.json'),'utf8'))
    assert.deepEqual(data.cases, expected.cases)
    console.log('All 40 Rattle image frames reproduced.')
    if (data.executableSha256 !== expected.executableSha256) console.log('Executable hashes differ.')
  } else process.stdout.write(JSON.stringify(data) + '\n')
}
module.exports = {inputs,capture}
