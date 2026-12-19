'use strict'

// Only loud samples should be clipped.
module.exports = function limiter(volume) {
  return Math.min(volume, 96)
}
