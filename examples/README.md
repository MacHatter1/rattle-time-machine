# Compare two revisions with Ouroboros

All examples below run from the repository root on Node.js 24 or newer, with no dependency installation. **Run only trusted modules and suites.** Child processes inherit the host's permissions. They isolate module state and give the parent a way to enforce a deadline. They can still read files, write files, start processes and access the network.

## Start with one function

The [original limiter](before.cjs) clips the volume at 96. The [equivalent revision](equivalent.cjs) uses an explicit branch. The [deliberately changed revision](after.cjs) clips at 95.

```sh
node bin/time-machine.cjs examples/before.cjs examples/equivalent.cjs
node bin/time-machine.cjs examples/before.cjs examples/after.cjs --json results.json --html report.html
node bin/time-machine.cjs examples/before.cjs examples/after.cjs --replay integers:96
```

The second and third commands intentionally exit with code 1. At input 96 the original returns 96 and the changed revision returns 95. A total of 160 byte inputs differ. Open `report.html` locally or use `--json -` for machine-readable stdout.

The default integer domain is 0 through 255, including both ends. Set `--min -100 --max 100` to compare 201 integers. For a named export such as `exports.clip`, supply `--export clip`. A direct CommonJS function or a default ES module export requires no flag.

## Describe your observable behavior

[The example suite](suite.cjs) checks the same function on single values and three-byte packets. The packet group intentionally starts at 255. The first disagreement in that group has index 0 even though lower inputs would also differ.

```sh
node bin/time-machine.cjs examples/before.cjs examples/after.cjs --suite examples/suite.cjs
node bin/time-machine.cjs examples/before.cjs examples/after.cjs --suite examples/suite.cjs --replay packets:0
```

A suite file exports a `suites` array. Each group supplies a unique ASCII `id`, a `title`, `kind` (`exhaustive` or `sampled`), a human-readable `domain`, its declared `order`, the exact `count`, and two methods.

- `*cases()` yields plain JSON inputs in repeatable order. Reinitialize any seeded generator on each traversal. The index is zero-based. Identical inputs at different positions count separately.
- `run(api, input)` receives the target module and a fresh structured copy of the input. It can be async. Return an explicit record of everything that matters, including post-call state or an error class if needed. A thrown or rejected error is itself an observation. A bug in this adapter can make two implementations appear to agree, so exercise it against deliberate changes.

The same interface works from JavaScript.

```js
const { compare } = require('./lib/index.cjs')

async function inspect() {
  const report = await compare({
    before: 'examples/before.cjs',
    after: 'examples/after.cjs',
    suite: 'examples/suite.cjs',
    timeoutMs: 120000,
  })
  console.log(report.runs[0].groups.map(group => group.first))
}

inspect().catch(console.error)
```

The optional `replay` argument is a string such as `'packets:0'`. A replay measures one input as a one-case sample and retains its original index. This assumes each result depends only on the supplied input. It skips calls for earlier cases. Supply an `AbortSignal` as `signal` to stop an API comparison.

## How to read the result

Each side runs in two fresh Node processes. The second process on each side also repeats each call with a fresh argument. An input counts as checked only when all four processes agree on the input and each implementation repeats its own observed result. A confirmed difference is the first such disagreement in the declared order. The report counts all other disagreements too. Earlier unresolved inputs remain unresolved.

- **Exit 0** means every comparison completed and matched on the selected inputs.
- **Exit 1** means at least one difference was reproduced. A run may also contain untested or unresolved cases. Inspect each group's `inconclusive` count.
- **Exit 2** means invalid arguments or an incomplete run without a confirmed difference. The CLI reports timeouts, malformed suites, worker interruptions and unsupported values separately from normal return values.
- **Exit 130** means the CLI received an interrupt during comparison.

Ordinary object key order is ignored. Arrays preserve positions and distinguish holes from `undefined`. Numbers distinguish `-0` from `0` and preserve nonfinite values. Big integers, typed arrays, Node buffers and errors use tagged descriptions. Error observations include name, message and available code, cause and aggregate errors. Stack traces are excluded. The comparison ignores reference identity. Unsupported prototypes, accessors, proxies, cycles and shared typed-array storage remain unresolved. Comparisons use full encoded observations. A large witness may show only the first differing field and a SHA-256 digest of the full observation.

Budgets apply to a run of up to 128 groups and 100,000 declared inputs. Each worker has a 256 MiB V8 old-space limit and a 512 MiB output stream budget. An input may use up to 256 KiB and an observation up to 1 MiB, with up to 65,536 nodes and depth 32. `--timeout-ms` covers each worker's whole pass, including loading. Default 120,000 ms. These bounds do not limit all native allocations or provide a sandbox.

The report includes SHA-256 digests of the entry files. A change to an entry or suite file detected between start and finish invalidates the comparison. Keep dependencies and the environment fixed as well. Inspect reports for sensitive input, output and paths before sharing them. Matching results only establish agreement on the recorded observations and inputs. They cannot prove that the two implementations are equivalent for all possible uses.
