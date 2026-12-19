'use strict'

// Static report builder. Read reviewed JSON only. Refactor source and patches
// stay inside inert JSON and are never interpreted as JavaScript or HTML.
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')

function asset(name) {
  return fs.readFileSync(path.join(__dirname, name), 'utf8').replace(/\r\n/g, '\n')
}

function hash(text) {
  return createHash('sha256').update(text).digest('base64')
}

function render(report) {
  if (!report || report.version !== 1 || !report.before || !Array.isArray(report.runs) || report.runs.length === 0)
    throw new TypeError('Expected an Ouroboros v1 report with a baseline and at least one run')
  const js = asset('app.js')
  const css = asset('style.css')
  const data = JSON.stringify(report)
    .replaceAll('<', '\\u003c').replaceAll('>', '\\u003e').replaceAll('&', '\\u0026')
  const values = { js, css, data, js_digest: hash(js), css_digest: hash(css) }
  return asset('template.html').replace(/\{\{(js|css|data|js_digest|css_digest)\}\}/g, (_, k) => values[k])
}

module.exports = {render}

if (require.main === module) {
  const [, , input, output] = process.argv
  try {
    if (!input || !output || process.argv.length !== 4)
      throw Error('Usage: node report/index.cjs results.json demo.html')
    if (path.resolve(input) === path.resolve(output) || !/\.html?$/i.test(output))
      throw Error('Choose a separate HTML file for the report')
    if (fs.existsSync(output) && !fs.lstatSync(output).isFile())
      throw Error('Output must be a regular file')
    const report = JSON.parse(fs.readFileSync(input, 'utf8'))
    fs.writeFileSync(output, render(report), 'utf8')
    console.log('Wrote', output)
  } catch (error) {
    console.error('Report generation failed.', error.message)
    process.exitCode = 2
  }
}
