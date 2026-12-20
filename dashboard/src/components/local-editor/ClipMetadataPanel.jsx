import { useEffect, useRef, useState } from "react";
import { Instagram, Loader2, Video, Wand2, Youtube } from "lucide-react";
import { getApiUrl } from "../../config";
import { getLocalAiHeaders, subtitleTextFromCues } from "./localEditorAi";
import { formatClock } from "./localEditorExport";
import { formatAspectRatio } from "./localEditorAspectRatio";
import { Badge, Button, NativeSelect } from "../ui";
import { SUBTITLE_LANGUAGES } from "../subtitleLanguages";

const finiteNumber = (value) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

const formatDuration = (seconds) => {
  const rounded = Math.max(0, Math.round(seconds));
  if (rounded < 60) return `${rounded}s`;
  const minutes = Math.floor(rounded / 60);
  const remainder = String(rounded % 60).padStart(2, "0");
  return `${minutes}m ${remainder}s`;
};

const hasTimestamp = (value) =>
  value !== null &&
  value !== undefined &&
  value !== "" &&
  Number.isFinite(Number(value));

const formatSourceTime = (seconds, fps) =>
  formatClock(Math.max(0, Number(seconds) || 0) * 1000, fps);

const clipInfoFromMetadata = (metadata = {}) => ({
  video_title_for_youtube_short:
    metadata.video_title_for_youtube_short || metadata.title || "",
  video_description_for_tiktok:
    metadata.video_description_for_tiktok || metadata.description || "",
  video_description_for_instagram:
    metadata.video_description_for_instagram || metadata.description || "",
  viral_hook_text: metadata.viral_hook_text || "",
});

export default function ClipMetadataPanel({
  clip = {},
  subtitleCues = [],
  videoName = "",
  fps = null,
  width = null,
  height = null,
  sourceWidth = null,
  sourceHeight = null,
  hashtags,
  onHashtagsChange,
  sourceMetadata = null,
  masterDuration = null,
  trimStartSeconds = 0,
  trimEndSeconds = null,
  onClipInfoChange,
}) {
  const metadata = clip || {};
  const incomingClipInfo = clipInfoFromMetadata(metadata);
  const clipInfoSourceKey = JSON.stringify({
    ...incomingClipInfo,
    start: metadata.start,
    end: metadata.end,
    video_filename: metadata.video_filename,
  });
  const incomingClipInfoRef = useRef(incomingClipInfo);
  incomingClipInfoRef.current = incomingClipInfo;
  const clipInfoSourceKeyRef = useRef(clipInfoSourceKey);
  const [clipInfo, setClipInfo] = useState(() => incomingClipInfo);
  const [regeneratingClipInfo, setRegeneratingClipInfo] = useState(false);
  const [clipInfoError, setClipInfoError] = useState("");
  const [outputLanguage, setOutputLanguage] = useState("");
  const title = clipInfo.video_title_for_youtube_short;
  const caption =
    clipInfo.video_description_for_tiktok ||
    clipInfo.video_description_for_instagram ||
    metadata.description ||
    "";
  const start = finiteNumber(metadata.start);
  const end = finiteNumber(metadata.end);
  const duration = end > start ? end - start : finiteNumber(metadata.duration);
  const fallbackHashtags =
    Array.isArray(metadata.hashtags) && metadata.hashtags.length
      ? metadata.hashtags
      : ["#shorts", "#viral"];
  const initialHashtags =
    Array.isArray(hashtags) && hashtags.length ? hashtags : fallbackHashtags;
  const hasExplicitHashtags =
    (Array.isArray(hashtags) && hashtags.length > 0) ||
    (Array.isArray(metadata.hashtags) && metadata.hashtags.length > 0);
  const [generatedHashtags, setGeneratedHashtags] = useState(initialHashtags);
  const [generatingHashtags, setGeneratingHashtags] = useState(false);
  const [hashtagError, setHashtagError] = useState("");
  useEffect(() => {
    if (clipInfoSourceKeyRef.current === clipInfoSourceKey) return;
    clipInfoSourceKeyRef.current = clipInfoSourceKey;
    setClipInfo(incomingClipInfoRef.current);
  }, [clipInfoSourceKey]);
  const outputWidth = finiteNumber(width || metadata.output_width);
  const outputHeight = finiteNumber(height || metadata.output_height);
  const actualSourceWidth = finiteNumber(sourceWidth || metadata.source_width);
  const actualSourceHeight = finiteNumber(
    sourceHeight || metadata.source_height,
  );
  const frameRate = finiteNumber(fps || metadata.output_fps || metadata.fps);
  const sourceTiming = [
    hasTimestamp(metadata.start)
      ? `Start ${formatSourceTime(metadata.start, frameRate || 30)}`
      : null,
    hasTimestamp(metadata.end)
      ? `End ${formatSourceTime(metadata.end, frameRate || 30)}`
      : null,
    hasTimestamp(masterDuration ?? metadata.master_duration) &&
    Number(masterDuration ?? metadata.master_duration) > 0
      ? `Master ${formatSourceTime(masterDuration ?? metadata.master_duration, frameRate || 30)}`
      : null,
  ].filter(Boolean);
  const sourceName =
    videoName ||
    metadata.source_file_name ||
    metadata.file_name ||
    metadata.filename ||
    "Project video";
  const projectName =
    metadata.name || metadata.project_name || title || "Local project";
  const timelineName = metadata.timeline_name || "Timeline 01";
  const resolution =
    outputWidth > 0 && outputHeight > 0
      ? `${outputWidth} × ${outputHeight}`
      : metadata.resolution || "Adapted";
  const outputAspectRatio =
    outputWidth > 0 && outputHeight > 0
      ? formatAspectRatio(outputWidth, outputHeight)
      : metadata.aspect_ratio || "9:16";
  const sourceAspectRatio = formatAspectRatio(
    actualSourceWidth,
    actualSourceHeight,
  );

  useEffect(() => {
    if (Array.isArray(hashtags) && hashtags.length)
      setGeneratedHashtags(hashtags);
  }, [hashtags]);

  const generateHashtags = async () => {
    setGeneratingHashtags(true);
    setHashtagError("");
    try {
      const response = await fetch(getApiUrl("/api/local-editor/hashtags"), {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getLocalAiHeaders() },
        body: JSON.stringify({
          title,
          caption,
          subtitle_text: subtitleTextFromCues(subtitleCues),
          source_metadata: sourceMetadata || metadata.source_metadata || {},
          source_context: metadata.source_context || {},
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok)
        throw new Error(payload.detail || "Could not generate hashtags.");
      const nextHashtags = Array.isArray(payload.hashtags)
        ? payload.hashtags
        : [];
      if (!nextHashtags.length) throw new Error("The AI returned no hashtags.");
      setGeneratedHashtags(nextHashtags);
      onHashtagsChange?.(nextHashtags);
    } catch (error) {
      setHashtagError(error.message || "Could not generate hashtags.");
    } finally {
      setGeneratingHashtags(false);
    }
  };

  const generateClipInfo = async () => {
    setRegeneratingClipInfo(true);
    setClipInfoError("");
    try {
      const response = await fetch(getApiUrl("/api/local-editor/clip-info"), {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getLocalAiHeaders() },
        body: JSON.stringify({
          ...(outputLanguage && { output_language: outputLanguage }),
          ...(!subtitleCues.length && {
            title,
            caption,
            instagram_caption: clipInfo.video_description_for_instagram,
          }),
          subtitle_text: subtitleTextFromCues(subtitleCues),
          trim_start_seconds: finiteNumber(trimStartSeconds),
          trim_end_seconds:
            trimEndSeconds == null
              ? finiteNumber(trimStartSeconds) + duration
              : finiteNumber(trimEndSeconds),
          source_metadata: sourceMetadata || metadata.source_metadata || {},
          source_context: metadata.source_context || {},
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok)
        throw new Error(
          payload.detail || "Could not regenerate clip information.",
        );
      const nextInfo = {
        video_title_for_youtube_short: String(
          payload.video_title_for_youtube_short || "",
        ).trim(),
        video_description_for_tiktok: String(
          payload.video_description_for_tiktok || "",
        ).trim(),
        video_description_for_instagram: String(
          payload.video_description_for_instagram || "",
        ).trim(),
        viral_hook_text: String(payload.viral_hook_text || "").trim(),
      };
      if (Object.values(nextInfo).some((value) => !value))
        throw new Error("The AI returned incomplete clip information.");
      setClipInfo(nextInfo);
      onClipInfoChange?.(nextInfo);
    } catch (error) {
      setClipInfoError(
        error.message || "Could not regenerate clip information.",
      );
    } finally {
      setRegeneratingClipInfo(false);
    }
  };

  if (!title && !caption && duration <= 0 && !hasExplicitHashtags) return null;

  return (
    <section
      className="min-w-0 border-b border-border pb-4"
      aria-label="Clip metadata"
    >
      <p className="mb-2 text-xs font-medium text-muted-foreground">
        Clip details
      </p>
      {title && (
        <h3 className="break-words text-base font-semibold leading-snug text-foreground">
          {title}
        </h3>
      )}
      <div className="mt-3 flex min-w-0 flex-wrap gap-2">
        {duration > 0 && (
          <Badge
            variant="outline"
            className="font-mono text-xs text-muted-foreground"
          >
            {formatDuration(duration)}
          </Badge>
        )}
        {sourceTiming.length > 0 && (
          <div
            className="flex min-w-0 flex-wrap gap-2"
            data-testid="clip-timing-metadata"
            aria-label="Clip source timing"
          >
            {sourceTiming.map((item) => (
              <Badge
                key={item}
                variant="outline"
                className="max-w-full break-all font-mono text-xs text-muted-foreground"
              >
                {item}
              </Badge>
            ))}
          </div>
        )}
        <div
          className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5"
          role="group"
          aria-label="Hashtags"
        >
          {generatedHashtags.map((hashtag) => (
            <Badge
              key={hashtag}
              variant="secondary"
              className="font-mono text-xs"
            >
              {hashtag}
            </Badge>
          ))}
        </div>
      </div>
      <label className="mt-3 block text-xs font-medium text-muted-foreground">
        Title, descriptions and hook language
        <NativeSelect
          className="mt-1.5 w-full"
          aria-label="Clip text language"
          value={outputLanguage}
          disabled={regeneratingClipInfo}
          onChange={(e) => setOutputLanguage(e.target.value)}
        >
          <option value="" disabled={!!metadata.discovery_cut}>
            {metadata.discovery_cut ? "Choose a language" : "Source language"}
          </option>
          {Object.entries(SUBTITLE_LANGUAGES).map(([code, name]) => (
            <option key={code} value={code}>
              {name}
            </option>
          ))}
        </NativeSelect>
      </label>
      <p className="mt-1.5 text-xs text-muted-foreground">
        Regenerating replaces these texts using your AI provider. Subtitles stay
        unchanged.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button
          type="button"
          onClick={generateHashtags}
          disabled={generatingHashtags}
          size="sm"
          variant="outline"
        >
          {generatingHashtags ? (
            <Loader2 size={12} className="animate-spin" />
          ) : (
            <Wand2 size={12} />
          )}
          {generatingHashtags ? "Generating…" : "Generate hashtags"}
        </Button>
        <Button
          type="button"
          onClick={generateClipInfo}
          disabled={
            regeneratingClipInfo ||
            (!!metadata.discovery_cut && !outputLanguage)
          }
          size="sm"
          variant="outline"
        >
          {regeneratingClipInfo ? (
            <Loader2 size={12} className="animate-spin" />
          ) : (
            <Wand2 size={12} />
          )}
          {regeneratingClipInfo
            ? "Regenerating..."
            : "Regenerate clip information"}
        </Button>
        {hashtagError && (
          <p role="alert" className="mt-1.5 text-xs leading-4 text-destructive">
            {hashtagError}
          </p>
        )}
        {clipInfoError && (
          <p role="alert" className="mt-1.5 text-xs leading-4 text-destructive">
            {clipInfoError}
          </p>
        )}
      </div>

      {title && (
        <div className="mt-4 border-t border-border pt-3">
          <div className="mb-1 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <Youtube size={14} className="shrink-0" />
            <span>YouTube Title</span>
          </div>
          <p className="break-words text-sm leading-5 text-foreground">
            {title}
          </p>
        </div>
      )}

      {caption && (
        <div className="mt-4 border-t border-border pt-3">
          <div className="mb-1 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <Video size={14} className="shrink-0" />
            <span>/</span>
            <Instagram size={14} className="shrink-0" />
            <span>Caption</span>
          </div>
          <p className="break-words text-sm leading-5 text-foreground">
            {caption}
          </p>
        </div>
      )}

      <dl className="mt-4 border-t border-border pt-3 text-sm">
        {[
          ["Name", projectName],
          ["Timeline", timelineName],
          ["Source", sourceName],
          ["Source ratio", sourceAspectRatio],
          ["Output ratio", outputAspectRatio],
          ["Resolution", resolution],
          ["Frame rate", `${frameRate || 30} fps`],
          ["Subtitles", `${subtitleCues.length} cues`],
        ].map(([label, value]) => (
          <div
            key={label}
            className="grid grid-cols-[minmax(84px,0.8fr)_minmax(0,1.4fr)] gap-3 border-b border-border py-2 last:border-b-0"
          >
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="min-w-0 break-words text-foreground">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
