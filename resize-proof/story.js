'use strict'

const $ = id => document.getElementById(id)
const axes = ['width', 'height', 'target']
const examples = {tie: [2, 1, 3], masked: [2, 1, 1], fit: [2, 1, 4]}
const SVG = 'http://www.w3.org/2000/svg'
const data = globalThis.HEIGHT_RECORDS
const at = (w, h, t) => (w - 1) * 256 + (h - 1) * 16 + t - 1
const counts = n => n + (n === 1 ? ' row' : ' rows')

function readAddress() {
  const value = location.hash.slice(1).split('/').map(Number)
  return value.length === 3 && value.every(n => Number.isInteger(n) && n >= 1 && n <= 16)
    ? value : examples.tie
}

// These are dimension diagrams. Use one common scale and mark any absent row
// with a hatched outline. Never infer output length from the drawn shape.
function plot(id, width, height, full) {
  const svg = $(id)
  const scale = Math.min(55, 260 / width, 127 / full)
  svg.replaceChildren()
  svg.setAttribute('viewBox', '0 0 ' + width + ' ' + full)
  svg.setAttribute('width', width * scale)
  svg.setAttribute('height', full * scale)
  svg.setAttribute('aria-label', (id === 'original' ? 'Original' : 'Edited') +
    ' output, width ' + width + ', ' + counts(height) + (full > height ? ', last row absent' : ''))
  function shape(kind, attributes) {
    const el = document.createElementNS(SVG, kind)
    for (const [key, value] of Object.entries(attributes)) el.setAttribute(key, value)
    svg.append(el)
  }
  shape('rect', {width, height, fill: id === 'original' ? '#177c66' : '#53605a'})
  if (height < full) {
    shape('rect', {y: height, width, height: 1, fill:'#ffe4d7'})
    for (let x = 0; x < width; x++) {
      shape('path', {d: 'M' + x + ' ' + full + 'l1 -1', 'stroke-width': 0.075, stroke: '#ca4e25'})
    }
  }
  if (scale >= 3) {
    const stroke = Math.min(0.14, 1.5 / scale)
    let grid = ''
    for (let x = 1; x < width; x++) grid += 'M' + x + ' 0V' + full
    for (let y = 1; y < full; y++) grid += 'M0 ' + y + 'H' + width
    shape('path', {d:grid, stroke:'#fffefa', 'stroke-width':stroke})
  }
  $(id + '-size').textContent = width + ' × ' + height
}

function draw(writeAddress = true) {
  const [w, h, t] = axes.map(id => {
    const value = Number($(id).value)
    $(id + '-number').value = value
    return value
  })
  const index = at(w, h, t)
  const native = data.native[index]
  const edit = data.floor[index]
  const ideal = h * t / w
  const lost = native !== edit
  const tie = 2 * (h * t % w) === w
  const exact = Number.isInteger(ideal)
  const display = (ideal * 1000) % 1 === 0 ? String(ideal) : (h * t) + '/' + w
  $('decision').textContent = 'Ideal height = ' + display
  $('badge').textContent = lost ? 'One row shorter' : 'Same height'
  $('badge').classList.toggle('lost', lost)
  plot('original', t, native, native)
  plot('changed', t, edit, native)
  const lead = h + ' × ' + t + ' ÷ ' + w + ' = ' + display + '. '
  const reason = ideal < 1 ?
    (ideal >= 0.5 ? 'Rounding gives 1 and flooring gives 0. The one-row minimum hides the difference.' :
      'Both rules give 0 before the one-row minimum raises the result to 1.') :
    tie ? 'The height falls halfway between two integers. The original rounds up to ' + native + '. The edit drops the last row.' :
    exact ? 'The height is already a whole number. Both versions return ' + counts(native) + '.' :
    lost ? 'The nearest whole height is ' + native + '. Rounding down gives ' + edit + ', losing one row.' :
    'The nearest integer is also the lower one. Both versions return ' + counts(native) + '.'
  $('reason').textContent = lead + reason
  // Compare integers, avoiding loss of precision in the displayed inequality.
  const satisfies = r => 2 * h * t < 2 * w * r + w
  const clause = r => display + ' < ' + (r + 0.5) + (satisfies(r) ? '   ✓' : '   ×')
  $('relation').textContent = 'Original  ' + clause(native) + '\nEdit      ' + clause(edit)
  $('clause').textContent = 'One clause requires the ideal height to be less than the returned height plus ½. ' +
    (lost ? 'The edited result violates that strict bound here.' : 'Both results meet that bound for this input.')
  let changes = 0
  for (let i = 1; i <= 16; i++) {
    const j = at(w, h, i)
    const changed = data.native[j] !== data.floor[j]
    if (changed) changes++
    const button = $('choices').children[i - 1]
    button.setAttribute('aria-pressed', i === t)
    button.setAttribute('aria-label', i + ' pixels wide, ' + (changed ? 'one row shorter' : 'same height'))
    button.classList.toggle('lost', changed)
    button.title = 'Width ' + i + ' · original ' + counts(data.native[j]) + ' · edit ' + counts(data.floor[j])
  }
  $('width-count').textContent = changes + ' of 16 widths lose a row for this source'
  for (const [key, values] of Object.entries(examples)) {
    $(key).setAttribute('aria-pressed', values.join('/') === [w, h, t].join('/'))
  }
  if (writeAddress) {
    try { history.replaceState(null, '', '#' + [w, h, t].join('/')) } catch {}
  }
}

function use(values, change = true) {
  axes.forEach((name, i) => { $(name).value = values[i] })
  draw(change)
}
for (const [key, values] of Object.entries(examples)) $(key).onclick = () => use(values)
for (const id of axes) $(id).oninput = () => draw()
for (let i = 1; i <= 16; i++) {
  const button = document.createElement('button')
  button.textContent = i
  button.onclick = () => { $('target').value = i; draw() }
  $('choices').append(button)
}
window.addEventListener('hashchange', () => use(readAddress(), false))
use(readAddress(), false)
