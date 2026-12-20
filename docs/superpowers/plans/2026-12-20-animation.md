# PixelFoundry Animation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Preserve timing, name clips and compare variations before exporting.

**Architecture:** Keep browser interaction in `js/app.js`. Test metadata, time calculations and variation planning as pure functions in existing JS modules.

**Tech Stack:** Node >=20.11, ES modules, Canvas, Web Workers. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-20-animation-design.md`

## Global Constraints

English and Portuguese via `js/i18n.js`. Keep project v1, existing CLI flags and outputs for untagged, fixed-rate callers. Work locally.

## Review Focus

- A delayed tick must respect a long second frame.
- An explicit 10 ms delay encodes as 20 ms in GIF.
- High CLI fps must still reach 240.
- Invalid ranges must block download, and blank input must keep the original tags.
- A stale preview must never replace a newer selection.

### Task 1: Timing

- [ ] Add cases to `tools/test-playback.mjs` and `tools/test-atlas.mjs`. For `[60,250,null]` at 10 fps, assert `index === 1` and `elapsed === 120` after 180 ms, `duration === 410` per cycle and `durations === [60,250,100]` in the atlas. Cover 10 ms GIF rounding and 240 fps.
- [ ] Run both with `node` and confirm the missing behavior.
- [ ] Implement `advanceTimedPlayback(frames,index,elapsed,fps,loop)` in `js/playback.js`, `animationDurationMs(frames,fps,gif)` in `js/frames.js`, share rounding with `js/gif.js` and update `js/atlas.js`, `js/app.js` and the translations. Consume one frame at a time, keeping leftover time.
- [ ] Run both scripts to green. Record the local change.

### Task 2: Animation ranges

- [ ] In `tools/test-atlas.mjs` assert `Idle: 1-2` becomes `{name:'Idle',from:0,to:1,direction:'forward'}` and check duplicates, blanks, invalid limits and legacy tags. Run `node tools/test-atlas.mjs` to see the new case fail.
- [ ] Add `parseAnimationRanges(text,count)` and optional `tags` to `js/atlas.js`. Wire validated input into `js/app.js`, `styles.css`, `js/i18n.js` and the three metadata formats.
- [ ] Re-run the atlas tests to green and record the change.

### Task 3: Variation gallery

- [ ] In `tools/test-variations.mjs`, assert two scales and two counts yield two previews and four files. Run `node tools/test-variations.mjs` to see the new case fail.
- [ ] Add `previewGroups(plan)` in `js/variations.js`, render one canvas per group via `convertOn` in `js/app.js`, cancel stale work and reuse the same source for ZIP. Update `styles.css`, `js/i18n.js` and `README.md`.
- [ ] Verify the preview count, changing selections and closing the dialog in the browser. Run `npm test` and `git diff --check` to green; record the final local change.
