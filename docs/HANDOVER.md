# HANDOVER — Music Trainer (for the next agent/dev)

Written 2026-07-06 by Fable (Claude), mid-build, for Codex or any successor to pick up
seamlessly. Read this + `docs/musicality-spec.md` before touching code.

## What this is

A web app that turns songs (MIDI, and experimentally raw audio) into guided piano
play-along lessons: falling-notes display, hand/finger placement on an on-screen piano,
practice mode (waits for you), scored Test mode (grades accuracy + timing), tempo
control, bar looping. Keyboard first; guitar later via the same engine. Owner: Dotun
(beginner-friendly product bar, wants real reasoning not roadblocks, ask-before-assume).

## Non-negotiables (from the owner's brief)

1. **Musical logic is never guessed.** Every musical/scoring decision comes from
   `docs/musicality-spec.md` (produced by a music-domain expert consultation).
   If you need a new musical decision, run a fresh expert consultation (subagent
   prompt pattern: "you are musicality-advisor, reasoned specs, no code") and
   UPDATE THE SPEC DOC first, then implement citing the section.
2. **Reference / Performance / Score stay strictly separated** (spec §0).
3. Timing tolerances live in **musical time (beats), never fixed ms** (spec §1.4, §4).
4. MIDI upload is the first-class bring-your-own-song path; audio upload is
   **experimental and labeled as such** in the UI.
5. Ship smallest working loop, then extend. Don't over-engineer for guitar yet, but
   keep the engine instrument-agnostic (it already is: `src/lib/engine/` has zero
   piano-UI knowledge).

## Stack (researched July 2026, don't churn it)

SvelteKit + TypeScript + Vite 8 (Rolldown) · Svelte 5 runes · custom Canvas rendering
(no UI lib for piano/highway) · `midi-file` (parsing; @tonejs/midi is unmaintained,
avoided) · `webmidi` (input) · Tone.js (synth playback) · `@spotify/basic-pitch`
(audio→notes, TF.js, model self-hosted in `static/basic-pitch-model/`, ~900KB) ·
`demucs-web` + onnxruntime-web (stem separation, IN PROGRESS — see below) · Vitest
(41 tests). NO backend yet; everything client-side. Owner explicitly wants to avoid
running a serious server — when accounts/progress land (task 8), prefer static-friendly
options (e.g. hosted auth/DB service) over self-run servers. A Next.js switch was
discussed and rejected as unnecessary (nothing here is framework-bound).

## State of the repo (all committed, local git only — no remote yet)

Commits: f2b0fc4 scaffold → b0c4875 input layer + piano → e6da96e engine core →
4e3daa2 play-along (highway/practice/loop/upload) → 66f2c11 two-row kbd layout +
key labels → 87b20b5 scored Test mode → 9a03ecd experimental audio upload.

- `src/lib/engine/` — pure, tested: `types.ts` (domain model), `time.ts`
  (TimeConverter, tempo map, speedFactor), `structure.ts` (chord grouping 0.06-beat
  anchored window; bars from time-sig map), `midiParse.ts` (MIDI→Reference, hand
  inference: 2-track avg-pitch → L/R, else middle-C split flagged `handInferred`),
  `practice.ts` (wait-mode: advance when held ⊇ chord pitches; re-strike rule),
  `scoring.ts` (Test grading: perfect/good/okay/miss at ±0.06/0.15/0.30 beats,
  octave-error = 50% credit, extras −5% each, one-to-one matching, dense-passage
  guard). Tests beside each file. `npm test` = 41 passing.
- `src/lib/input/` — `events.ts` (InputBus: every source emits identical NoteInputEvent),
  `midi.ts` (webmidi wrapper, hot-plug), `keyboardSim.ts` (two layouts: 'dual' =
  FL-Studio two-row ~2.3 octaves DEFAULT, 'single' = one row; octave shift -/=;
  exposes `mapping()` pitch→key-label for on-piano badges).
- `src/lib/components/` — `Piano.svelte` (canvas 88 keys, pressed highlights, target
  keys hand-colored R=sky/L=violet, finger badges when authored, note names, kbd
  labels), `NoteHighway.svelte` (falling notes, bar lines, due-chord amber).
- `src/lib/songs/` — `builder.ts` (programmatic MIDI authoring), `library.ts`
  (Ode to Joy 8 bars, bass kept C3/G3 to fit dual-layout range).
- `src/lib/audio/` — `synth.ts` (Tone.js polysynth on the bus), `transcribe.ts`
  (audio→Reference via basic-pitch; decode → OfflineAudioContext mono/22050 resample →
  evaluateModel → outputToNotesPoly(0.5, 0.3, 5) → noteFramesToTime → seconds→beats at
  user-chosen BPM → buildMidi → parseMidiFile). Verified end-to-end in node: synthetic
  C4+E4 audio detected exactly (midi 60 @ 0s, 64 @ 1.5s).
- `src/routes/+page.svelte` — free-play piano. `src/routes/play/+page.svelte` — the
  main screen: song select, MIDI upload, audio upload (experimental panel with BPM
  input + progress), Practice/Listen/Test modes, tempo 25–150%, loop bars, results
  panel with per-bar feedback lines.
- `docs/` — `musicality-spec.md` (THE contract), `deferred-lesson-feel.md` (owner's
  backlog: pre-cue chords, hold coaching, count-in, split-hands, fingering data),
  `HANDOVER.md` (this).

## IN PROGRESS: stem separation (task #11) — pick up exactly here

Goal: "upload ANY song" → Demucs 4-stem split in-browser → keep **"other"** stem
(NOT the 6-stem piano stem — Meta's own README says it's broken/bleeding) → feed to
existing `transcribeAudioFile` path → lesson.

Done so far: research (see below), `demucs-web@1.0.2` + `@spotify/basic-pitch@1.0.1`
both in package.json (an interrupted install once silently dropped basic-pitch from
package.json — it's fixed, but verify `npm ls` after installs). API understood:

```js
import * as ort from 'onnxruntime-web';
import { DemucsProcessor } from 'demucs-web';
const p = new DemucsProcessor({ ort, onProgress, onLog, onDownloadProgress });
await p.loadModel(url_or_ArrayBuffer);            // 172MB ONNX
const r = await p.separate(leftF32, rightF32);    // 44100Hz stereo in
// r.other = { left: Float32Array, right: Float32Array }  ← what we want
```

Remaining steps (in order):
1. Download `htdemucs_embedded.onnx` (172MB) from
   https://huggingface.co/timcsy/demucs-web-onnx/resolve/main/htdemucs_embedded.onnx
   → do NOT commit it; gitignore it; add a `scripts/fetch-models.sh` (curl to
   `static/demucs/htdemucs_embedded.onnx`) + README note, or lazy-fetch from HF at
   runtime with the package's `CONSTANTS.DEFAULT_MODEL_URL` as fallback.
2. `npm install onnxruntime-web` (peer; check exact version demucs-web expects).
3. Run separation in a **Web Worker** (172MB load + minutes of WASM compute must not
   block UI). Transfer Float32Arrays as transferables. NOTE: README claims COOP/COEP
   headers needed for SharedArrayBuffer/threads; single-thread WASM may work without —
   TEST FIRST; if headers needed, SvelteKit: set in `src/hooks.server.ts` or vite
   `server.headers` for dev, and document the deploy requirement.
4. Force `executionProviders: ['wasm']` first (research finding: WebGPU is SLOWER for
   this model class — missing LSTM kernel causes CPU fallback stalls). Optionally
   benchmark WebGPU at runtime later.
5. UX: in the existing audio-upload panel add a choice — "Solo piano/melody (fast)"
   [current path] vs "Full song (clean — separates instruments first, big download +
   slow)" [new path]. Pipe demucs "other" stem (average L/R to mono, resample 44100→
   22050 — reuse the OfflineAudioContext trick in transcribe.ts) into basic-pitch.
   Show staged progress: downloading model % → separating % → transcribing %.
6. Verify in node like basic-pitch was (onnxruntime-node substitution may be needed;
   if too painful, verify in the browser on the owner's machine — he runs `npm run dev`).
7. Commit; update task #11; add a line to this doc.

Key research facts (verified 2026-07): freemusicdemixer went paid/cloud — dead as a
reference. demucs.cpp (MIT) is native/WASM-DIY, no npm. `demucs-web` is the ONLY
npm-installable route; it's thin (4 commits, Chinese README) → vendor-and-harden
mindset. Demucs weights MIT. BS/Mel-RoFormer (better quality) have NO browser port.

## Environment quirks (sandbox-specific, matters if an agent continues in Cowork)

- The user's mounted folder can CREATE files but not DELETE (rm fails "Operation not
  permitted"). Git leaves stale `.git/*.lock` files → before any git op:
  `for f in .git/*.lock; do mv "$f" "$f.stale.$(date +%s)"; done` (rename works).
  Stale `*.stale*` junk in `.git/` is harmless; owner can rm -rf them anytime.
- Native binaries SIGBUS when run from the mounted folder (FUSE mmap issue). Workflow:
  rsync repo (minus node_modules/.git/.svelte-kit) to a local dir (`/tmp/mt`), npm
  install + build + test THERE, then copy changed package.json/lock back to the mount.
  The mount's node_modules (if present) contains Linux binaries — the owner must
  `rm -rf node_modules && npm install` on his Mac.
- npm installs over the mount are slow and can time out mid-flight, leaving
  package.json un-updated while node_modules has files (this caused the basic-pitch
  drop). Always `npm ls --depth=0` after installing.
- Owner has NO midi hardware; test via computer keyboard (dual layout) and on-screen
  clicks. MIDI path is untested against real devices.

## Task board snapshot

Done: 1,2,4,5,6,7,10 (scaffold, domain model, renderers, input, practice, scored,
audio upload). In progress: #3 (more starter songs + hand-authored fingering overrides
— engine + UI already support `FingeringOverride`, only data missing), #11 (stems,
above). Pending: #8 backend accounts/progress (owner: keep server-light; may become
localStorage-first + hosted service), #9 end-to-end verification pass.

## Owner-communication notes

Dotun asks sharp questions, wants honesty about limitations, hates being blocked
("I need your reasoning capabilities, not hard-blocks"). Explain trade-offs plainly,
recommend decisively, ask only when the decision genuinely belongs to him. He tests
in-browser on his Mac (`npm run dev`, Chrome). Deferred wishes live in
`docs/deferred-lesson-feel.md` — consult before inventing roadmap.
