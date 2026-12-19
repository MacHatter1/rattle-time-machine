'use strict'

const { spawn } = require('node:child_process')
const path = require('node:path')

class Interrupted extends Error {}

async function *messages(stream) {
  stream.setEncoding('utf8')
  let tail = ''
  for await (const chunk of stream) {
    const lines = (tail + chunk).split('\n')
    tail = lines.pop()
    if (tail.length > 4 * 1024 * 1024) throw new Interrupted('Oversized worker message')
    for (const line of lines) yield JSON.parse(line)
  }
  if (tail) throw new Interrupted('Incomplete worker message')
}

function start(config, timeoutMs) {
  const child = spawn(process.execPath, [
    '--max-old-space-size=256', '--max-semi-space-size=8',
    path.join(__dirname, 'worker.cjs'), JSON.stringify(config)
  ], {
    shell:false, windowsHide:true, detached:process.platform !== 'win32',
    stdio:['ignore','ignore','ignore','pipe']
  })
  let expired = false
  let stopped = false
  const output = child.stdio[3]
  const iter = messages(output)
  const exit = new Promise(resolve => {
    child.once('exit', code => { stopped = true; resolve(code) })
    child.once('error', () => { stopped = true; resolve(null) })
  })
  function stop() {
    if (!stopped && child.pid) {
      try {
        if (process.platform === 'win32') child.kill('SIGKILL')
        else process.kill(-child.pid, 'SIGKILL')
      } catch (error) {
        if (error.code !== 'ESRCH') child.kill('SIGKILL')
      }
    }
    output?.destroy()
  }
  const timeout = setTimeout(() => { expired = true; stop() }, timeoutMs)
  const timeoutError = () => new Interrupted('Timed out after ' + timeoutMs + ' ms')
  return {
    async next() {
      let item
      try {
        item = await iter.next()
      } catch {
        if (expired) throw timeoutError()
        throw new Interrupted('Worker output was interrupted')
      }
      if (expired) throw timeoutError()
      if (item.done) throw new Interrupted('Worker exited before reporting completion')
      if (item.value?.problem) throw new Interrupted(item.value.problem)
      return item.value
    },
    async checkExit() {
      const code = await exit
      if (expired) throw timeoutError()
      if (code !== 0) throw new Interrupted('Worker terminated abnormally')
    },
    async close() {
      clearTimeout(timeout)
      stop()
      await exit
    }
  }
}

module.exports = { start, Interrupted }
