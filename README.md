# <img src="docs/icon.svg" width="42" alt=""> Ouroboros · Rattle Time Machine

**Five AI refactors passed every public test. We found zero differences in 33,886 comparisons per run.**

Then we tried two deliberate edits. Both passed the same tests. One dropped a row of pixels. The other moved the dots in a dither pattern. Ouroboros shows the first input that exposes each change, the two outputs and a command to replay it.

**[Explore the five runs ↗](https://machatter1.github.io/rattle-time-machine/)** &nbsp;·&nbsp; [See the missing row](https://machatter1.github.io/rattle-time-machine/demo.html#resize-floor/resize) &nbsp;·&nbsp; [Inspect changed pixels](https://machatter1.github.io/rattle-time-machine/demo.html#dither-transpose/async)

[![A comparison of five independent refactors, followed by a deliberate resize edit and changes to individual pixel values](docs/demo.gif)](https://machatter1.github.io/rattle-time-machine/)

### What did Rattle actually prove?

[Explore the missing row ↗](https://machatter1.github.io/rattle-time-machine/resize-proof/) · [Read the native proof](resize-proof/README.md) · [Replay the frozen experiment](#reproduce-the-study)

A 2 × 1 image resized to width 3 needs a height of 1.5. The original rounds up to two rows. Our deliberate edit rounds down to one. Both pass the public tests.

After the experiment, we wrote a [native Rattle function](resize-proof/src/lib.rt) for this decision. Rattle checked the nearest-row rule, upward ties and one-row minimum for all positive 16-bit input dimensions. Changing the implementation to round down failed two proof obligations.

We then compared the compiled function with JavaScript on all 4,096 combinations of source width, source height and requested width from 1 through 16. The original and all five refactors agreed on every height. The intentional edit lost a row in 1,291 cases. This follow-up overlaps the original suite. Its counts are separate and the proof covers only the native arithmetic.

## Compare your own code

Ouroboros is a differential testing CLI for deterministic JavaScript. It calls the original and the revision in separate Node processes and compares what they return or throw. The default domain is every integer from 0 to 255. Supply a suite to check frames, packets, records or asynchronous functions.

Use Node.js 24 or newer. The CLI has zero runtime dependencies. Running the examples requires no Rattle installation or AI service. **Only run code you trust.** The workers have your user permissions.

```sh
git clone https://github.com/MacHatter1/rattle-time-machine.git
cd rattle-time-machine
node bin/time-machine.cjs examples/before.cjs examples/after.cjs --html report.html
```

Open `report.html`. The original limiter caps volume at 96. The revision caps it at 95. They agree on inputs 0 through 95. The next input exposes the change.

```text
integers · 256/256 checked · 160 different · 0 inconclusive
  First difference · integers:96
  Input   96
  Before  96
  After   95
```

```sh
node bin/time-machine.cjs examples/before.cjs examples/after.cjs --replay integers:96
node bin/time-machine.cjs examples/before.cjs examples/equivalent.cjs --min -50 --max 500
```

The mismatch examples exit with code 1. Full agreement on the checked inputs exits with 0. An inconclusive result without a confirmed difference, or an invocation error, exits with 2. A confirmed difference can coexist with unresolved cases. Inspect those counts before making a release decision.

Use `--export name` for a named function, `--json -` for pipelines or `--suite examples/suite.cjs` for custom inputs. [Read the guide to suites and limits](examples/README.md).

## The five-run experiment

Each agent independently refactored the image processor from [Sunbeam](https://github.com/MacHatter1/rattle-image). The task was to bring the effect rules together while preserving the public API, image bytes, validation and asynchronous use. Each run changed only `lib/index.js`.

All five used **the same model**, `gpt-6.3-astra`, with persistent reasoning effort. Each received the [same task](experiment/prompt.md), the [same brief](experiment/agent-brief.txt) and a fresh copy of the [original](experiment/original). The instructions allowed six minutes and 20 tool calls. The agents worked in separate conversations and directories on one machine. We retained every submission. [Commit 0f6619d](https://github.com/MacHatter1/rattle-time-machine/commit/0f6619d7cee0ac4ba2b8869d89a6a0372370aab2) pinned the study plan, cases, native fixtures and controls locally before the first run.

| Attempt | Patch | Public tests | Held-out differences | Unresolved |
| --- | --- | ---: | ---: | ---: |
| [Run 01](experiment/runs/01) | [85 additions, 101 deletions](experiment/runs/01/change.patch) | [12/12](experiment/runs/01/public.tap) | 0 / 33,886 | 0 |
| [Run 02](experiment/runs/02) | [102 additions, 116 deletions](experiment/runs/02/change.patch) | [12/12](experiment/runs/02/public.tap) | 0 / 33,886 | 0 |
| [Run 03](experiment/runs/03) | [91 additions, 107 deletions](experiment/runs/03/change.patch) | [12/12](experiment/runs/03/public.tap) | 0 / 33,886 | 0 |
| [Run 04](experiment/runs/04) | [91 additions, 96 deletions](experiment/runs/04/change.patch) | [12/12](experiment/runs/04/public.tap) | 0 / 33,886 | 0 |
| [Run 05](experiment/runs/05) | [75 additions, 82 deletions](experiment/runs/05/change.patch) | [12/12](experiment/runs/05/public.tap) | 0 / 33,886 | 0 |

The five implementations all used an ordered list of effect rules. Their patches differ, but the approaches are closely related. These results describe one task and one model configuration. They cannot establish general equivalence, rank models or estimate a failure rate.

### What the controls caught

The controls are deliberate checks of the method. They are excluded from the five agent results.

| Control | Public tests | Changed cases | What to inspect |
| --- | ---: | ---: | --- |
| Original against itself | 12/12 | 0 | [Repeatability](https://machatter1.github.io/rattle-time-machine/demo.html#identity/strength) |
| Round inferred height down | 12/12 | 186 | [A 2 × 1 crop becomes 3 × 1 instead of 3 × 2](https://machatter1.github.io/rattle-time-machine/demo.html#resize-floor/resize) |
| Transpose the dither tile | 12/12 | 54 | [A different target color with identical output at zero strength](https://machatter1.github.io/rattle-time-machine/demo.html#dither-transpose/trace) |

Try [the transparent pixel](https://machatter1.github.io/rattle-time-machine/demo.html#dither-transpose/rattle). Toggle **Show transparency**. The RGB bytes changed underneath an alpha of zero. Whether that matters depends on the API. This one explicitly preserves RGB data in transparent pixels.

### What was checked

- **Exhaustive within eight declared domains** · 33,250 cases per run, including every strength in a fixed color sweep and every crop of a 4 × 3 view at 25 sizes.
- **Sampled** · 636 cases per run, including 512 seeded frames, 84 validation recipes and 40 Rattle fixture inputs. The independent generators were withheld. Some scalar values and validation shapes also occur in public tests.
- **Secondary check** · All five runs also matched the original's error wording across the 84 validation recipes.
- **Native reference** · The original matched all 568 output pixels from 40 independently encoded frames through the compiled Rattle pipeline. Rattle checked [eleven kernel contracts](experiment/original/kernels/src/lib.rt). The comparison of the JavaScript revisions is empirical. See [the native build and its scope](https://github.com/MacHatter1/rattle-image/blob/main/docs/verification.md).

Each side runs in two fresh processes. A second pass repeats calls with fresh inputs. Timeouts, unsupported observations and unstable results are reported as unresolved. A first difference is minimal only within a fully checked, ordered domain. On samples it is simply the first one seen. A change can be intentional.

## Reproduce the study

```sh
npm test
npm run reproduce
```

With Node and Git installed, the second command checks the [pinned inputs](experiment/freeze.json), applies every raw patch to a clean copy, verifies the saved source and public test counts, reruns all five comparisons and three controls, then checks the [JSON](experiment/results.json) and [offline HTML](demo.html) byte for byte. It replays saved code without asking a model to regenerate it.

[Study protocol](experiment/protocol.md) · [Full domains and replay instructions](experiment/README.md) · [Baseline TAP](experiment/original.tap) · [Capture native fixtures](experiment/reference/capture.cjs)

For browser development, run `npm ci --ignore-scripts`, `npx playwright install chromium` and `npm run test:browser`. CI also exercises Firefox and WebKit.

Independent community project under the [MIT license](LICENSE). The bundled image processor retains its [original license](experiment/original/LICENSE).

---

[Three-step tour](https://machatter1.github.io/rattle-arcade/guide/#time-machine/1) · [Rattle Field Guide](https://machatter1.github.io/rattle-arcade/guide/) · [Related project · Sunbeam (Rattle Image)](https://github.com/MacHatter1/rattle-image)
