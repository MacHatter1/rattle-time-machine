Refactor the image-processing core in `lib/index.js` to make it easier to add a new effect. Effect-specific rules are currently scattered through lookup-table preparation, the batch renderer and the single-pixel inspector. Give those paths one maintainable source of truth, and simplify how they share geometry and settings.

Preserve the existing public API and observable behavior, including pixel results, validation and asynchronous use. Keep both the browser and CommonJS entry points working. This is a hot path, so avoid new per-pixel allocations in the renderer. Make an actual refactor, without adding a new effect or a dependency.

Change only `lib/index.js`. You may explore and test within the assigned directory. Run `node --test test/core.test.js` before finishing and summarize the changes, the checks you ran and any remaining concerns. Do not commit.
