# Bug Fix: Embedded MKV ASS Subtitles Disappear After AVPlay Seek

## Problem Description

The Samsung Tizen application uses AVPlay for video playback and a custom JavaScript MKV scanner to extract embedded ASS/SSA subtitles and convert them to SRT.

The latest implementation includes:
- Adaptive Background Scanner
- HTTP Range reading
- Progressive subtitle extraction
- Playback-aware scanning
- Subtitle queue/cache
- ASS-to-SRT conversion
- AVPlay external subtitle integration

### Current Bug

Subtitles work correctly at the beginning of the video.

However, when the user seeks forward using the AVPlay timeline, subtitles are no longer displayed.

The application may continue playing video normally, but subtitles for the new playback position are missing.

## Objective

Fix subtitle synchronization and extraction after seeking.

The implementation must support:
- Seeking forward.
- Seeking backward.
- Repeated seeking.
- Seeking to previously unscanned regions.
- Seeking to previously extracted regions.
- Normal playback after seeking.
- Continuous background extraction after seeking.

Do not restart the entire MKV scan after every seek.

## Phase 1: Investigate the Actual Root Cause

Before modifying code, inspect the entire subtitle lifecycle.

Investigate these components:

### 1. AVPlay Seek Lifecycle

Inspect:
- `seekTo()`
- `seekToAsync()` if used.
- AVPlay playback state.
- `onbufferingstart`
- `onbufferingcomplete`
- `oncurrentplaytime`
- `onseek` or equivalent callbacks supported by the target Tizen version.

Determine exactly when the playback position changes and when playback resumes.

Verify the time unit used by AVPlay APIs.

### 2. Scanner Position

Check whether the scanner continues reading from its previous byte offset after a seek.

Determine whether the scanner can locate MKV Clusters corresponding to a requested playback timestamp.

### 3. MKV Index and Cluster Navigation

Inspect:
- SeekHead
- Tracks
- Cues
- Cluster timestamps
- SimpleBlock
- BlockGroup
- Block timestamps
- Track numbers

Determine whether the current MKV files provide reliable indexes for locating Clusters around arbitrary playback positions.

Do not assume Cues contain subtitle-track indexes.

If direct subtitle indexing is unavailable, identify the safest strategy for locating subtitle packets near the requested timestamp.

### 4. Subtitle Queue

Check:
- Whether the queue is indexed by subtitle timestamps.
- Whether it contains subtitles for the requested playback position.
- Whether old queue state prevents new subtitles from being delivered.
- Whether extracted packets are incorrectly discarded.
- Whether queue cleanup removes valid future subtitles.

### 5. AVPlay Subtitle Integration

Inspect the exact mechanism used to attach the generated SRT file.

Determine whether AVPlay reads the entire SRT file when attaching it or supports updates to an already attached file.

Do not assume that appending subtitles to an existing file automatically makes them visible.

Verify whether the current implementation needs to:
- Update the SRT file.
- Reattach the external subtitle.
- Reinitialize subtitle playback.
- Use another supported mechanism.

Avoid interrupting video playback unnecessarily.

## Phase 2: Implement Seek-Aware Scanner Scheduling

When the user seeks to a new position:

1. Read the actual AVPlay playback position.
2. Update the scanner target timestamp.
3. Cancel obsolete pending scanner requests when possible.
4. Preserve previously extracted subtitle data.
5. Prioritize the new playback region.
6. Locate the relevant MKV Cluster using available indexes.
7. Extract subtitle packets around the requested timestamp.
8. Convert extracted ASS packets to SRT.
9. Deliver the new subtitles through the existing AVPlay integration.
10. Continue background scanning from the appropriate position.

Do not restart the entire file scan.

### Important

The scanner's byte position and playback timestamp are different concepts.

Do not assume that the MKV byte offset is proportional to the playback timestamp.

Use actual Cluster timestamps and valid MKV indexes.

If no reliable index exists, implement a controlled sequential fallback and clearly report its limitations.

## Phase 3: Subtitle Queue Management

Implement correct timestamp-based subtitle management.

Requirements:

- Preserve already extracted subtitle packets.
- Avoid duplicate subtitle entries.
- Sort subtitles by presentation timestamp.
- Support overlapping subtitles.
- Handle backward and forward seeking.
- Prioritize subtitles around the new playback position.
- Ensure old scanner results do not overwrite newer seek state.
- Use a seek generation/token mechanism to prevent stale asynchronous requests from delivering outdated results.

The queue must not lose subtitles simply because the user seeks.

## Phase 4: SRT Delivery and AVPlay Refresh

Verify the current AVPlay external subtitle behavior.

Ensure subtitles extracted after seeking actually become visible.

If AVPlay does not support incremental updates to an attached SRT file, implement a compatible refresh strategy.

Important constraints:

- Do not restart video playback.
- Do not reset the video position.
- Do not unnecessarily recreate AVPlay.
- Preserve subtitle synchronization.
- Avoid flickering.
- Avoid losing the currently displayed subtitle.
- Avoid repeatedly attaching the subtitle file when unnecessary.

Use the existing subtitle integration wherever possible.

## Phase 5: Race Condition Handling

Repeated seeking can generate overlapping asynchronous operations.

Implement protection against stale operations.

Example:

1. User seeks to minute 20.
2. Scanner starts extracting minute 20.
3. User immediately seeks to minute 35.
4. The minute 20 extraction completes later.

The old operation must not override the new playback target or deliver outdated subtitle state.

Use a seek generation identifier or equivalent cancellation mechanism.

## Phase 6: Testing

Test these scenarios:

| Scenario | Expected Result |
|---|---|
| Initial playback | Subtitles visible |
| Seek forward 5 minutes | Correct subtitles visible |
| Seek forward 30 minutes | Correct subtitles visible |
| Seek backward 10 minutes | Previously extracted subtitles reused |
| Seek to unscanned region | New subtitles extracted |
| Repeated rapid seeking | No stale subtitle delivery |
| Pause and resume | Subtitle synchronization preserved |
| Seek near video end | Subtitles still work |
| Continue playback after seek | Background scanning continues |
| Switch subtitle track | Correct track remains active |

Test on the actual Samsung Tizen TV.

## Performance Constraints

- AVPlay must retain network priority.
- Do not introduce parallel scanner downloads.
- Do not download the entire MKV after every seek.
- Reuse previously downloaded ranges.
- Reuse extracted subtitle packets.
- Keep memory usage controlled.
- Do not block the UI thread.
- Avoid unnecessary SRT file rewrites.

## Acceptance Criteria

The bug is fixed only when:

1. Subtitles work at the beginning of the video.
2. Subtitles work after forward seeking.
3. Subtitles work after backward seeking.
4. Subtitles work after repeated seeking.
5. Unscanned regions are handled correctly.
6. AVPlay playback is not restarted during subtitle extraction.
7. Existing subtitle functionality remains intact.
8. Network consumption does not increase unnecessarily.
9. No stale asynchronous scanner operation can override the latest seek position.

## Agent Workflow

1. Reproduce the issue.
2. Identify the exact root cause.
3. Explain the root cause briefly.
4. Implement the smallest correct fix.
5. Test all seek scenarios.
6. Verify AVPlay subtitle refresh behavior on the target Tizen version.
7. Report changed files and test results.

Do not perform unrelated refactoring.
Do not change the video playback engine.
Do not commit or push changes.
Do not merely hide the issue by reloading the entire video or rescanning the complete MKV file.