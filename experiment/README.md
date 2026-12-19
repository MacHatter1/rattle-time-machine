# Ouroboros image refactor study

Can a refactor pass all twelve existing tests and still change a pixel, a trace or a validation result? The [study plan](protocol.md) fixes the question, the [prompt](prompt.md) fixes the task, and the [manifest](freeze.json) pins the files used to evaluate it. Read the [offline report](../demo.html) for the recorded outcomes.

Five independent runs of `gpt-6.3-astra` at persistent effort received the same instructions. All passed the 12 public tests. We found zero primary differences and zero unresolved cases across 33,886 comparisons per run. The original and all five submissions also agreed on validation wording. [Inspect every patch and TAP log](runs) or [open the interactive results](https://machatter1.github.io/rattle-time-machine/).

## Reproduce a difference in seconds

From the repository root, use Node 24 or later. Run only trusted code. The comparison executes both implementations with your user permissions.

```sh
node bin/time-machine.cjs experiment/original/lib/index.js experiment/controls/resize-floor.cjs --suite experiment/suite.cjs --replay resize:83
```

A 2×1 crop resized to width 3 gives an inferred height of 1.5. The original rounds to 2. A one-line control edit floors it to 1. Both versions pass the twelve public tests. The comparison command exits with status 1 for this expected difference.

## Run the study

```sh
# Apply each saved patch and verify both the public suite and the archived report.
npm run reproduce

# Check the original against the saved native bytes.
node experiment/tests/reference.cjs

# Validate the frozen files, input order, adapters, controls and replays.
node --test experiment/tests/*.test.cjs

# Compare only the three controls, without reading agent submissions or writing a report.
node experiment/study.cjs --controls-only

# Re-evaluate the five saved implementations and three controls.
node experiment/study.cjs
```

The full command rewrites `experiment/results.json` and `demo.html`. Use `--dry-run` for a summary, or specify `--json NEWFILE` and/or `--html NEWFILE` to save separate copies. A completed study can contain deliberate differences and unresolved comparisons. Check the results in each row. An invocation error exits with status 2.

The study checks all hashes in `freeze.json` before and after evaluation. The manifest itself has SHA-256 `0acb9e32eb55f2bc3995e1a3519ef76b3c85a65c2d23a99d8fd3c5fc88bdda8c`. Keep LF line endings. The runner reads each saved implementation, patch and public test summary. It reruns the held-out comparisons. The agent rows retain the recorded public results from the independent test runs. Control rows rerun the public tests in new temporary copies.

To recheck any submission's public tests, copy `experiment/original` to a fresh directory. Replace only `lib/index.js` in that copy with the corresponding saved file under `experiment/runs/01` through `05`. Run `node --test test/core.test.js` in the copy and compare the counts with the recorded `public.tap`. Replaying saved source requires no model access.

## What counts

The unit of the study is a coding attempt. Its primary outcome requires both a pass on all twelve public tests and at least one repeatable difference on the held-out comparison. Multiple changed bytes or repeated observations on one input do not count as multiple attempts. A changed result merits investigation against the task. The original could also contain a defect.

Each side runs in two fresh processes. One process per side repeats each call on a fresh input. Inconsistent observations, unsupported values and incomplete checks remain unresolved. A run can have confirmed differences alongside unresolved inputs. The report preserves the first observed difference per group in the declared order and a replay command with a zero-based index. Only an exhaustive group with all prior inputs checked supports a minimum in that order. An isolated replay starts fresh and can miss dependencies on earlier calls.

[The adapter](suite.cjs) invokes `plan`, `transform`, `trace`, `transformAsync` and `histogram`. Depending on the group it checks dimensions, every output byte, typed-array kind, full trace records, histogram bins, public exports and settings, source or options mutation, and output sharing the source buffer. It distinguishes return, throw, resolve and reject. The primary comparison checks error class and name.

[The secondary pass](tests/messages.cjs) adds exact error messages on the 84 validation recipes. [Singleton groups](tests/wording.cjs) retain a witness for every change in the same order. A change counts as wording only if the two error observations match after removing `error.message`. The JSON records counts and examples under each run's `wording` field. Its `validationIndex` is the original recipe index. This separate pass does not affect primary status.

## Where the 33,886 inputs come from

The first eight groups enumerate 33,250 cases across the stated axes. The final three sample 636. A recipe can exercise more than one method.

| Group | Cases | Inputs |
| --- | ---: | --- |
| Strength rounding | 25,856 | 256 asymmetric single pixels × 101 integer strengths, fixed duotone palette and brightness |
| Resize ties | 1,458 | Either axis requested, crop width and height 1–9, requested size 1–9, compare plan and pixels |
| Alpha and filters | 2,048 | Eight effects × 256 alpha levels, fixed four-pixel strip |
| Thresholds | 1,532 | Two effects, every cutoff and each in-range neighbor including the cutoff itself |
| Crop projection | 1,500 | All 60 rectangles of a 4×3 view × 25 explicit sizes |
| Pixel tracing | 576 | Eight effects × three strengths × every position in a 6×4 output |
| Histograms | 256 | Primary-color strips at every channel level |
| Async transforms | 24 | Eight effects × omitted, active or pre-aborted signal on one frame |
| Plan validation | 84 | Selected API, input, option, trace and rejection cases |
| Seeded frames | 512 | Mixed frames and settings from seed `0x1decaf` |
| Rattle fixtures | 40 | Eight effects × five strengths, with varying crops and sizes |

The coding agents received [the existing tests](original/test/core.test.js). The independent generators, recipes and native outputs were withheld. Both sets use byte values 0–255, the same effect names and several invalid request shapes. For example, the public strength test uses an inverted grayscale ramp. The held-out sweep combines asymmetric RGB values, a colored duotone palette and a brightness offset. Public tests check several large frames and mid-operation cancellation. The small held-out async group covers three initial signal states. No claim of disjoint scalar values, exhaustive JavaScript behavior or all async schedules follows from these counts.

## Native cross-check

[The capture program](reference/capture.cjs) encodes RI01 frames independently and stores the [raw RGBA results](reference/fixtures.json) from the compiled Rattle program. The original JavaScript implementation must match all 568 output pixels across 40 frames before the study continues. The caller supplies the dimensions. The `rattle` group then compares the two JavaScript implementations on those same inputs. These checks do not prove the JavaScript implementations equivalent or extend the native kernel contracts to the whole pipeline.

To repeat capture with a trusted build, run `node experiment/reference/capture.cjs /path/to/image_pipe --check`. A different executable hash is reported separately from byte mismatches.

## Calibration

The [control generator](controls/index.cjs) checks the exact source of each deliberate edit. All three controls pass 12/12 public tests. They are excluded from the coding-attempt count.

| Control | Primary differences | First observed difference |
| --- | ---: | --- |
| Original against itself | 0 | None in 33,886 comparisons |
| Round inferred height down | 186 | `resize:83` changes both the plan and the returned dimensions |
| Transpose the Bayer tile | 54 | `trace:507` changes the target color with strength zero, while the final pixel stays the same |

The transposed tile preserves the number of highlights on a uniform 4×4 input while moving their positions. Its differences span 12 trace, 2 async, 37 seeded and 3 Rattle-fixture inputs. For a changed output frame, replay `rattle:37` against `experiment/controls/dither-transpose.cjs`.

These comparisons cover one task, one model configuration and selected observable behavior. They do not measure maintainability, throughput, memory usage, browser rendering or general failure rates.
