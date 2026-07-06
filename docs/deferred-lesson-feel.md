# Deferred: making practice feel like a lesson

Ideas noted 2026-07-06 (Dotun) — not yet built. These are about *preparing* the
learner for what's coming instead of just waiting for input.

## Preparing for multi-note strikes

- **Pre-cue upcoming chords**: before a 2/3-note strike is due, visually announce it
  ("get ready — 3 notes together"), e.g. pulse the target keys a beat early or show
  a chord badge (count + hand icons) above the highway strike line.
- **Distinguish strike vs hold in the display**: notes to be *struck together* vs
  notes to be *held while others move* need different visual language (e.g. sustained
  notes get a "hold" tail/lock icon on the key while the other hand's targets advance).
- **Hold-duration coaching**: practice mode currently advances on strike; add an
  optional "hold until the note ends" gate (duration data is already in the model,
  spec §2.5 keeps it unscored — this is display/practice-flow only, not scoring).
- **Chord-shape naming**: label the due chord ("C major — C E G") so learners connect
  shapes to names.
- **Count-in**: one bar of metronome clicks before listen/scored playback starts.
- **Step-back on struggle**: if the learner fails the same chord repeatedly, offer to
  split it (play hands separately, then together).
- **Fingering overlays for starter songs**: hand-author fingering overrides (the
  engine + Piano badge rendering already support them; only the data is missing).
- **Animated hand hints** (bigger, later): show hand position/movement, not just keys.

## When we pick this up

Any of these that touch *what counts as correct* (e.g. hold gates, split-hands
grading) must go through a musicality-advisor consultation first and land in
`docs/musicality-spec.md`; pure display/UX items can be built directly.
