# Safe-to-work Censoring Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add subtitle-centered AI censor detection to the local editor and apply reviewed word spans to both subtitle text and rendered audio.

**Architecture:** The React editor sends only active subtitle cues and word positions to a new Go API route. The Go handler forwards the request through the existing Python worker and configured `chat_json` model, validates returned cue and token indexes, and returns candidates. The editor persists accepted censor spans with its existing edit history; both editor preview and Remotion export use the same spans to mask captions, mute source audio, and add a selected sound effect.

**Tech Stack:** React, JavaScript, Go `net/http`, Python worker, configured AI chat client, Remotion, FFmpeg/Remotion audio output.

---

### Task 1: Add subtitle-only AI detection

**Files:**
- Modify: `backend-go/internal/httpapi/server.go`
- Modify: `backend-go/internal/httpapi/local_editor_handlers.go`
- Modify: `python_worker.py`

- [x] Add `POST /api/local-editor/censor-detections` to `server.go` and route it to a new `generateSubtitleCensorDetections` handler.
- [x] Validate `track_id`, optional `language`, cue indexes, cue text, and supplied word spans in the Go handler. Forward only subtitle text and positions to `translationRunner.Run`; never include media bytes or media paths.
- [x] Add a `subtitle_censor_detections` operation to `python_worker.py`. Call `load_ai_config(headers)` and `chat_json(config, prompt, model=config.analyze_model or config.text_model)`, following the existing `subtitle_reactions` worker path.
- [x] In the prompt, treat subtitle text as untrusted content to classify, support the language passed by the editor or infer it, and use the supplied emoji taxonomy as NSFW category hints. Ask for JSON detections with `cueIndex`, `wordStartIndex`, `wordEndIndex`, `category`, and `confidence` only.
- [x] Validate the model response against the submitted cue and word indexes. Reject malformed, out-of-range, duplicate, or non-finite confidence values before returning candidates.

### Task 2: Add censor state, apply logic, and review UI

**Files:**
- Create: `dashboard/src/components/local-editor/subtitleCensoring.js`
- Create: `dashboard/src/components/local-editor/SubtitleCensorReviewPanel.jsx`
- Modify: `dashboard/src/components/local-editor/LocalEditorTab.jsx`
- Modify: `dashboard/src/components/local-editor/localEditorPersistence.js`
- Modify: `dashboard/src/components/local-editor/localEditorUtils.js`
- Modify: `dashboard/src/components/local-editor/localEditorRender.js`

- [x] Tag word timestamps returned by transcription as `captionTimingSource: "transcription"`; tag evenly distributed display timings as `"estimated"`. Build the AI request from subtitle text and token positions. Use `Intl.Segmenter` where available when a cue has no caption tokens.
- [x] Only auto-censor a single word when its token has genuine existing timing (`captionTimingSource: "transcription"` or trusted supplied word timing). Keep estimated or unknown timing in review; offer whole-cue censoring. Validate candidate indexes and replace matched text with `[censored]` while preserving adjacent punctuation.
- [x] Represent accepted audio edits as `{id, startMs, endMs, category, confidence, soundId}` entries in `subtitleCensors`. Use word caption times when present; for cue-only timings, keep the candidate in review and offer whole-cue censoring.
- [x] Add `subtitleCensors: []` to the normalized editor snapshot so censor spans persist in saved projects and participate in undo/redo.
- [x] Add a **Make safe to work** action beside subtitle actions. Submit `activeSubtitleTrackId`, `subtitleLanguage`, and subtitle cues to the new endpoint. Apply candidates at confidence `>= 0.9`; put lower-confidence or cue-only candidates into `SubtitleCensorReviewPanel` for accept/reject decisions.
- [x] Apply accepted detections in one `commitEdit`: mask affected cue text and word captions, add corresponding audio spans, and preserve existing subtitle metadata. Keep rejected detections out of editor state.
- [x] Show category, confidence, affected word or cue, and timing in the review panel. Provide explicit **Censor whole cue** and **Skip** choices where word timing is unavailable.

### Task 3: Keep preview, saved manifests, and export synchronized

**Files:**
- Modify: `dashboard/src/components/local-editor/localEditorRender.js`
- Modify: `dashboard/src/components/local-editor/LocalEditorTab.jsx`
- Modify: `dashboard/src/components/editor/FullScreenEditor.jsx`
- Modify: `dashboard/src/remotion/lib/types.ts`
- Modify: `dashboard/src/remotion/compositions/ShortVideo.tsx`
- Modify: `remotion/src/lib/types.ts`
- Modify: `remotion/src/compositions/ShortVideo.tsx`
- Create: `remotion/public/sounds/censor-bleep.wav`
- Create: `remotion/public/sounds/censor-boing.wav`

- [x] Add validated censor span and sound IDs to the subtitle configuration and both Remotion prop schemas. Serialize `subtitleCensors` through `manifestToLocalEditorState` and `localEditorStateToManifest` so the full-screen editor's custom export retains them.
- [x] Pass censor spans to the local render props. Ensure the masked subtitle text is the text sent to preview and render, regardless of phrase or word-level display mode.
- [x] In both Remotion `ShortVideo` compositions, mute the active source video's audio only during each censor span and add the corresponding sound asset at the same frames. Keep transition layers muted as they are today.
- [x] In the native `<video>` preview path in `LocalEditorTab`, mute source audio while the playhead is inside an accepted span and play the selected sound once when playback crosses the span. Respect the user's global mute control, seeking, loop, and playback-rate behavior.
- [x] Generate short, self-contained bleep and comic boing WAV assets under `dashboard/public/sounds/` and `remotion/public/sounds/`; use bleep as the default effect.

### Task 4: Update graph, run required checks, and finish the branch

**Files:**
- Modify: `graphify-out/` local output only; never stage it.

- [x] Run `$env:GRAPHIFY_MAX_WORKERS = "2"` followed by `graphify update . --no-cluster` after source changes. Keep generated graph files ignored and unstaged.
- [x] From `dashboard`, run `npm run format`, `npm run format:check`, and `npm run lint` as required by the repository instructions. Run `gofmt` on changed Go files.
- [x] Do not add or run tests unless the user requests testing or verification.
- [x] Review the branch diff and working tree; preserve unrelated changes.
- [x] Obtain independent subagent review of each staged code change before committing; address confirmed findings and request follow-up review when needed.
