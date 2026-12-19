'use strict'

// The same function measured directly and as the middle sample of a packet.
// Suite authors decide what constitutes an observable result.
module.exports.suites = [
  {
    id:'volume', title:'All byte volumes', kind:'exhaustive', count:256,
    domain:'Every integer from 0 through 255',
    order:'Ascending volume',
    *cases() {
      for (let volume = 0; volume < 256; volume++) yield { volume }
    },
    run(limit, { volume }) { return limit(volume) }
  },
  {
    id:'packets', title:'Short audio packets', kind:'sampled', count:6,
    domain:'Six ordered three-byte packets around the ceiling and extremes',
    order:'Middle sample 255, 0, 95, 97, 96, 1',
    *cases() {
      for (const x of [255, 0, 95, 97, 96, 1]) yield [4, x, 5]
    },
    async run(limit, input) {
      const values = await Promise.all(input.map(x => limit(x)))
      return { samples:new Uint8Array(values), peak:Math.max(...values) }
    }
  }
]
