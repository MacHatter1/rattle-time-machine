# Image engine

This is the self-contained engine from Rattle Image. Use Node.js 24 and run `node --test test/core.test.js`. No installation is necessary.

- `lib/index.js` exports the API in CommonJS and as `RattleImage` in a browser. The types are in `lib/index.d.ts`.
- `test/core.test.js` tests the engine, binary frame encoding and the source inspector.
- `kernels/` and `native/` contain the Rattle implementation. The browser and unit tests run without the Rattle compiler.

An image is row-major, straight-alpha RGBA. Crop before sampling. A caller can request just one output dimension, or both. Keep RGB data for transparent pixels. The inspector returns intermediate values as well as the final output. See the source and types for the supported effects and option ranges.
