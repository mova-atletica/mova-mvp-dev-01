# Account Insights & Activity charts — how activity data is used

This document describes how a captured / analyzed session becomes rows in Supabase, and how those rows power **Account → Activity** and **Account → Insights** on web (same model for iOS parity).

It is **not** a medical product: metrics are descriptive volume and motion trends for coaching and practice.

---

## End-to-end pipeline

```text
Capture (video / live)
  → Pose keypoints (web MoveNet · iOS Vision / ARKit)
  → OpenMoveAngleSeries (per-joint angle timelines)
  → Optional sport analysis (reps / hold / phases)
  → SessionMovementMetrics (ROM + symmetry)
  → activity_sessions row (+ optional poses JSON + video in Storage)
  → Account feed → Activity list / charts · Insights SportSummaryCard / trends
```

Aligned code path (same story as `README.md`):

1. **Capture** — Clip or live camera.
2. **Angle series** — `OpenMoveAngleSeries` (knee, hip, elbow, shoulder, spine).
3. **Smoothing** — `src/lib/angleSeriesSmoothing.ts` before measurement.
4. **Quality gates** — `src/lib/sessionMovementMetrics.ts` (min samples, min ROM, L/R coverage for symmetry).
5. **Session metrics** — Stored as `activity_sessions.metrics` (JSONB).
6. **Sport analysis** — Reps / hold / duration → `metric_*` columns + `sport_analysis` JSON.
7. **Account aggregation** — `src/lib/accountActivityInsights.ts`.

---

## What we persist per activity

Table: **`activity_sessions`** (see `src/lib/activitySessions.ts`, `src/types/accountActivity.ts`).

| Field | Role on Account |
|-------|-----------------|
| `kind` | `mini-app` · `studio` · `program` · `coach` — filters, mix, sport bucketing |
| `occurred_at` | Time range filters, streaks, “most recent”, chart buckets |
| `sport_slug` / `sport_analysis_kind` | Maps mini-app sessions onto Insights sports (pullups, pushups, squat, plank) |
| `tags` | Labels / mix helpers (generic tags ignored for movement tags) |
| `metric_label` · `metric_value_text` · `metric_numeric` | **Primary volume** for Insights (reps, hold seconds, studio duration) |
| `metrics` (JSONB) | **`SessionMovementMetrics`**: avg/peak ROM, per-joint ROM, symmetry, optional `panelJointStats` |
| `angles` | Replay + panel; also source for deriving `metrics` at save time |
| `sport_analysis` | Sport-specific payload (phases, etc.); not the main chart aggregator |
| `video_path` / `poses_path` / `poses3d_path` | Replay only (Pro video); Insights charts do **not** need the video file |
| `title` / `subtitle` | Activity list display |
| `is_seed` | Demo rows — listed but not clickable for replay |

### How `metrics` is produced

On save (`persistMiniAppActivitySession` / `persistOpenMoveStudioActivitySession`):

```text
angles → deriveSessionMovementMetrics(angles) → metrics column
```

`deriveSessionMovementMetrics` (`src/lib/sessionMovementMetrics.ts`):

- Smooths angle series for display-quality ROM.
- Requires enough raw samples and a real range (avoids “0° ROM” from noise).
- Per paired joint, prefers the **better-tracked** side for reported ROM.
- Symmetry only when left/right coverage is comparable (avoids scoring occluded limbs).
- Returns `null` when nothing was tracked well enough — Insights then shows volume without fake movement detail.

### How primary volume is produced

Sport mini-apps write a leaderboard-style score into:

- `metric_numeric` (preferred) and/or `metric_value_text`
- Plus human `metric_label` / formatted value for the Activity list card

Studio / coach sessions use **duration** as the primary volume kind when aggregated under the Insights “Studio” sport key.

Helpers:

- `primaryMetricValue(item)` — `metricNumeric`, else parse `metricValue` (supports `m:ss`).
- `sportTrendKeyForItem(item)` — `studio|coach` → `studio`; slug → `pullups|pushups|squat|plank`.

---

## Loading the Account feed

Both tabs use the same hook:

```text
useAccountActivityFeed()
  → listActivitySessions(supabase)
  → AccountActivityItem[]
```

Client: `src/lib/useAccountActivityFeed.ts`.  
No separate Insights API — charts are **client-side aggregations** over that list.

---

## Account → Activity tab

**UI:** `src/components/account/AccountActivityList.tsx`

| Surface | Data used |
|---------|-----------|
| Session list | `title`, `subtitle`, `kind`, `occurredAt`, `metricLabel` / `metricValue`, tags |
| Kind filters | `kind` (Studio filter also includes `coach`) |
| Click / replay | `hasReplayPayload`, `coachSessionId`; seeds excluded |
| Weekly volume chart | `aggregateActivityByTimeRange(items, range)` — counts by kind over week/month/… buckets |
| Engagement strip | `computeActiveDayStreak`, total session count, `aggregateActivityMix` (kind pie/mix) |
| Leaderboard block | Separate leaderboard status component (not derived from `metrics` ROM) |

Volume chart = **session counts**, not ROM. Time ranges: `week` · `month` · `ytd` · `all` (`ChartTimeRange`). Ranges are anchored to the **latest activity date** so sparse/demo histories still chart cleanly.

---

## Account → Insights tab

**UI:** `src/components/account/AccountInsightsTab.tsx`  
**Aggregation:** `src/lib/accountActivityInsights.ts`  
**Summary card:** `src/components/account/SportSummaryCard.tsx`  
**Charts:** `src/components/account/AccountMovementCharts.tsx`

### Sport selection

Sports with ≥1 session in the selected range become tabs:

`studio` · `pullups` · `pushups` · `squat` · `plank`

Default tab prefers the sport of the most recent session in range.

### `SportRangeSummary` (`summarizeSportRange`)

For one sport + time range:

| Field | Source |
|-------|--------|
| `sessions` | Count of matching activities in range |
| `sessionsPerWeek` | Sessions / span days × 7 |
| `mostRecentAt` | Latest `occurredAt` in range |
| `primaryTotal` | Sum of `primaryMetricValue` (reps / hold sec / duration) |
| `primaryAvgPerSession` | Total ÷ sessions |
| `bestSessionPrimary` | Max primary in range |
| `metricKind` | `reps` · `hold` · `duration` by sport |
| `jointRomAverages` | Mean of `metrics.jointRom[joint]` for sport-relevant joints |
| `symmetryScore` | Mean of sport-specific symmetry (pullups elbow / studio panel; null for some sports) |
| `movementDetailMissing` | Sessions exist but some lack usable ROM/symmetry |
| `volumeComparison` | Primary total vs equal-length **prior** window (`up` / `down` / `flat` / `first`) |

### SportSummaryCard (what the user sees)

- **Volume chip** — hero = formatted `primaryTotal`; subline = best-session insight when available.
- **Sessions chip** — hero = session count; subline = cadence + most-recent date.
- **Takeaways** — up to ~3 short descriptive lines from comparison + session context (i18n strings; not clinical).

Layout detail (web): metric chips use a left hero / vertical divider / right subline split (`MetricSplitChip`); no accent hairline under the header.

### Trend charts

| Chart | Aggregation | Y values |
|-------|-------------|----------|
| Sport volume trend | `aggregateSportTrends` | Sum of primary metric per day/week/month bucket |
| Joint ROM trend | `aggregateSportJointRomTrends` | Avg joint ROM from `metrics.jointRom` (sport-relevant joints) |

Bucket granularity follows range: week→days, month→weeks, ytd/all→months. `"all"` uses a trailing ~12 calendar months.

Sport-specific ROM focus (for chart / summary joints):

- Pull-ups / push-ups → elbow  
- Squat → knee  
- Plank → hip  
- Studio → average ROM / multi-joint panel symmetry when present  

---

## What Insights does *not* use

- Raw video bytes (except indirectly if you open a session for replay).
- Live pose streams after save — only stored angles / metrics / sport analysis.
- Invented ROM when tracking failed — missing is preferred over zeros.

Free users can still get Activity rows with **metrics + analysis**; Pro is required for **video** storage. Insights volume and ROM work from the row JSON either way.

---

## Key files (for iOS / web agents)

| Concern | Location |
|---------|----------|
| Types | `src/types/accountActivity.ts` |
| Derive ROM / symmetry at save | `src/lib/sessionMovementMetrics.ts` |
| Persist mini-app / studio | `src/lib/persistActivitySession.ts` |
| Supabase CRUD + map | `src/lib/activitySessions.ts` |
| Feed hook | `src/lib/useAccountActivityFeed.ts` |
| All chart / summary math | `src/lib/accountActivityInsights.ts` |
| Activity tab UI | `src/components/account/AccountActivityList.tsx` |
| Insights tab UI | `src/components/account/AccountInsightsTab.tsx` |
| Summary card | `src/components/account/SportSummaryCard.tsx` |
| Chart components | `src/components/account/AccountMovementCharts.tsx` |

---

## Parity notes for iOS

- Prefer writing the same `activity_sessions` shape (`metric_numeric`, `metrics` JSONB matching `SessionMovementMetrics`, `sport_slug`, `kind`, `occurred_at`).
- Insights screens can either call the same aggregation logic (ported) or reimplement `summarizeSportRange` / trend bucketing against the shared schema.
- Replay needs poses (+ video when Pro); Insights summary/charts only need list fields + `metrics` + primary metric columns.
