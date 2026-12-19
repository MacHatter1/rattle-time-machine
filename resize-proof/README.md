# A proof for the missing row

**[Try every width ↗](https://machatter1.github.io/rattle-time-machine/resize-proof/)** · [Read the contract](src/lib.rt) · [Replay the five runs](../README.md#the-five-run-experiment)

A **2 × 1** crop resized to width **3** has ideal height **1.5**. The [original](../experiment/original/lib/index.js) rounds to two rows. The [deliberate edit](../experiment/controls/resize-floor.cjs) rounds down to one. Both passed the 12 public tests. [Inspect the two outputs](https://machatter1.github.io/rattle-time-machine/demo.html#resize-floor/resize).

This follow-up isolates that one arithmetic decision. We wrote it **after** the [five-run experiment](../experiment/protocol.md). It does not change the original results or supply evidence of an agent mistake.

## What Rattle checked

The [native function](src/lib.rt) takes a source width, a source height and a target width, each an integer from 1 to 65,535. Let `x = height × target / width` be the exact fractional height and `r` the returned number of rows. Its contract requires all of the following.

| Rule | Why it matters |
| --- | --- |
| `r = max(1, floor((2 × height × target + width) / (2 × width)))` | Gives the exact result using integer arithmetic. |
| `r ≥ 1` | A resized image cannot disappear. |
| `x < r + ½` | The strict bound rules out rounding a half down. |
| If `r > 1`, then `r − ½ ≤ x` | The other bound allows ties to round up. Clamping to one row can exceed the usual half-row error. |

The source clears denominators in the last two clauses. Try `x = 1.5` and `r = 1`. The strict bound would say `1.5 < 1.5`, which is false.

The proof-enabled build of `//:resize` checked those statements, termination and freedom from panics for every input satisfying the precondition. The proof covers arithmetic before the application's dimension and pixel limits. It excludes JavaScript, file decoding, image contents, output size checks and surrounding I/O. Rattle is a research preview with an [explicit trust model](https://github.com/anthropics/rattle/blob/3237c1496bb7566637d2bacf51c67d8c984d4e56/rattle/docs/THREAT_MODEL.md).

## What the JavaScript comparison found

We ran the compiled Rattle function over every combination of source width, source height and requested width from 1 through 16. We asked each saved JavaScript `plan` function for the dimensions of an uncropped image with only its output width specified.

| Implementation | Different heights | Of those, exact half-row ties |
| --- | ---: | ---: |
| Original | 0 / 4,096 | 0 |
| Five saved refactors, each | 0 / 4,096 | 0 |
| Deliberate floor edit | 1,291 / 4,096 | 304 |

Every changed height lost exactly one row. Of 324 half-row ties, 20 had an ideal height of 0.5. The one-row minimum hid the change on all 20.

These checks cover one bounded set of planned dimensions. They overlap the original suite. Keep the counts separate. They cannot establish general equivalence of the JavaScript functions.

## Reproduce the comparison

Use Node 24 or newer and a trusted Rattle toolchain on x86-64 Linux. The [toolchain setup](https://github.com/MacHatter1/rattle-image/blob/main/docs/verification.md#reproduce-the-build) uses Bazel 9.3.1 and [Rattle at 3237c14](https://github.com/anthropics/rattle/tree/3237c1496bb7566637d2bacf51c67d8c984d4e56). Set `RATTLE_HOME` to the directory containing `rattle/MODULE.bazel`. From the repository root, run the following commands in a trusted checkout.

```sh
cd resize-proof
bazel build --override_module="rattle=$RATTLE_HOME/rattle" //:resize //emit:heights
node check.cjs --check
```

The [emitter](emit/src/main.rt) writes one line per case with the three input integers and resulting height. The [checker](check.cjs) independently tries every possible row count from 1 to 256, chooses the nearest and favors the larger on a tie. It validates the entire table before comparing the seven JavaScript implementations.

To transfer the table to another machine, run `bazel-bin/emit/heights > heights.txt` and replay it with `node check.cjs heights.txt` in this folder. Our 39,935-byte capture had SHA-256 `b365d1177c3826fbd7145e923662ae657ac1f26e7426d3c3507bab8477d85f57`. A file alone cannot authenticate the build that produced it.

## Inspect the recording

Open [index.html](index.html) offline. The demo reads [recording.js](recording.js), which contains the recorded native heights, the floor edit's heights and the names of the implementations that matched the native column exactly. The grid illustrates dimensions. See the [original report](../demo.html#resize-floor/resize) for the observed pixel bytes.

The `--check` option validates the recording against a new native execution. `node check.cjs --export` regenerates it after validating the inputs, results and control counts. With a transferred capture use `node check.cjs heights.txt --check`.

## Challenge the proof

In a disposable copy, change one expression in [src/lib.rt](src/lib.rt) and leave the contracts untouched.

```diff
-    let nearest = (twice + w) / (2 * w);
+    let nearest = twice / (2 * w);
```

Rebuild with `bazel build --override_module="rattle=$RATTLE_HOME/rattle" //:resize`. Rattle rejected the edited native implementation at the [return on line 17](src/lib.rt#L17). The failed obligations were `returns-clause-exact` and `returns-clause-upper`. An installation error, timeout or syntax error would be inconclusive. The 2 × 1 example above shows independently why the edit violates the specification.
