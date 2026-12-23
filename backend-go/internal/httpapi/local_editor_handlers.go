package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/mutonby/openshorts/backend-go/internal/domain"
)

func (s *Server) createTranslation(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"detail": "Method not allowed"})
		return
	}
	var payload map[string]any
	if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"detail": "Invalid JSON request body"})
		return
	}
	if strings.TrimSpace(fmt.Sprint(payload["target_language"])) == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"detail": "target_language is required"})
		return
	}
	job, err := s.store.Create(r.Context(), domain.CreateJobInput{
		Kind: "translation",
		Metadata: map[string]any{
			"payload": payload,
			"headers": translationHeaders(r),
		},
	})
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"detail": "Failed to create translation"})
		return
	}
	if err := s.store.AppendLog(r.Context(), job.ID, fmt.Sprintf("Translation %s queued.", job.ID)); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"detail": "Failed to initialize translation"})
		return
	}
	if s.translationRunner != nil {
		go s.runTranslation(job.ID)
	}
	writeJSON(w, http.StatusAccepted, map[string]string{"translationId": job.ID, "status": "queued"})
}

func (s *Server) transcribeLocalEditor(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"detail": "Method not allowed"})
		return
	}
	if s.translationRunner == nil {
		writeJSON(w, http.StatusNotImplemented, map[string]string{"detail": "Python worker is not configured"})
		return
	}
	sourcePath, err := s.saveUploadedFile(r, "file")
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"detail": err.Error()})
		return
	}
	defer os.Remove(sourcePath)
	result, err := s.translationRunner.Run(r.Context(), "local-editor-transcription", "transcribe", map[string]any{"source_path": sourcePath}, translationHeaders(r))
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"detail": fmt.Sprintf("Subtitle generation failed: %s", err)})
		return
	}
	var payload map[string]any
	if err := json.Unmarshal(result, &payload); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"detail": "Invalid transcription worker result"})
		return
	}
	writeJSON(w, http.StatusOK, payload)
}

func (s *Server) transcribeProjectClip(w http.ResponseWriter, r *http.Request, job domain.Job, rawIndex string) {
	if s.translationRunner == nil {
		writeJSON(w, http.StatusNotImplemented, map[string]string{"detail": "Python worker is not configured"})
		return
	}
	clipIndex, err := strconv.Atoi(rawIndex)
	if err != nil || clipIndex < 0 {
		writeJSON(w, http.StatusNotFound, map[string]string{"detail": "Clip not found"})
		return
	}
	var result struct {
		Clips []struct {
			Start               float64 `json:"start"`
			End                 float64 `json:"end"`
			SourceVideoFilename string  `json:"source_video_filename"`
		} `json:"clips"`
	}
	if json.Unmarshal(job.Result, &result) != nil || clipIndex >= len(result.Clips) {
		writeJSON(w, http.StatusNotFound, map[string]string{"detail": "Clip not found"})
		return
	}
	clip := result.Clips[clipIndex]
	if clip.Start < 0 || clip.End <= clip.Start {
		writeJSON(w, http.StatusUnprocessableEntity, map[string]string{"detail": "Clip has no valid source range"})
		return
	}
	root := job.OutputDir
	if strings.TrimSpace(root) == "" {
		root = filepath.Join(s.config.OutputDir, job.ID)
	}
	jobRoot, err := filepath.Abs(root)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"detail": "Could not resolve project cache"})
		return
	}
	sourceFilename := clip.SourceVideoFilename
	if strings.TrimSpace(sourceFilename) == "" {
		sourceFilename = "source.mp4"
	}
	if filepath.Base(sourceFilename) != sourceFilename || !hasVideoExtension(sourceFilename) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"detail": "Invalid cached master filename"})
		return
	}
	sourcePath, err := filepath.Abs(filepath.Join(jobRoot, sourceFilename))
	if err != nil || !safePath(jobRoot, sourcePath) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"detail": "Invalid cached master path"})
		return
	}
	if stream, streamErr := s.discoveryStream(job); streamErr != nil {
		writeJSON(w, 503, map[string]string{"detail": streamErr.Error()})
		return
	} else if stream != "" {
		sourcePath = stream
	} else if _, err := os.Stat(sourcePath); errors.Is(err, os.ErrNotExist) {
		writeJSON(w, http.StatusNotFound, map[string]string{"detail": "Project master is not cached"})
		return
	} else if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"detail": "Could not access project master"})
		return
	}
	workerResult, err := s.translationRunner.Run(r.Context(), fmt.Sprintf("project-%s-clip-%d-transcription", job.ID, clipIndex), "transcribe", map[string]any{
		"source_path":   sourcePath,
		"start_seconds": clip.Start,
		"end_seconds":   clip.End,
	}, translationHeaders(r))
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"detail": fmt.Sprintf("Subtitle generation failed: %s", err)})
		return
	}
	var payload map[string]any
	if err := json.Unmarshal(workerResult, &payload); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"detail": "Invalid transcription worker result"})
		return
	}
	writeJSON(w, http.StatusOK, payload)
}

func (s *Server) transcribeProjectSource(w http.ResponseWriter, r *http.Request, job domain.Job) {
	if s.translationRunner == nil {
		writeJSON(w, http.StatusNotImplemented, map[string]string{"detail": "Python worker is not configured"})
		return
	}

	s.withProjectMaster(w, r, job, "", func(sourcePath string) {
		workerResult, err := s.translationRunner.Run(r.Context(), "project-"+job.ID+"-source-transcription", "transcribe", map[string]any{"source_path": sourcePath}, translationHeaders(r))
		if err != nil {
			writeJSON(w, http.StatusBadGateway, map[string]string{"detail": fmt.Sprintf("Subtitle generation failed: %s", err)})
			return
		}
		var payload map[string]any
		if err := json.Unmarshal(workerResult, &payload); err != nil {
			writeJSON(w, http.StatusBadGateway, map[string]string{"detail": "Invalid subtitle worker result"})
			return
		}
		writeJSON(w, http.StatusOK, payload)
	})
}

func (s *Server) downloadCleanClip(w http.ResponseWriter, r *http.Request, job domain.Job, rawIndex string) {
	clipIndex, err := strconv.Atoi(rawIndex)
	if err != nil || clipIndex < 0 {
		writeJSON(w, http.StatusNotFound, map[string]string{"detail": "Clip not found"})
		return
	}
	var result struct {
		Clips []struct {
			Start               float64 `json:"start"`
			End                 float64 `json:"end"`
			SourceVideoFilename string  `json:"source_video_filename"`
		} `json:"clips"`
	}
	if json.Unmarshal(job.Result, &result) != nil || clipIndex >= len(result.Clips) {
		writeJSON(w, http.StatusNotFound, map[string]string{"detail": "Clip not found"})
		return
	}
	clip := result.Clips[clipIndex]
	if clip.Start < 0 || clip.End <= clip.Start {
		writeJSON(w, http.StatusUnprocessableEntity, map[string]string{"detail": "Clip has no valid source range"})
		return
	}

	s.withProjectMaster(w, r, job, clip.SourceVideoFilename, func(sourcePath string) {
		dir, err := os.MkdirTemp("", "clean-clip-")
		if err != nil {
			writeJSON(w, 500, map[string]string{"detail": "Could not prepare clean clip"})
			return
		}
		defer os.RemoveAll(dir)
		output := filepath.Join(dir, "clip.mp4")
		ctx, cancel := context.WithTimeout(r.Context(), 10*time.Minute)
		defer cancel()
		cmd := exec.CommandContext(ctx, "ffmpeg", "-nostdin", "-v", "error",
			"-abort_on", "empty_output_stream",
			"-ss", strconv.FormatFloat(clip.Start, 'f', 6, 64), "-i", sourcePath,
			"-t", strconv.FormatFloat(clip.End-clip.Start, 'f', 6, 64),
			"-map", "0:v:0", "-map", "0:a:0?", "-map_metadata", "-1", "-map_chapters", "-1",
			"-c:v", "libx264", "-preset", "veryfast", "-crf", "16", "-pix_fmt", "yuv420p",
			"-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", output)
		if err := cmd.Run(); err != nil {
			writeJSON(w, 500, map[string]string{"detail": "Could not export clean clip from master"})
			return
		}
		w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="clip-%d-clean.mp4"`, clipIndex+1))
		w.Header().Set("Cache-Control", "private, no-store")
		http.ServeFile(w, r, output)
	})
}

func (s *Server) withProjectMaster(w http.ResponseWriter, r *http.Request, job domain.Job, sourceFilename string, use func(string)) {
	if strings.TrimSpace(sourceFilename) == "" {
		metadata, _, err := s.loadProjectSourceMetadata(r.Context(), job.ID)
		if err == nil {
			sourceFilename = sourceVideoFilename(metadata)
		}
	}
	if strings.TrimSpace(sourceFilename) == "" {
		sourceFilename = s.sourceVideoFilenameFromResult(r.Context(), job.ID)
	}
	if strings.TrimSpace(sourceFilename) == "" {
		sourceFilename = "source.mp4"
	}
	cleanFilename := filepath.Clean(filepath.FromSlash(strings.ReplaceAll(sourceFilename, "\\", "/")))
	if filepath.IsAbs(cleanFilename) || cleanFilename == "." || cleanFilename == ".." || strings.HasPrefix(cleanFilename, ".."+string(filepath.Separator)) || !hasVideoExtension(filepath.Base(cleanFilename)) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"detail": "Project source filename is invalid"})
		return
	}

	root := strings.TrimSpace(job.OutputDir)
	if root == "" {
		root = s.sourceTranscriptOutputDir(r.Context(), job.ID)
	}
	jobRoot, err := filepath.Abs(root)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"detail": "Could not resolve project source directory"})
		return
	}
	sourcePath, err := filepath.Abs(filepath.Join(jobRoot, cleanFilename))
	if err != nil || !safePath(jobRoot, sourcePath) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"detail": "Invalid project source path"})
		return
	}

	if stream, streamErr := s.discoveryStream(job); streamErr != nil {
		writeJSON(w, 503, map[string]string{"detail": streamErr.Error()})
		return
	} else if stream != "" {
		sourcePath = stream
	} else if info, statErr := os.Stat(sourcePath); statErr == nil {
		if info.IsDir() {
			writeJSON(w, http.StatusBadRequest, map[string]string{"detail": "Project source path is not a video file"})
			return
		}
	} else if errors.Is(statErr, os.ErrNotExist) {
		if s.objectStorage == nil {
			writeJSON(w, http.StatusNotFound, map[string]string{"detail": "Project source video is not cached and object storage is unavailable"})
			return
		}
		uploadDirectory := strings.TrimSpace(s.config.OutputDir)
		if uploadDirectory == "" {
			uploadDirectory = "output"
		}
		uploadDirectory = filepath.Join(uploadDirectory, ".uploads")
		if err := os.MkdirAll(uploadDirectory, 0o755); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"detail": "Could not prepare the source video for processing"})
			return
		}
		temporaryDirectory, err := os.MkdirTemp(uploadDirectory, "project-source-")
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"detail": "Could not prepare the source video for processing"})
			return
		}
		defer os.RemoveAll(temporaryDirectory)
		sourcePath = filepath.Join(temporaryDirectory, filepath.Base(cleanFilename))
		if err := s.objectStorage.DownloadJobMasterArtifact(r.Context(), job.ID, filepath.ToSlash(cleanFilename), sourcePath, 16<<30); err != nil {
			writeJSON(w, http.StatusBadGateway, map[string]string{"detail": "Could not retrieve the project source video from storage"})
			return
		}
	} else if statErr != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"detail": "Could not access the project source video"})
		return
	}

	use(sourcePath)
}

func (s *Server) generateHashtags(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"detail": "Method not allowed"})
		return
	}
	if s.translationRunner == nil {
		writeJSON(w, http.StatusNotImplemented, map[string]string{"detail": "Python worker is not configured"})
		return
	}
	var payload map[string]any
	if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"detail": "Invalid JSON request body"})
		return
	}
	if strings.TrimSpace(fmt.Sprint(payload["title"])) == "" && strings.TrimSpace(fmt.Sprint(payload["caption"])) == "" && strings.TrimSpace(fmt.Sprint(payload["subtitle_text"])) == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"detail": "Clip context is required to generate hashtags."})
		return
	}
	result, err := s.translationRunner.Run(r.Context(), "hashtags", "hashtags", payload, translationHeaders(r))
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"detail": fmt.Sprintf("Hashtag generation failed: %s", err)})
		return
	}
	var response map[string]any
	if err := json.Unmarshal(result, &response); err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"detail": "Invalid hashtag worker result"})
		return
	}
	if hashtags, ok := response["hashtags"].([]any); ok {
		for index, value := range hashtags {
			if hashtag, ok := value.(string); ok {
				hashtags[index] = normalizeHashtag(hashtag)
			}
		}
	}
	writeJSON(w, http.StatusOK, response)
}

func subtitleCueMillisecondValue(value any) float64 {
	parsed, err := strconv.ParseFloat(fmt.Sprint(value), 64)
	if err != nil {
		return -1
	}
	return parsed
}

func subtitleCueIndexValue(value any) (int, bool) {
	parsed, err := strconv.ParseFloat(fmt.Sprint(value), 64)
	if err != nil || parsed != float64(int(parsed)) {
		return 0, false
	}
	return int(parsed), true
}

func (s *Server) generateSubtitleReactions(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"detail": "Method not allowed"})
		return
	}
	if s.translationRunner == nil {
		writeJSON(w, http.StatusNotImplemented, map[string]string{"detail": "Python worker is not configured"})
		return
	}
	var payload struct {
		TrackID string           `json:"track_id"`
		Cues    []map[string]any `json:"cues"`
	}
	if err := json.NewDecoder(r.Body).Decode(&payload); err != nil || strings.TrimSpace(payload.TrackID) == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"detail": "A subtitle track and valid cues are required."})
		return
	}
	validCues := make([]map[string]any, 0, len(payload.Cues))
	validIndexes := make(map[int]struct{}, len(payload.Cues))
	for _, cue := range payload.Cues {
		text := strings.TrimSpace(fmt.Sprint(cue["text"]))
		startMs := subtitleCueMillisecondValue(cue["startMs"])
		endMs := subtitleCueMillisecondValue(cue["endMs"])
		cueIndex, hasCueIndex := subtitleCueIndexValue(cue["index"])
		if text == "<nil>" || text == "" || startMs < 0 || endMs <= startMs || !hasCueIndex || cueIndex < 0 {
			continue
		}
		validCues = append(validCues, cue)
		validIndexes[cueIndex] = struct{}{}
	}
	if len(validCues) == 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"detail": "At least one timed subtitle cue is required."})
		return
	}
	result, err := s.translationRunner.Run(r.Context(), "subtitle-reactions", "subtitle_reactions", map[string]any{
		"track_id": payload.TrackID,
		"cues":     validCues,
	}, translationHeaders(r))
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"detail": fmt.Sprintf("Subtitle reaction generation failed: %s", err)})
		return
	}
	var response struct {
		Reactions []map[string]any `json:"reactions"`
	}
	if err := json.Unmarshal(result, &response); err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"detail": "Invalid subtitle reaction worker result"})
		return
	}
	reactions := make([]map[string]any, 0, len(response.Reactions))
	seenIndexes := make(map[int]struct{}, len(response.Reactions))
	for _, reaction := range response.Reactions {
		cueIndex, ok := subtitleCueIndexValue(reaction["cueIndex"])
		if !ok {
			writeJSON(w, http.StatusBadGateway, map[string]string{"detail": "Subtitle reaction worker returned an invalid cue index"})
			return
		}
		if _, ok := validIndexes[cueIndex]; !ok {
			writeJSON(w, http.StatusBadGateway, map[string]string{"detail": "Subtitle reaction worker returned an unknown cue index"})
			return
		}
		if _, duplicate := seenIndexes[cueIndex]; duplicate {
			writeJSON(w, http.StatusBadGateway, map[string]string{"detail": "Subtitle reaction worker returned duplicate cue reactions"})
			return
		}
		rawEmojis, ok := reaction["emojis"].([]any)
		if !ok || len(rawEmojis) == 0 || len(rawEmojis) > 2 {
			writeJSON(w, http.StatusBadGateway, map[string]string{"detail": "Subtitle reaction worker returned invalid emojis"})
			return
		}
		emojis := make([]string, 0, len(rawEmojis))
		for _, rawEmoji := range rawEmojis {
			emoji, ok := rawEmoji.(string)
			emoji = strings.TrimSpace(emoji)
			if !ok || emoji == "" {
				writeJSON(w, http.StatusBadGateway, map[string]string{"detail": "Subtitle reaction worker returned invalid emojis"})
				return
			}
			emojis = append(emojis, emoji)
		}
		seenIndexes[cueIndex] = struct{}{}
		reactions = append(reactions, map[string]any{"cueIndex": cueIndex, "emojis": emojis})
	}
	if len(reactions) == 0 {
		writeJSON(w, http.StatusBadGateway, map[string]string{"detail": "Subtitle reaction worker returned no usable reactions"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"reactions": reactions})
}

func (s *Server) generateSubtitleCensorDetections(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"detail": "Method not allowed"})
		return
	}
	if s.translationRunner == nil {
		writeJSON(w, http.StatusNotImplemented, map[string]string{"detail": "Python worker is not configured"})
		return
	}
	var payload struct {
		TrackID  string           `json:"track_id"`
		Language string           `json:"language"`
		Cues     []map[string]any `json:"cues"`
	}
	if err := json.NewDecoder(r.Body).Decode(&payload); err != nil || strings.TrimSpace(payload.TrackID) == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"detail": "A subtitle track and valid cues are required."})
		return
	}
	validCues := make([]map[string]any, 0, len(payload.Cues))
	validWords := make(map[int]map[int]struct{}, len(payload.Cues))
	for _, cue := range payload.Cues {
		text := strings.TrimSpace(fmt.Sprint(cue["text"]))
		startMs := subtitleCueMillisecondValue(cue["startMs"])
		endMs := subtitleCueMillisecondValue(cue["endMs"])
		cueIndex, hasCueIndex := subtitleCueIndexValue(cue["index"])
		if text == "<nil>" || text == "" || startMs < 0 || endMs <= startMs || !hasCueIndex || cueIndex < 0 {
			continue
		}
		rawWords, ok := cue["words"].([]any)
		if !ok || len(rawWords) == 0 {
			continue
		}
		words := make([]map[string]any, 0, len(rawWords))
		validIndexes := make(map[int]struct{}, len(rawWords))
		for _, rawWord := range rawWords {
			word, ok := rawWord.(map[string]any)
			if !ok || strings.TrimSpace(fmt.Sprint(word["text"])) == "" {
				continue
			}
			wordIndex, validIndex := subtitleCueIndexValue(word["index"])
			if !validIndex || wordIndex < 0 {
				continue
			}
			words = append(words, word)
			validIndexes[wordIndex] = struct{}{}
		}
		if len(words) == 0 {
			continue
		}
		cue["words"] = words
		validCues = append(validCues, cue)
		validWords[cueIndex] = validIndexes
	}
	if len(validCues) == 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"detail": "At least one subtitle cue with words is required."})
		return
	}
	result, err := s.translationRunner.Run(r.Context(), "subtitle-censor-detections", "subtitle_censor_detections", map[string]any{
		"track_id": payload.TrackID,
		"language": strings.TrimSpace(payload.Language),
		"cues":     validCues,
	}, translationHeaders(r))
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"detail": fmt.Sprintf("Subtitle censor detection failed: %s", err)})
		return
	}
	var response struct {
		Detections []map[string]any `json:"detections"`
	}
	if err := json.Unmarshal(result, &response); err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"detail": "Invalid subtitle censor worker result"})
		return
	}
	categorySet := map[string]struct{}{
		"sexual_content":       {},
		"nudity":               {},
		"adult_services":       {},
		"suggestive_reference": {},
		"other_nsfw":           {},
	}
	detections := make([]map[string]any, 0, len(response.Detections))
	seen := make(map[string]struct{}, len(response.Detections))
	for _, detection := range response.Detections {
		cueIndex, ok := subtitleCueIndexValue(detection["cueIndex"])
		if !ok {
			writeJSON(w, http.StatusBadGateway, map[string]string{"detail": "Subtitle censor worker returned an invalid cue index"})
			return
		}
		wordStart, validStart := subtitleCueIndexValue(detection["wordStartIndex"])
		wordEnd, validEnd := subtitleCueIndexValue(detection["wordEndIndex"])
		validCueWords, cueExists := validWords[cueIndex]
		if !validStart || !validEnd || !cueExists || wordStart < 0 || wordEnd < wordStart {
			writeJSON(w, http.StatusBadGateway, map[string]string{"detail": "Subtitle censor worker returned an invalid word span"})
			return
		}
		if _, ok := validCueWords[wordStart]; !ok {
			writeJSON(w, http.StatusBadGateway, map[string]string{"detail": "Subtitle censor worker returned an unknown word index"})
			return
		}
		if _, ok := validCueWords[wordEnd]; !ok {
			writeJSON(w, http.StatusBadGateway, map[string]string{"detail": "Subtitle censor worker returned an unknown word index"})
			return
		}
		if wordEnd-wordStart >= len(validCueWords) {
			writeJSON(w, http.StatusBadGateway, map[string]string{"detail": "Subtitle censor worker returned an invalid word span"})
			return
		}
		for wordIndex := wordStart; wordIndex <= wordEnd; wordIndex++ {
			if _, ok := validCueWords[wordIndex]; !ok {
				writeJSON(w, http.StatusBadGateway, map[string]string{"detail": "Subtitle censor worker returned a non-contiguous word span"})
				return
			}
		}
		category := strings.TrimSpace(fmt.Sprint(detection["category"]))
		if _, ok := categorySet[category]; !ok {
			writeJSON(w, http.StatusBadGateway, map[string]string{"detail": "Subtitle censor worker returned an unsupported category"})
			return
		}
		confidence, err := strconv.ParseFloat(fmt.Sprint(detection["confidence"]), 64)
		if err != nil || math.IsNaN(confidence) || math.IsInf(confidence, 0) || confidence < 0 || confidence > 1 {
			writeJSON(w, http.StatusBadGateway, map[string]string{"detail": "Subtitle censor worker returned an invalid confidence"})
			return
		}
		key := fmt.Sprintf("%d:%d:%d", cueIndex, wordStart, wordEnd)
		if _, duplicate := seen[key]; duplicate {
			writeJSON(w, http.StatusBadGateway, map[string]string{"detail": "Subtitle censor worker returned duplicate detections"})
			return
		}
		seen[key] = struct{}{}
		detections = append(detections, map[string]any{
			"cueIndex":       cueIndex,
			"wordStartIndex": wordStart,
			"wordEndIndex":   wordEnd,
			"category":       category,
			"confidence":     confidence,
		})
	}
	writeJSON(w, http.StatusOK, map[string]any{"detections": detections})
}

func normalizeHashtag(value string) string {
	return strings.ToLower(strings.TrimSpace(value))
}

func (s *Server) generateClipInfo(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"detail": "Method not allowed"})
		return
	}
	if s.translationRunner == nil {
		writeJSON(w, http.StatusNotImplemented, map[string]string{"detail": "Python worker is not configured"})
		return
	}
	var payload map[string]any
	if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"detail": "Invalid JSON request body"})
		return
	}
	if strings.TrimSpace(fmt.Sprint(payload["title"])) == "" && strings.TrimSpace(fmt.Sprint(payload["caption"])) == "" && strings.TrimSpace(fmt.Sprint(payload["subtitle_text"])) == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"detail": "Clip context is required to regenerate clip information."})
		return
	}
	result, err := s.translationRunner.Run(r.Context(), "clip-info", "clip_info", payload, translationHeaders(r))
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"detail": fmt.Sprintf("Clip information generation failed: %s", err)})
		return
	}
	var response map[string]any
	if err := json.Unmarshal(result, &response); err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"detail": "Invalid clip information worker result"})
		return
	}
	for _, key := range []string{"video_title_for_youtube_short", "video_description_for_tiktok", "video_description_for_instagram", "viral_hook_text"} {
		value, ok := response[key].(string)
		if !ok || strings.TrimSpace(value) == "" {
			writeJSON(w, http.StatusBadGateway, map[string]string{"detail": "Clip information worker returned incomplete metadata"})
			return
		}
	}
	writeJSON(w, http.StatusOK, response)
}

func (s *Server) renderLocalEditor(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"detail": "Method not allowed"})
		return
	}
	propsJSON := r.FormValue("props")
	var props map[string]any
	if err := json.Unmarshal([]byte(propsJSON), &props); err != nil || props == nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"detail": "Invalid render properties."})
		return
	}
	for _, key := range []string{"durationInFrames", "fps", "width", "height"} {
		if _, ok := props[key]; !ok {
			writeJSON(w, http.StatusBadRequest, map[string]string{"detail": "Render properties are missing video metadata."})
			return
		}
	}
	temporaryPath, err := s.saveUploadedFile(r, "file")
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"detail": err.Error()})
		return
	}
	root := s.config.OutputDir
	if root == "" {
		root = "output"
	}
	jobID := fmt.Sprintf("local-editor-%d", time.Now().UnixNano())
	jobOutputDir := filepath.Join(root, jobID)
	if err := os.MkdirAll(jobOutputDir, 0o755); err != nil {
		_ = os.Remove(temporaryPath)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"detail": err.Error()})
		return
	}
	sourceName := "source" + filepath.Ext(temporaryPath)
	sourcePath := filepath.Join(jobOutputDir, sourceName)
	if err := os.Rename(temporaryPath, sourcePath); err != nil {
		_ = os.Remove(temporaryPath)
		_ = os.RemoveAll(jobOutputDir)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"detail": err.Error()})
		return
	}
	props["videoUrl"] = "/videos/" + jobID + "/" + sourceName
	body, _ := json.Marshal(map[string]any{"jobId": jobID, "clipIndex": 0, "props": props})
	request, err := http.NewRequestWithContext(r.Context(), http.MethodPost, strings.TrimRight(s.config.RenderServiceURL, "/")+"/render", strings.NewReader(string(body)))
	if err != nil {
		_ = os.RemoveAll(jobOutputDir)
		writeJSON(w, http.StatusBadGateway, map[string]string{"detail": err.Error()})
		return
	}
	request.Header.Set("Content-Type", "application/json")
	response, err := (&http.Client{Timeout: 30 * time.Second}).Do(request)
	if err != nil {
		_ = os.RemoveAll(jobOutputDir)
		writeJSON(w, http.StatusBadGateway, map[string]string{"detail": fmt.Sprintf("Could not start local video render: %s", err)})
		return
	}
	defer response.Body.Close()
	if response.StatusCode < http.StatusOK || response.StatusCode >= http.StatusMultipleChoices {
		_ = os.RemoveAll(jobOutputDir)
		writeJSON(w, http.StatusBadGateway, map[string]string{"detail": "Could not start local video render"})
		return
	}
	var payload map[string]any
	if err := json.NewDecoder(response.Body).Decode(&payload); err != nil || payload["renderId"] == nil {
		_ = os.RemoveAll(jobOutputDir)
		writeJSON(w, http.StatusBadGateway, map[string]string{"detail": "Render service did not return a render ID."})
		return
	}
	payload["jobId"] = jobID
	w.WriteHeader(http.StatusAccepted)
	_ = json.NewEncoder(w).Encode(payload)
}

func (s *Server) burnLocalEditorSubtitles(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"detail": "Method not allowed"})
		return
	}
	if s.translationRunner == nil {
		writeJSON(w, http.StatusNotImplemented, map[string]string{"detail": "Python worker is not configured"})
		return
	}
	var request struct {
		JobID         string           `json:"job_id"`
		InputFilename string           `json:"input_filename"`
		SubtitleCues  []map[string]any `json:"subtitle_cues"`
		SubtitleStyle map[string]any   `json:"subtitle_style"`
	}
	if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"detail": "Invalid JSON request body"})
		return
	}
	if !strings.HasPrefix(request.JobID, "local-editor-") {
		writeJSON(w, http.StatusBadRequest, map[string]string{"detail": "Invalid local editor render job."})
		return
	}
	if filepath.Base(request.InputFilename) != request.InputFilename || !hasVideoExtension(request.InputFilename) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"detail": "Invalid local editor render filename."})
		return
	}
	if len(request.SubtitleCues) == 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"detail": "At least one subtitle cue is required."})
		return
	}
	root := s.config.OutputDir
	if root == "" {
		root = "output"
	}
	jobRoot, _ := filepath.Abs(filepath.Join(root, request.JobID))
	inputPath, _ := filepath.Abs(filepath.Join(jobRoot, request.InputFilename))
	if !safePath(jobRoot, inputPath) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"detail": "Invalid local editor render filename."})
		return
	}
	if _, err := os.Stat(inputPath); errors.Is(err, os.ErrNotExist) {
		writeJSON(w, http.StatusNotFound, map[string]string{"detail": "Local editor render was not found."})
		return
	}
	result, err := s.translationRunner.Run(r.Context(), "burn-"+request.JobID, "burn_subtitles", map[string]any{
		"job_id": request.JobID, "source_path": inputPath, "input_filename": request.InputFilename,
		"subtitle_cues": request.SubtitleCues, "subtitle_style": request.SubtitleStyle,
	}, nil)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"detail": fmt.Sprintf("Could not burn local subtitles: %s", err)})
		return
	}
	var payload map[string]any
	if err := json.Unmarshal(result, &payload); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"detail": "Invalid subtitle worker result"})
		return
	}
	writeJSON(w, http.StatusOK, payload)
}

func hasVideoExtension(filename string) bool {
	ext := strings.ToLower(filepath.Ext(filename))
	for _, allowed := range []string{".mp4", ".m4v", ".mov", ".webm", ".mkv"} {
		if ext == allowed {
			return true
		}
	}
	return false
}

func (s *Server) runTranslation(id string) {
	ctx := context.Background()
	job, ok := s.store.Get(ctx, id)
	if !ok {
		return
	}
	if _, err := s.store.Transition(ctx, id, domain.JobStatusProcessing, ""); err != nil {
		return
	}
	_ = s.store.AppendLog(ctx, id, "Translation started by worker.")
	payload, _ := job.Metadata["payload"].(map[string]any)
	headerValues := make(map[string]string)
	switch headers := job.Metadata["headers"].(type) {
	case map[string]string:
		for key, value := range headers {
			headerValues[key] = value
		}
	case map[string]any:
		for key, value := range headers {
			headerValues[key] = fmt.Sprint(value)
		}
	}
	result, err := s.translationRunner.Run(ctx, id, "translation", payload, headerValues)
	if err != nil {
		_ = s.store.AppendLog(ctx, id, fmt.Sprintf("Execution error: %s", err))
		_, _ = s.store.Transition(ctx, id, domain.JobStatusFailed, err.Error())
		return
	}
	if err := s.store.SetResult(ctx, id, result); err != nil {
		_, _ = s.store.Transition(ctx, id, domain.JobStatusFailed, err.Error())
		return
	}
	_, _ = s.store.Transition(ctx, id, domain.JobStatusCompleted, "")
}

func (s *Server) saveUploadedFile(r *http.Request, field string) (string, error) {
	file, header, err := r.FormFile(field)
	if err != nil {
		return "", errors.New("Please upload a video file.")
	}
	defer file.Close()
	root := s.config.OutputDir
	if root == "" {
		root = "output"
	}
	uploadDir := filepath.Join(root, ".uploads")
	if err := os.MkdirAll(uploadDir, 0o755); err != nil {
		return "", errors.New("could not create upload directory")
	}
	temporary, err := os.CreateTemp(uploadDir, "local-editor-*"+filepath.Ext(filepath.Base(header.Filename)))
	if err != nil {
		return "", errors.New("could not create upload file")
	}
	path := temporary.Name()
	if _, err := io.Copy(temporary, file); err != nil {
		_ = temporary.Close()
		_ = os.Remove(path)
		return "", errors.New("could not save uploaded file")
	}
	if err := temporary.Close(); err != nil {
		_ = os.Remove(path)
		return "", errors.New("could not close uploaded file")
	}
	return path, nil
}

func (s *Server) translationStatus(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"detail": "Method not allowed"})
		return
	}
	id := strings.TrimPrefix(r.URL.Path, "/api/translation/")
	job, ok := s.store.Get(r.Context(), id)
	if !ok || id == "" || job.Kind != "translation" {
		writeJSON(w, http.StatusNotFound, map[string]string{"detail": "Translation job not found"})
		return
	}
	status := map[domain.JobStatus]string{
		domain.JobStatusQueued:     "queued",
		domain.JobStatusProcessing: "running",
		domain.JobStatusCompleted:  "done",
		domain.JobStatusFailed:     "error",
	}[job.Status]
	response := map[string]any{"translationId": id, "status": status}
	if len(job.Result) > 0 {
		var result map[string]any
		if json.Unmarshal(job.Result, &result) == nil {
			for key, value := range result {
				response[key] = value
			}
		}
	}
	if job.Error != "" {
		response["error"] = job.Error
	}
	writeJSON(w, http.StatusOK, response)
}

func translationHeaders(r *http.Request) map[string]string {
	allowed := []string{
		"X-AI-Provider", "X-AI-Api-Key", "X-Gemini-Key", "X-AI-Base-Url",
		"X-AI-Model", "X-AI-Analyze-Model", "X-AI-Vision-Model", "X-AI-Image-Model",
		"X-AI-Reasoning-Effort", "X-AI-Analyze-Reasoning-Effort", "X-AI-Vision-Reasoning-Effort",
		"X-AI-Transcription-Model", "X-AI-Transcription-Language", "X-AI-Transcription-OpenRouter-Provider",
		"X-Clip-Analysis-Provider", "X-Clip-Ollama-Base-Url", "X-Clip-Ollama-Model",
	}
	result := make(map[string]string)
	for _, key := range allowed {
		if value := r.Header.Get(key); value != "" {
			result[key] = value
		}
	}
	return result
}
