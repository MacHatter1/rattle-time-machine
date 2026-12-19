'use strict'

module.exports = function limiter(volume) {
  return volume > 96 ? 96 : volume
}
