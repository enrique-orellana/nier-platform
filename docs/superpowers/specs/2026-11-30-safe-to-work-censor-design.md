# Safe-to-work censoring design

**Status:** Draft for user review
**Date:** 2026-11-30

## Goal

Add a one-click action to the editor that finds potentially not-safe-for-work words in generated subtitles, masks high-confidence matches in the subtitles and corresponding audio, and sends ambiguous matches to the user for review.

The generated subtitles are the source of truth for detection. The AI receives subtitle text and timing metadata only. The system does not run another transcription or audio-analysis pass.

## Recommended approach

Use a hybrid detector: a contextual AI classifier identifies sexual or explicit meanings in subtitle text, and curated vocabulary packs help with known terms and spelling variants. A dictionary alone would miss context and euphemisms. AI-only detection can be less consistent and harder to verify. The hybrid detector keeps AI responsible for semantic detection while the editor applies edits deterministically from the returned subtitle positions.

The initial taxonomy follows the user's emoji examples: sexual anatomy and acts, sexual fluids, nudity or explicit imagery, adult services and platforms, and suggestive coded references. The taxonomy and vocabulary packs can expand to other NSFW categories. The initial curated language packs are Italian and English.

## User flow

1. The user selects **Make safe to work** for the current edit and active output subtitle track.
2. The editor sends the AI the subtitle language when known, cue IDs, text or word tokens, available word timestamps, and limited surrounding subtitle context. It does not send audio or video.
3. The AI returns matched cue and token positions, a category, and confidence. It must identify supplied token positions; it must not invent timestamps.
4. The editor validates the returned cue and token IDs. High-confidence matches are applied. Ambiguous matches appear in a review list where the user can accept or reject each result.
5. The user previews the result, chooses a censor sound, and exports. The default sound is a short bleep; the editor can offer additional comic effects.

If no subtitles exist, the editor asks the user to generate or select subtitles first. If the AI request fails or returns invalid positions, the project remains unchanged.

## Detection and language support

The classifier evaluates the meaning of subtitle words in context, including innuendo and relevant emoji shorthand. Italian and English receive curated starter vocabularies and explicit validation. The classifier is not hard-limited to those languages: it may process any language supported by the configured AI model. Language metadata is passed when available; otherwise, the model may infer the language from the text. Results in unfamiliar or weakly supported languages remain reviewable rather than being treated as guaranteed complete.

The classifier response identifies token spans rather than free-form timecodes. This limits timing errors and lets the editor associate detections with the subtitle data it already owns. Confidence thresholds separate automatic matches from items needing review; thresholds should be configurable during implementation and calibrated against Italian and English examples.

## Applying audio and subtitle edits

Accepted matches become reversible censor edits in project state; source media and original subtitle text are retained. Each edit references the subtitle cue and token span, the existing audio interval, the censor sound, and whether the result was auto-applied or user-approved.

For word-timed subtitles, the editor uses the existing word start and end times, with a small configurable pad so the spoken word is covered. It mutes the target source audio during that interval and plays the selected censor effect. Muting is required so the original word cannot be heard beneath an overlay. If the source is a single mixed audio stream, music and ambience will also be muted for that brief interval.

The matching subtitle word is replaced with a neutral mask such as `•••`, while keeping adjacent text and punctuation. Preview and final export use the same censor edit data so the audible and visible censoring remain synchronized. Undo restores the original audio and subtitle text.

If subtitles only have cue-level timing, the system does not guess where an individual word occurs. It sends the match to review and lets the user choose to censor the whole cue or leave it unchanged.

## Scope and future extension

The first version scans the active output subtitle track and the audio associated with the current edit. The design leaves room to scan additional subtitle tracks and add language or category packs later. It does not promise perfect detection in every language or context; model-supported languages can still produce missed or uncertain results, which is why review and undo are part of the workflow.

## Acceptance criteria

- One action scans the active subtitles without resubmitting audio for transcription or analysis.
- AI detections refer to supplied cue/token positions and cannot create arbitrary timestamps.
- High-confidence detections mask both the corresponding subtitle text and audio interval.
- Ambiguous detections require user review before application.
- Italian and English have curated starter vocabularies; other model-supported languages can be analyzed without a hard-coded language allowlist.
- Missing word-level timing never causes the system to guess a single-word audio interval.
- Preview, export, and undo reflect the same censor edits, while preserving the original source.
- AI or validation errors leave the project unchanged and explain which item needs attention.
