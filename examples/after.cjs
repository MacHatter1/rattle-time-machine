'use strict'

// Deliberate refactor error. The first disagreement occurs at 96.
module.exports = function limiter(volume) {
  return volume >= 96 ? 95 : volume
}
