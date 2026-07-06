# Play-Along Piano Lesson — Musical Data & Scoring Specification

> Source of truth for all musical/scoring logic. Produced by the musicality-advisor
> consultation (2026-07-06). Implementation must follow this spec; deviations require
> a new consultation and an update to this document.

## 0. Core invariants (apply throughout)

- **REFERENCE**, **PERFORMANCE**, and **SCORE** are separate data structures. REFERENCE is immutable once parsed. PERFORMANCE is an append-only event log with wall-clock timestamps. SCORE is derived, recomputable, and never mutates the other two.
- All musical timing tolerances and grouping rules are defined in **musical time** (beats / fractions of a beat), never in raw milliseconds. Milliseconds only exist at the wall-clock boundary (input capture, audio/visual scheduling).
- Tempo changes and user tempo multiplier are two independent, composable transforms between musical time and wall-clock time (§1).

## 1. TIME

**Internal unit: floating-point quarter-note beats (`beat: float64`), anchored to a tempo map.**

MIDI ticks are a parse-time intermediate only (PPQ varies per file). Whole-song seconds are rejected as primary store because tempo changes and the user tempo slider must apply non-destructively.

### 1.1 Tempo map

`TempoMap: sorted list of { beat, microsecondsPerQuarter }`

- Parsed from MIDI Set Tempo meta events (ticks→beats via PPQ at parse time).
- Must include an entry at beat 0 (default 500000 µs/qn = 120 BPM if absent).
- Tempo is **piecewise constant**. Tempo curves are a v1 non-goal.

### 1.2 User tempo multiplier

- `speedFactor: float` (0.5 = half speed). Scales effective µs/quarter by `1/speedFactor` uniformly; does not alter the map's relative tempo changes.

### 1.3 Conversion rules

- `wallSeconds(b) = rawSecondsAtBeat(b) / speedFactor`, where rawSecondsAtBeat integrates the piecewise-constant tempo map.
- **Precompute a monotonic lookup table** of `(beat, cumulativeRawSeconds)` at every tempo event; both directions are binary search + linear interpolation, O(log n).
- **Invariant:** `beatToSeconds` and `secondsToBeat` are exact inverses (to fp epsilon), both derived from the same table.

### 1.4 Tolerances stay in beats

Tolerance windows are beat fractions converted to wall-clock via the **local** tempo at that point, never a song-average tempo.

## 2. NOTES

### 2.1 Reference note schema

```
ReferenceNote {
  id: string          // stable, deterministic across re-parses (§7.4)
  pitch: int          // MIDI 0–127
  onsetBeat: float
  durationBeats: float
  velocity: int
  hand: "L" | "R" | null
  finger: 1–5 | null
  chordId: string | null
  voice: int | null
}
```

### 2.2 Pitch identity

MIDI note number is sufficient for v1, unconditionally. Enharmonic identity is a notation concern, not a matching concern.

### 2.3 Enharmonics

- Scoring: irrelevant; match by MIDI number only. Never let spelling affect score.
- Display (future notation): separate `spelledPitch` field, stubbed `null` in v1.

### 2.4 Octave errors

Distinct classification "near miss – wrong octave": **50% of note credit** in scored mode, with specific feedback ("C4 played as C3"). Consumes the matching slot (§5).

### 2.5 Onsets only in v1

Score note-on timing and pitch/chord-membership only. Do NOT score note-off/duration/pedal in v1. `durationBeats` still stored (display + hold hints). Note-offs still captured in the performance log. Pedal (CC64) captured, not scored.

## 3. CHORDS

Reference explicitly groups simultaneous notes into chord events **at parse time** — grouped once, used everywhere (scoring, practice gating, display).

### 3.1 Grouping rule

- Sort by onset; group notes whose onsets fall within **0.06 beats of the FIRST note in the group** (anchored, not pairwise-chained).
- 0.06 beats ≈ 30 ms at 120 BPM — inside typical human chord roll (~20–50 ms), outside deliberate fast passages. Exposed as a per-song-import tunable.
- Intentional arpeggios (spread ≥ a beat) are naturally excluded.
- Chord's nominal `onsetBeat` = earliest member onset. Single notes are chords of size 1 (uniform model).

`ChordEvent { id, onsetBeat, noteIds[] }`

### 3.2 Partial credit (scored mode)

- **Matched** / **Missing** (0 credit, named in feedback) / **Extra** (own small deduction, doesn't dilute matched credit).
- Chord note score = average of per-note credits across the reference chord's members (extras are a separate penalty line, not a divisor change).
- Chord timing grade computed ONCE per chord from the earliest matched note's offset vs the chord's nominal onset, applied uniformly.

## 4. TIMING TOLERANCE (scored mode)

### 4.1 Windows (symmetric, ± beats)

| Grade | Window (± beats) | At 120 BPM | Credit |
|---|---|---|---|
| Perfect | 0.06 | ±30 ms | 100% |
| Good | 0.15 | ±75 ms | 85% |
| Okay | 0.30 | ±150 ms | 60% |
| Miss | beyond 0.30 | — | 0% |

Global config, not per-song. Future "strict mode" may halve all bands.

### 4.2 Slow practice tempo — do NOT compensate

Windows widen in wall-clock terms at slower speedFactor. This is desirable (the point of slow practice). Never re-tighten.

### 4.3 Extra/spurious notes

- Scored mode: flat **−5% of one note's credit** per extra, total score clamped ≥ 0. Deliberately mild vs a miss.
- Practice mode: never blocking, not scored; soft visual flag only.

### 4.4 Repeated attempts

Scored mode is a single pass: once a slot is consumed, repeats are extras. Early (anticipatory) hits within the symmetric window are eligible matches.

### 4.5 Aggregation

Song score = weighted average across **chord events** (not raw notes) of (timing grade % × note-completeness %), minus extra penalties, clamped [0, 100].

## 5. MATCHING

### 5.1 Greedy nearest-in-time, one-to-one

Per reference chord event, in onset order:
1. Candidates: unconsumed performed note-ons within ±0.30 beats of chord onset.
2. Exact-pitch matches claimed first (nearest-in-time per member).
3. Octave (pitch-class) near-misses claimed second.
4. Unmatched members → missing. Leftover candidates → extra (adjacent-semitone wrong notes fall through here naturally).

### 5.2 One-to-one invariant

One performed event satisfies at most one reference note and vice versa (consumed marking). Equidistant tie-break: prefer the **earlier** performed event.

### 5.3 Near-miss feedback subtypes (presentational only, flat penalty)

Adjacent-semitone ("you played C# instead of C"), octave-duplicate, generic extra.

### 5.4 Dense passages

If reference events are closer than 0.6 beats, assign candidate to the reference event with the nearer nominal onset, deterministic left-to-right pass.

## 6. PRACTICE (WAIT) MODE

- **Advance**: when currently-held note set ⊇ reference chord pitch set (simultaneous hold — teaches chord shapes). Checked on every note-on/off.
- Octave-displaced notes do NOT satisfy advance (stricter than scored mode, deliberately).
- Wrong notes while waiting: gently flagged, never blocking, no error modal.
- No forced release between steps; held notes carry over (legato/held bass must work). A repeated pitch requires release + re-strike.
- No time limit, no scoring, no penalty.

## 7. HANDS AND FINGERING

- `hand: "L"|"R"|null`, `finger: 1–5|null` (1 = thumb, hand-relative), plus `handInferred: bool`.
- **Two-track MIDI**: assign track with higher average pitch → R, lower → L (content-anchored, self-correcting). Track keeps its hand for its whole duration (hand-crossing is not a bug).
- **Single-track**: split at middle C (MIDI 60): ≥60 → R, <60 → L, flagged `handInferred: true`. Starter library must NOT ship on this fallback — hand-author overrides instead.
- **No automatic fingering in v1** (bad suggestions mislead beginners). Show hand color-coding always; show finger number only when hand-authored. Future direction: Parncutt-style DP cost minimization.
- **Override layer** keyed by stable `ReferenceNote.id` (hash of track+channel+onset tick+pitch — NOT array index). `final = override ?? inferred`. ID scheme changes are breaking migrations.

## 8. SECTIONS

- `TimeSigMap: [{ beat, numerator, denominator }]`; default 4/4 from beat 0 when absent.
- Bar length in beats = `numerator × (4/denominator)`. Walk map segments; bars start at each segment start. Produce `BarIndex: [{ barNumber, startBeat }]`.
- Loop regions are bar-aligned by default. Lesson sections: 4–8 bar chunks by default, hand-authored `SectionOverride` (name, startBar, endBar) per starter song.

## 9. DIFFICULTY RANKING (principles)

Weighted composite of normalized factors — density 0.25, hand independence 0.25, tempo 0.15, range/span 0.15, chord complexity 0.15, rhythmic complexity 0.05. Validate weights against known-difficulty reference pieces.

## Common mistakes to avoid

1. Never store/compare tolerances in ms; convert at the wall-clock boundary using local tempo.
2. Enforce one-to-one matching explicitly (held/repeated notes must not double-match).
3. Chord grouping computed once at parse time, never re-derived ad hoc per consumer.
4. Don't re-tighten windows at slow practice tempo.
5. Onsets only in v1 — no silent scope creep into release/duration/pedal scoring.
6. No hard-blocking on wrong notes in practice mode.
7. Octave errors: partial credit in scored mode, NOT accepted in practice mode — modes deliberately differ.
8. Overrides merge on top of inference, never the reverse; note IDs stable across re-parses.
9. Default 120 BPM / 4/4 when meta events are absent; never crash.
10. Aggregate score at chord-event level, not note level.
