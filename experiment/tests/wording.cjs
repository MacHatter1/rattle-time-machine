'use strict'

// Preserve the exact order and adapter of the frozen message pass. The engine
// saves one witness per group, so singleton groups let us inspect every change
// without inferring message changes by subtracting aggregate mismatch counts.
const [validation] = require('./messages.cjs').suites
const suites = Array.from(validation.cases(), (recipe, i) => ({
  ...validation,
  id:'wording-' + i,
  count:1,
  *cases() { yield structuredClone(recipe) },
}))

module.exports = {suites}
