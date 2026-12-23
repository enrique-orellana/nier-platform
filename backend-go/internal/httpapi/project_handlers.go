package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/mutonby/openshorts/backend-go/internal/domain"
	"github.com/mutonby/openshorts/backend-go/internal/jobs"
	"github.com/mutonby/openshorts/backend-go/internal/versions"
)

func (s *Server) projectRoutes(w http.ResponseWriter, r *http.Request) {
	parts := strings.Split(strings.Trim(strings.TrimPrefix(r.URL.Path, "/api/projects/"), "/"), "/")
	if len(parts) == 0 || parts[0] == "" {
		writeJSON(w, http.StatusNotFound, map[string]string{"detail": "Not found"})
		return
	}
	jobID := parts[0]
	if len(parts) == 2 && parts[1] == "source-transcript" {
		s.projectSourceTranscript(w, r, jobID)
		return
	}
	if len(parts) == 3 && parts[1] == "source-transcript" && parts[2] == "transcribe" {
		if r.Method != http.MethodPost {
			writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"detail": "Method not allowed"})
			return
		}
		if !validProjectJobID(jobID) {
			writeJSON(w, http.StatusNotFound, map[string]string{"detail": "Project not found"})
			return
		}
		job, exists := s.store.Get(r.Context(), jobID)
		if !exists {
			writeJSON(w, http.StatusNotFound, map[string]string{"detail": "Project not found"})
			return
		}
		s.transcribeProjectSource(w, r, job)
		return
	}
	if len(parts) == 3 && parts[1] == "clips" && r.Method == http.MethodDelete {
		s.deleteProjectClip(w, r, parts[0], parts[2])
		return
	}
	job, exists := s.store.Get(r.Context(), jobID)
	if !exists {
		writeJSON(w, http.StatusNotFound, map[string]string{"detail": "Project not found"})
		return
	}
	switch {
	case r.Method == http.MethodPost && len(parts) == 2 && parts[1] == "rediscover":
		s.rediscoverProjectClips(w, r, job)
	case r.Method == http.MethodGet && len(parts) == 2 && parts[1] == "statuses":
		s.getProjectStatuses(w, r, jobID)
	case len(parts) == 2 && parts[1] == "audit":
		if r.Method != http.MethodGet {
			writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"detail": "Method not allowed"})
			return
		}
		s.getProjectAudit(w, r, jobID)
	case r.Method == http.MethodGet && len(parts) == 4 && parts[1] == "clips" && parts[3] == "clean.mp4":
		s.downloadCleanClip(w, r, job, parts[2])
	case r.Method == http.MethodPost && len(parts) == 4 && parts[1] == "clips" && parts[3] == "transcribe":
		s.transcribeProjectClip(w, r, job, parts[2])
	case r.Method == http.MethodPatch && len(parts) == 4 && parts[1] == "clips" && parts[3] == "status":
		s.updateProjectStatus(w, r, job, parts[2])
	case r.Method == http.MethodPatch && len(parts) == 4 && parts[1] == "clips" && parts[3] == "metadata":
		s.updateProjectClipMetadata(w, r, job, parts[2])
	case r.Method == http.MethodDelete && len(parts) == 1:
		s.deleteProject(w, r, jobID)
	default:
		writeJSON(w, http.StatusNotFound, map[string]string{"detail": "Not found"})
	}
}

func (s *Server) rediscoverProjectClips(w http.ResponseWriter, r *http.Request, sourceJob domain.Job) {
	if sourceJob.Kind != "clip-generation" {
		writeJSON(w, http.StatusNotFound, map[string]string{"detail": "Project not found"})
		return
	}
	if sourceJob.Status != domain.JobStatusClipsReady && sourceJob.Status != domain.JobStatusCompleted {
		writeJSON(w, http.StatusConflict, map[string]string{"detail": "Wait for this project to finish before finding clips again."})
		return
	}
	if err := validateClipAnalysisSelection(r); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"detail": err.Error()})
		return
	}
	var request struct {
		ClipCount      int    `json:"clip_count"`
		SpokenLanguage string `json:"spoken_language"`
		LayoutFormat   string `json:"layout_format"`
		FacecamSize    string `json:"facecam_size"`
	}
	if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"detail": "Invalid JSON request body"})
		return
	}
	if request.ClipCount < 1 || request.ClipCount > 15 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"detail": "clip_count must be between 1 and 15"})
		return
	}
	spokenLanguage := strings.ToLower(strings.TrimSpace(request.SpokenLanguage))
	if spokenLanguage == "" {
		spokenLanguage = "auto"
	}
	if !validRediscoveryLanguage(spokenLanguage) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"detail": "spoken_language must be auto or a two-letter language code"})
		return
	}
	layoutFormat, facecamSize, err := normalizeProcessLayoutOptions(request.LayoutFormat, request.FacecamSize)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"detail": err.Error()})
		return
	}

	projectMetadata, _, err := s.loadProjectSourceMetadata(r.Context(), sourceJob.ID)
	if err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"detail": "Project source metadata is unavailable"})
		return
	}
	transcript := sourceTranscriptFromMetadata(projectMetadata)
	if len(transcript) == 0 {
		transcript = s.sourceTranscriptFromResult(r.Context(), sourceJob.ID)
	}
	if len(transcript) == 0 {
		writeJSON(w, http.StatusConflict, map[string]string{"detail": "This project has no saved source transcript to reuse."})
		return
	}
	duration := sourceTranscriptDuration(projectMetadata)
	if err := validateSourceTranscript(transcript, duration); err != nil {
		writeJSON(w, http.StatusConflict, map[string]string{"detail": "The saved source transcript is invalid and cannot be reused."})
		return
	}

	outputRoot := s.config.OutputDir
	if outputRoot == "" {
		outputRoot = "output"
	}
	projectOutputDir := s.sourceTranscriptOutputDir(r.Context(), sourceJob.ID)
	sourcePath := ""
	if sourceJob.Metadata["discovery_scope"] == nil {
		sourcePath = projectSourcePathForRediscovery(projectOutputDir, sourceVideoFilename(projectMetadata))
	}
	sourceObject, _ := projectMetadata["source_object"].(map[string]any)
	if len(sourceObject) == 0 {
		sourceObject, _ = sourceJob.Metadata["source_object"].(map[string]any)
	}
	if sourcePath == "" && len(sourceObject) == 0 && s.objectStorage == nil {
		writeJSON(w, http.StatusConflict, map[string]string{"detail": "The saved source video is unavailable for clip rediscovery."})
		return
	}

	contextURL := firstString(projectMetadata, "source_url")
	if contextURL == "" {
		contextURL = sourceJob.SourceURL
	}
	sourceContextRecord := map[string]any{
		"source_url":            contextURL,
		"source_metadata":       projectMetadata["source_metadata"],
		"source_context":        projectMetadata["source_context"],
		"source_context_status": projectMetadata["source_context_status"],
		"source_context_error":  projectMetadata["source_context_error"],
	}
	if sourceContextRecord["source_context_status"] == nil {
		sourceContextRecord["source_context_status"] = "unavailable"
	}
	videoTitle := strings.TrimSpace(firstString(projectMetadata, "video_title"))
	if videoTitle == "" {
		if clip := firstProjectClip(projectMetadata); clip != nil {
			videoTitle = firstString(clip, "title", "video_title_for_youtube_short")
		}
	}

	clipMetadata := map[string]any{
		"defer_render":            true,
		"reuse_source_transcript": true,
		"source_parent_job_id":    sourceJob.ID,
		"source_url":              contextURL,
		"layout_format":           layoutFormat,
		"facecam_size":            facecamSize,
	}
	if sourcePath != "" {
		clipMetadata["source_path"] = sourcePath
	}
	if len(sourceObject) > 0 {
		clipMetadata["source_object"] = sourceObject
	}
	// A re-analysis inherits the immutable video reference, not the approved cut.
	if sourceJob.Metadata["discovery_scope"] != nil {
		if s.discovery == nil {
			writeJSON(w, 409, map[string]string{"detail": "Discovery is unavailable"})
			return
		}
		key, tag := s.discovery.masterSource(sourceJob)
		if tag == "" {
			writeJSON(w, 409, map[string]string{"detail": "Discovery source unavailable"})
			return
		}
		plan, _ := sourceJob.Metadata["approved_cut"].(map[string]any)
		if plan == nil {
			plan, _ = sourceJob.Metadata["discovery_version"].(map[string]any)
		}
		clipMetadata["discovery_scope"] = sourceJob.Metadata["discovery_scope"]
		clipMetadata["discovery_version"] = map[string]any{"etag": tag, "source_digest": plan["source_digest"], "size_bytes": plan["size_bytes"]}
		clipMetadata["source_object"] = map[string]any{"bucket": s.discovery.cloud.SourceBucketName(), "key": key}
		sourceObject = nil
	}

	job, err := s.store.Create(r.Context(), domain.CreateJobInput{
		Kind:      "clip-generation",
		ClipCount: request.ClipCount,
		OutputDir: filepath.Join(outputRoot, "pending"),
		Metadata:  clipMetadata,
	})
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"detail": "Failed to create clip rediscovery job"})
		return
	}
	jobOutputDir := filepath.Join(outputRoot, job.ID)
	if err := s.store.SetOutputDir(r.Context(), job.ID, jobOutputDir); err != nil {
		_, _ = s.store.Transition(r.Context(), job.ID, domain.JobStatusFailed, err.Error())
		writeJSON(w, http.StatusInternalServerError, map[string]string{"detail": "Failed to initialize clip rediscovery job"})
		return
	}
	if err := os.MkdirAll(jobOutputDir, 0o755); err != nil {
		_, _ = s.store.Transition(r.Context(), job.ID, domain.JobStatusFailed, err.Error())
		writeJSON(w, http.StatusInternalServerError, map[string]string{"detail": "Failed to prepare clip rediscovery job"})
		return
	}
	inputPath := filepath.Join(jobOutputDir, "rediscovery-input.json")
	inputPayload := map[string]any{
		"transcript":                         transcript,
		"source_context_record":              sourceContextRecord,
		"source_subtitle_tracks":             projectMetadata["source_subtitle_tracks"],
		"source_transcript_use_word_timings": projectMetadata["source_transcript_use_word_timings"],
		"video_title":                        videoTitle,
		"analysis_language":                  spokenLanguage,
		"source_object":                      sourceObject,
		"rediscovered_from_project_id":       sourceJob.ID,
	}
	encodedInput, err := json.Marshal(inputPayload)
	if err != nil {
		_, _ = s.store.Transition(r.Context(), job.ID, domain.JobStatusFailed, err.Error())
		writeJSON(w, http.StatusInternalServerError, map[string]string{"detail": "Failed to encode the saved transcript for clip rediscovery"})
		return
	}
	if err := writeJSONFileAtomic(inputPath, encodedInput); err != nil {
		_, _ = s.store.Transition(r.Context(), job.ID, domain.JobStatusFailed, err.Error())
		writeJSON(w, http.StatusInternalServerError, map[string]string{"detail": "Failed to prepare the saved transcript for clip rediscovery"})
		return
	}
	if err := s.store.AppendLog(r.Context(), job.ID, "Clip rediscovery queued with the project's saved transcript; transcription and subtitle generation will be skipped."); err != nil {
		_, _ = s.store.Transition(r.Context(), job.ID, domain.JobStatusFailed, err.Error())
		writeJSON(w, http.StatusInternalServerError, map[string]string{"detail": "Failed to initialize clip rediscovery job"})
		return
	}
	s.setRuntimeMetadata(job.ID, map[string]any{"headers": translationHeaders(r)})
	if s.scheduler != nil {
		if err := s.scheduler.Submit(r.Context(), job.ID); err != nil {
			s.releaseRuntimeMetadata(job.ID)
			_, _ = s.store.Transition(r.Context(), job.ID, domain.JobStatusFailed, err.Error())
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"detail": "Job scheduler unavailable"})
			return
		}
	} else if s.runner != nil {
		go func() { _ = s.runner.RunOnce(context.Background(), job.ID) }()
	}
	writeJSON(w, http.StatusAccepted, map[string]string{"job_id": job.ID, "status": string(job.Status)})
}

func projectSourcePathForRediscovery(outputDir, filename string) string {
	if strings.TrimSpace(filename) == "" {
		filename = "source.mp4"
	}
	relative := filepath.Clean(filepath.FromSlash(filename))
	if filepath.IsAbs(relative) || relative == "." || relative == ".." || strings.HasPrefix(relative, ".."+string(filepath.Separator)) {
		return ""
	}
	root, err := filepath.Abs(outputDir)
	if err != nil {
		return ""
	}
	path, err := filepath.Abs(filepath.Join(root, relative))
	if err != nil {
		return ""
	}
	resolvedRoot, err := filepath.EvalSymlinks(root)
	if err != nil {
		return ""
	}
	resolvedPath, err := filepath.EvalSymlinks(path)
	if err != nil {
		return ""
	}
	contained, err := filepath.Rel(resolvedRoot, resolvedPath)
	if err != nil || contained == ".." || strings.HasPrefix(contained, ".."+string(filepath.Separator)) {
		return ""
	}
	info, err := os.Stat(resolvedPath)
	if err != nil || !info.Mode().IsRegular() {
		return ""
	}
	return resolvedPath
}

func firstProjectClip(metadata map[string]any) map[string]any {
	clips, _ := metadata["shorts"].([]any)
	if len(clips) == 0 {
		clips, _ = metadata["clips"].([]any)
	}
	if len(clips) == 0 {
		return nil
	}
	clip, _ := clips[0].(map[string]any)
	return clip
}

func validRediscoveryLanguage(language string) bool {
	if language == "auto" {
		return true
	}
	if len(language) != 2 {
		return false
	}
	for _, character := range language {
		if character < 'a' || character > 'z' {
			return false
		}
	}
	return true
}

func (s *Server) getProjectAudit(w http.ResponseWriter, r *http.Request, jobID string) {
	events, err := s.store.ListAuditEvents(r.Context(), jobID)
	if err != nil {
		if errors.Is(err, jobs.ErrJobNotFound) {
			writeJSON(w, http.StatusNotFound, map[string]string{"detail": "Project not found"})
			return
		}
		writeJSON(w, http.StatusInternalServerError, map[string]string{"detail": err.Error()})
		return
	}

	allowlist := s.config.AuditBodyHostAllowlist
	if allowlist == nil {
		allowlist = []string{}
	}
	eventPayloads := make([]map[string]any, 0, len(events))
	for _, event := range events {
		eventPayloads = append(eventPayloads, map[string]any{
			"id":                    event.ID,
			"job_id":                event.JobID,
			"sequence":              event.Sequence,
			"category":              event.Category,
			"name":                  event.Name,
			"status":                event.Status,
			"provider":              event.Provider,
			"host":                  event.Host,
			"path":                  event.Path,
			"method":                event.Method,
			"http_status":           event.HTTPStatus,
			"request_bytes":         event.RequestBytes,
			"response_bytes":        event.ResponseBytes,
			"started_at":            formatAuditTime(event.StartedAt),
			"finished_at":           formatAuditTime(event.FinishedAt),
			"duration_ms":           event.DurationMS,
			"detail":                event.Detail,
			"error":                 event.Error,
			"request_body":          event.RequestBody,
			"response_body":         event.ResponseBody,
			"request_content_type":  event.RequestContentType,
			"response_content_type": event.ResponseContentType,
			"capture_mode":          event.CaptureMode,
			"metadata":              event.Metadata,
		})
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"job_id": jobID,
		"policy": map[string]any{
			"body_allowlist":       allowlist,
			"non_allowlisted_mode": "metadata_only",
			"binary_mode":          "metadata_only",
			"body_truncated":       false,
		},
		"events": eventPayloads,
	})
}

func formatAuditTime(value time.Time) string {
	if value.IsZero() {
		return ""
	}
	return value.Format(time.RFC3339Nano)
}

func (s *Server) projectHistory(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"detail": "Method not allowed"})
		return
	}
	limit := 48
	if value := r.URL.Query().Get("limit"); value != "" {
		parsed, err := strconv.Atoi(value)
		if err != nil || parsed < 1 || parsed > 100 {
			writeJSON(w, http.StatusBadRequest, map[string]string{"detail": "limit must be between 1 and 100"})
			return
		}
		limit = parsed
	}
	root := s.config.OutputDir
	if root == "" {
		root = "output"
	}
	entries, err := os.ReadDir(root)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"detail": err.Error()})
		return
	}
	type projectEntry struct {
		Project map[string]any
		ModTime time.Time
	}
	projects := make([]projectEntry, 0)
	seenProjects := make(map[string]bool)
	if jobs, listErr := s.store.ListByKind(r.Context(), "clip-generation"); listErr == nil {
		for _, job := range jobs {
			name, discovery := job.Metadata["discovery_title"].(string)
			if discovery {
				seenProjects[job.ID] = true
			}
			clips, createdAt, ok := s.readPersistedProjectClips(job)
			if !ok || (discovery && len(clips) == 0) {
				continue
			}
			seenProjects[job.ID] = true
			title := ""
			if discovery {
				title = name
			} else if len(clips) > 0 {
				title = firstString(clips[0], "title", "video_title_for_youtube_short")
			}
			projects = append(projects, projectEntry{Project: map[string]any{"job_id": job.ID, "title": title, "description": "", "created_at": createdAt.Format(time.RFC3339Nano), "clips": clips, "source_metadata": sourceMetadataFromClips(clips)}, ModTime: createdAt})
		}
	}
	for _, entry := range entries {
		if !entry.IsDir() || strings.HasPrefix(entry.Name(), ".") {
			continue
		}
		if seenProjects[entry.Name()] {
			continue
		}
		clips, createdAt, ok := s.readProjectClips(entry.Name())
		if !ok {
			continue
		}
		title := ""
		if len(clips) > 0 {
			title = firstString(clips[0], "title", "video_title_for_youtube_short")
		}
		projects = append(projects, projectEntry{Project: map[string]any{"job_id": entry.Name(), "title": title, "description": "", "created_at": createdAt.Format(time.RFC3339Nano), "clips": clips, "source_metadata": sourceMetadataFromClips(clips)}, ModTime: createdAt})
	}
	sort.Slice(projects, func(i, j int) bool { return projects[i].ModTime.After(projects[j].ModTime) })
	if len(projects) > limit {
		projects = projects[:limit]
	}
	result := make([]map[string]any, 0, len(projects))
	for _, project := range projects {
		result = append(result, project.Project)
	}
	writeJSON(w, http.StatusOK, map[string]any{"projects": result, "total": len(result)})
}

func sourceMetadataFromClips(clips []map[string]any) map[string]any {
	if len(clips) == 0 {
		return nil
	}
	metadata, _ := clips[0]["source_metadata"].(map[string]any)
	return metadata
}

func (s *Server) projectClips(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"detail": "Method not allowed"})
		return
	}
	jobID := strings.Trim(strings.TrimPrefix(r.URL.Path, "/api/projects/clips/"), "/")
	if job, exists := s.store.Get(r.Context(), jobID); exists {
		if clips, _, ok := s.readPersistedProjectClips(job); ok {
			writeJSON(w, http.StatusOK, map[string]any{"clips": clips})
			return
		}
	}
	clips, _, ok := s.readProjectClips(jobID)
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]string{"detail": "Project not found"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"clips": clips})
}

func (s *Server) readPersistedProjectClips(job domain.Job) ([]map[string]any, time.Time, bool) {
	resultBytes := s.decorateDeferredClipResult(context.Background(), job)
	if len(resultBytes) == 0 {
		return nil, time.Time{}, false
	}
	var payload map[string]any
	if json.Unmarshal(resultBytes, &payload) != nil {
		return nil, time.Time{}, false
	}
	var result struct {
		Clips []map[string]any `json:"clips"`
	}
	if json.Unmarshal(resultBytes, &result) != nil || len(result.Clips) == 0 {
		return nil, time.Time{}, false
	}
	sourceMetadata, _ := payload["source_metadata"].(map[string]any)
	masterDuration := sourceDurationFromMetadata(payload)
	if len(sourceMetadata) == 0 || masterDuration <= 0 {
		root := s.config.OutputDir
		if root == "" {
			root = "output"
		}
		if metadataPath, pathErr := firstMetadataPath(filepath.Join(root, job.ID)); pathErr == nil {
			if metadataBytes, err := os.ReadFile(metadataPath); err == nil {
				var metadata map[string]any
				if json.Unmarshal(metadataBytes, &metadata) == nil {
					if len(sourceMetadata) == 0 {
						sourceMetadata, _ = metadata["source_metadata"].(map[string]any)
					}
					if masterDuration <= 0 {
						masterDuration = sourceDurationFromMetadata(metadata)
					}
				}
			}
		}
	}
	visibleClips := make([]map[string]any, 0, len(result.Clips))
	for index, clip := range result.Clips {
		if projectClipDeleted(clip) || clip["discovery_hidden"] == true || (job.Metadata["discovery_source"] != nil && clip["discovery_cut"] == nil) {
			continue
		}
		clip["index"] = index
		if len(sourceMetadata) > 0 {
			clip["source_metadata"] = sourceMetadata
		}
		if layoutFormat, ok := clip["layout_format"].(string); !ok || strings.TrimSpace(layoutFormat) == "" {
			if inheritedLayout, inheritedOK := job.Metadata["layout_format"].(string); inheritedOK && strings.TrimSpace(inheritedLayout) != "" {
				clip["layout_format"] = inheritedLayout
			}
		}
		if facecamSize, ok := clip["facecam_size"].(string); !ok || strings.TrimSpace(facecamSize) == "" {
			if inheritedSize, inheritedOK := job.Metadata["facecam_size"].(string); inheritedOK && strings.TrimSpace(inheritedSize) != "" {
				clip["facecam_size"] = inheritedSize
			}
		}
		clipID := clipArtifactID(job.ID, clip)
		if filename, ok := clip["video_filename"].(string); ok && filename != "" {
			clip["video_url"] = s.directClipArtifactURL(job.ID, clipID, filename)
		}
		if sourceFilename, ok := clip["source_video_filename"].(string); ok && sourceFilename != "" {
			clip["source_video_url"] = s.directMasterArtifactURL(job.ID, sourceFilename)
		}
		clip["job_id"] = job.ID
		if masterDuration > 0 {
			clip["master_duration"] = masterDuration
		}
		visibleClips = append(visibleClips, clip)
	}
	createdAt := job.CreatedAt
	if createdAt.IsZero() {
		createdAt = job.UpdatedAt
	}
	if createdAt.IsZero() {
		createdAt = time.Now().UTC()
	}
	return visibleClips, createdAt, true
}

func projectClipDeleted(clip map[string]any) bool {
	deleted, _ := clip["deleted"].(bool)
	return deleted
}

func (s *Server) directArtifactURL(jobID, filename string) string {
	return s.directClipArtifactURL(jobID, jobID, filename)
}

func clipArtifactID(jobID string, clip map[string]any) string {
	if renderJobID, ok := clip["render_job_id"].(string); ok && strings.TrimSpace(renderJobID) != "" {
		return strings.TrimSpace(renderJobID)
	}
	return jobID
}

func (s *Server) persistClipRenderJobID(ctx context.Context, jobID string, clipIndex int, renderJobID string) error {
	s.projectClipMutationMu.Lock()
	defer s.projectClipMutationMu.Unlock()
	return s.persistClipRenderJobIDLocked(ctx, jobID, clipIndex, renderJobID)
}

func (s *Server) persistClipRenderJobIDLocked(ctx context.Context, jobID string, clipIndex int, renderJobID string) error {
	renderJobID = strings.TrimSpace(renderJobID)
	if renderJobID == "" {
		return nil
	}
	deleted, err := s.projectClipIsDeleted(ctx, jobID, clipIndex)
	if err != nil {
		return err
	}
	if deleted {
		return errors.New("clip is being deleted or has already been deleted")
	}
	job, ok := s.store.Get(ctx, jobID)
	if !ok || len(job.Result) == 0 {
		return nil
	}
	var payload map[string]any
	if err := json.Unmarshal(job.Result, &payload); err != nil {
		return err
	}
	clips, ok := payload["clips"].([]any)
	if !ok || clipIndex < 0 || clipIndex >= len(clips) {
		return nil
	}
	clip, ok := clips[clipIndex].(map[string]any)
	if !ok {
		return nil
	}
	clip["render_job_id"] = renderJobID
	updated, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	return s.store.SetResult(ctx, jobID, updated)
}

func (s *Server) directClipArtifactURL(jobID, clipID, filename string) string {
	if s.artifactURLOverride != nil {
		return s.artifactURLOverride(jobID, filename)
	}
	if s.objectStorage != nil {
		key := jobID + "/clips/" + clipID + "/" + filename
		if directURL, err := s.objectStorage.DirectObjectURL(context.Background(), key, 2*time.Hour); err == nil {
			return directURL
		}
	}
	return "/videos/" + jobID + "/" + filename
}

func (s *Server) directMasterArtifactURL(jobID, filename string) string {
	if s.artifactURLOverride != nil {
		return s.artifactURLOverride(jobID, filename)
	}
	if s.objectStorage != nil {
		key := jobID + "/master/" + filename
		if directURL, err := s.objectStorage.DirectObjectURL(context.Background(), key, 2*time.Hour); err == nil {
			return directURL
		}
	}
	return "/videos/" + jobID + "/" + filename
}

func (s *Server) readProjectClips(jobID string) ([]map[string]any, time.Time, bool) {
	root := s.config.OutputDir
	if root == "" {
		root = "output"
	}
	metadataFiles, err := filepath.Glob(filepath.Join(root, jobID, "*_metadata.json"))
	if err != nil || len(metadataFiles) == 0 {
		return nil, time.Time{}, false
	}
	contents, err := os.ReadFile(metadataFiles[0])
	if err != nil {
		return nil, time.Time{}, false
	}
	var data struct {
		Shorts                []map[string]any `json:"shorts"`
		SourceMetadata        map[string]any   `json:"source_metadata"`
		SourceDurationSeconds float64          `json:"source_duration_seconds"`
		VideoDuration         float64          `json:"video_duration"`
		SourceAsset           struct {
			Probe struct {
				DurationSeconds float64 `json:"duration_seconds"`
			} `json:"probe"`
		} `json:"source_asset"`
	}
	if json.Unmarshal(contents, &data) != nil {
		return nil, time.Time{}, false
	}
	masterDuration := data.SourceDurationSeconds
	if masterDuration <= 0 {
		masterDuration = data.VideoDuration
	}
	if masterDuration <= 0 {
		masterDuration = data.SourceAsset.Probe.DurationSeconds
	}
	visibleClips := make([]map[string]any, 0, len(data.Shorts))
	for index, clip := range data.Shorts {
		if projectClipDeleted(clip) || clip["discovery_hidden"] == true {
			continue
		}
		clip["index"] = index
		if len(data.SourceMetadata) > 0 {
			clip["source_metadata"] = data.SourceMetadata
		}
		if filename, ok := clip["video_filename"].(string); ok && filename != "" {
			clipID := clipArtifactID(jobID, clip)
			clip["video_url"] = s.directClipArtifactURL(jobID, clipID, filename)
		}
		if sourceFilename, ok := clip["source_video_filename"].(string); ok && sourceFilename != "" {
			clip["source_video_url"] = s.directMasterArtifactURL(jobID, sourceFilename)
		}
		clip["job_id"] = jobID
		if masterDuration > 0 {
			clip["master_duration"] = masterDuration
		}
		visibleClips = append(visibleClips, clip)
	}
	info, err := os.Stat(metadataFiles[0])
	if err != nil {
		return visibleClips, time.Now().UTC(), true
	}
	return visibleClips, info.ModTime().UTC(), true
}

func (s *Server) getProjectStatuses(w http.ResponseWriter, r *http.Request, jobID string) {
	statuses, err := s.store.GetClipStatuses(r.Context(), jobID)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"detail": err.Error()})
		return
	}
	clips := make(map[string]any, len(statuses))
	for index, status := range statuses {
		clips[strconv.Itoa(index)] = map[string]any{
			"status":     status.Status,
			"updated_at": status.UpdatedAt.Format(time.RFC3339Nano),
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"clips": clips})
}

func (s *Server) updateProjectStatus(w http.ResponseWriter, r *http.Request, job domain.Job, rawIndex string) {
	s.projectClipMutationMu.Lock()
	defer s.projectClipMutationMu.Unlock()
	clipIndex, err := strconv.Atoi(rawIndex)
	if err != nil || clipIndex < 0 {
		writeJSON(w, http.StatusNotFound, map[string]string{"detail": "Clip not found"})
		return
	}
	deleted, err := s.projectClipIsDeleted(r.Context(), job.ID, clipIndex)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"detail": "Could not verify clip availability"})
		return
	}
	if deleted {
		writeJSON(w, http.StatusNotFound, map[string]string{"detail": "Clip not found"})
		return
	}
	var result struct {
		Clips []any `json:"clips"`
	}
	if json.Unmarshal(job.Result, &result) != nil || clipIndex >= len(result.Clips) {
		writeJSON(w, http.StatusNotFound, map[string]string{"detail": "Clip not found"})
		return
	}
	var request struct {
		Status string `json:"status"`
	}
	if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"detail": "Invalid JSON request body"})
		return
	}
	allowed := map[string]bool{"not_reviewed": true, "reviewing": true, "editing": true, "edited": true, "discarded": true, "published": true}
	if !allowed[request.Status] {
		writeJSON(w, http.StatusUnprocessableEntity, map[string]string{"detail": "Invalid clip status"})
		return
	}
	status, err := s.store.SetClipStatus(r.Context(), job.ID, clipIndex, request.Status)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"detail": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"job_id": job.ID, "clip_index": clipIndex, "status": status.Status, "updated_at": status.UpdatedAt.Format(time.RFC3339Nano)})
}

func (s *Server) updateProjectClipMetadata(w http.ResponseWriter, r *http.Request, job domain.Job, rawIndex string) {
	s.projectClipMutationMu.Lock()
	defer s.projectClipMutationMu.Unlock()
	clipIndex, err := strconv.Atoi(rawIndex)
	if err != nil || clipIndex < 0 {
		writeJSON(w, http.StatusNotFound, map[string]string{"detail": "Clip not found"})
		return
	}
	deleted, err := s.projectClipIsDeleted(r.Context(), job.ID, clipIndex)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"detail": "Could not verify clip availability"})
		return
	}
	if deleted {
		writeJSON(w, http.StatusNotFound, map[string]string{"detail": "Clip not found"})
		return
	}
	currentJob, exists := s.store.Get(r.Context(), job.ID)
	if !exists {
		writeJSON(w, http.StatusNotFound, map[string]string{"detail": "Project not found"})
		return
	}
	job = currentJob
	var request struct {
		Hashtags                     *[]string `json:"hashtags"`
		VideoTitleForYouTubeShort    *string   `json:"video_title_for_youtube_short"`
		VideoDescriptionForTikTok    *string   `json:"video_description_for_tiktok"`
		VideoDescriptionForInstagram *string   `json:"video_description_for_instagram"`
		ViralHookText                *string   `json:"viral_hook_text"`
	}
	if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"detail": "Invalid JSON request body"})
		return
	}
	if request.Hashtags == nil && request.VideoTitleForYouTubeShort == nil && request.VideoDescriptionForTikTok == nil && request.VideoDescriptionForInstagram == nil && request.ViralHookText == nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"detail": "At least one clip metadata field is required"})
		return
	}
	var hashtags []string
	if request.Hashtags != nil {
		hashtags = make([]string, 0, len(*request.Hashtags))
		for _, hashtag := range *request.Hashtags {
			if value := normalizeHashtag(hashtag); value != "" {
				hashtags = append(hashtags, value)
			}
		}
	}
	var payload map[string]any
	if err := json.Unmarshal(job.Result, &payload); err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"detail": "Clip not found"})
		return
	}
	clips, ok := payload["clips"].([]any)
	if !ok || clipIndex >= len(clips) {
		writeJSON(w, http.StatusNotFound, map[string]string{"detail": "Clip not found"})
		return
	}
	clip, ok := clips[clipIndex].(map[string]any)
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]string{"detail": "Clip not found"})
		return
	}
	if request.Hashtags != nil {
		clip["hashtags"] = hashtags
	}
	clipInfo := map[string]*string{
		"video_title_for_youtube_short":   request.VideoTitleForYouTubeShort,
		"video_description_for_tiktok":    request.VideoDescriptionForTikTok,
		"video_description_for_instagram": request.VideoDescriptionForInstagram,
		"viral_hook_text":                 request.ViralHookText,
	}
	for key, value := range clipInfo {
		if value == nil {
			continue
		}
		trimmed := strings.TrimSpace(*value)
		if trimmed == "" {
			writeJSON(w, http.StatusBadRequest, map[string]string{"detail": key + " must not be empty"})
			return
		}
		clip[key] = trimmed
	}
	updatedResult, err := json.Marshal(payload)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"detail": "Could not encode clip metadata"})
		return
	}
	if err := s.store.SetResult(r.Context(), job.ID, updatedResult); err != nil {
		if errors.Is(err, jobs.ErrJobNotFound) {
			writeJSON(w, http.StatusNotFound, map[string]string{"detail": "Project not found"})
			return
		}
		writeJSON(w, http.StatusInternalServerError, map[string]string{"detail": "Could not persist clip metadata"})
		return
	}
	response := map[string]any{"job_id": job.ID, "clip_index": clipIndex}
	if request.Hashtags != nil {
		response["hashtags"] = hashtags
	}
	for key, value := range clipInfo {
		if value != nil {
			response[key] = strings.TrimSpace(*value)
		}
	}
	writeJSON(w, http.StatusOK, response)
}

func (s *Server) deleteProjectClip(w http.ResponseWriter, r *http.Request, jobID, rawIndex string) {
	if !validProjectJobID(jobID) {
		writeJSON(w, http.StatusNotFound, map[string]string{"detail": "Project not found"})
		return
	}
	clipIndex, err := strconv.Atoi(rawIndex)
	if err != nil || clipIndex < 0 {
		writeJSON(w, http.StatusNotFound, map[string]string{"detail": "Clip not found"})
		return
	}
	s.projectClipMutationMu.Lock()
	defer s.projectClipMutationMu.Unlock()

	job, hasJob := s.store.Get(r.Context(), jobID)
	if !hasJob {
		// JobStore.Get does not distinguish a missing record from a database
		// read failure. Do not fall back to filesystem metadata here: we need
		// the job state to rule out an active project or clip render.
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"detail": "Could not verify project state. Retry clip deletion."})
		return
	}
	var clipRenderIDs []string
	otherClipRenderActive := false
	if job.Status == domain.JobStatusQueued || job.Status == domain.JobStatusProcessing {
		writeJSON(w, http.StatusConflict, map[string]string{"detail": "Wait for project processing to finish before deleting clips"})
		return
	}
	clipRenders, err := s.store.ListByKind(r.Context(), "clip-render")
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"detail": "Could not check clip render jobs"})
		return
	}
	for _, renderJob := range clipRenders {
		if renderJob.ParentJobID != jobID {
			continue
		}
		if renderJob.Status == domain.JobStatusQueued || renderJob.Status == domain.JobStatusProcessing {
			if renderJob.ClipIndex == clipIndex {
				writeJSON(w, http.StatusConflict, map[string]string{"detail": "Wait for this clip's render to finish before deleting it"})
				return
			}
			otherClipRenderActive = true
			continue
		}
		if renderJob.ClipIndex != clipIndex {
			continue
		}
		clipRenderIDs = append(clipRenderIDs, renderJob.ID)
	}
	var clipVersions []versions.VersionRecord
	if s.versionRepository != nil {
		_, clipVersions, err = s.versionRepository.List(r.Context(), jobID, clipIndex)
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"detail": "Could not check clip version renders"})
			return
		}
		for _, version := range clipVersions {
			if version.Status == versions.RenderStatusRendering {
				writeJSON(w, http.StatusConflict, map[string]string{"detail": "Wait for this clip version render to finish before deleting the clip"})
				return
			}
		}
	}
	var resultPayload map[string]any
	var resultClip map[string]any
	if len(job.Result) > 0 && json.Unmarshal(job.Result, &resultPayload) == nil {
		if clips, ok := resultPayload["clips"].([]any); ok {
			resultClip = projectClipAtIndex(clips, clipIndex)
		}
	}

	outputDir := s.sourceTranscriptOutputDir(r.Context(), jobID)
	metadataPath, metadataErr := s.deferredMetadataPath(r.Context(), outputDir, jobID)
	var metadata map[string]any
	var metadataClip map[string]any
	if metadataErr == nil {
		contents, readErr := os.ReadFile(metadataPath)
		if readErr == nil && json.Unmarshal(contents, &metadata) == nil {
			rawClips, keyExists := metadata["shorts"]
			clips, ok := rawClips.([]any)
			if !keyExists || !ok {
				rawClips, keyExists = metadata["clips"]
				clips, ok = rawClips.([]any)
			}
			if ok {
				metadataClip = projectClipAtIndex(clips, clipIndex)
			}
		}
	}

	clip := resultClip
	if clip == nil {
		clip = metadataClip
	} else if metadataClip != nil {
		for key, value := range metadataClip {
			if _, exists := clip[key]; !exists {
				clip[key] = value
			}
		}
	}
	if clip == nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"detail": "Clip not found"})
		return
	}
	projectSourceFilename := sourceVideoFilename(metadata)
	if projectSourceFilename == "" {
		projectSourceFilename = s.sourceVideoFilenameFromResult(r.Context(), jobID)
	}
	if projectSourceFilename == "" {
		projectSourceFilename, _ = clip["source_video_filename"].(string)
	}
	projectSourceFilename = path.Base(strings.ReplaceAll(strings.TrimSpace(projectSourceFilename), `\`, "/"))
	if projectSourceFilename == "." || projectSourceFilename == "/" {
		projectSourceFilename = ""
	}
	if s.versionRepository != nil {
		clipCount := 0
		if resultClips, ok := resultPayload["clips"].([]any); ok {
			clipCount = len(resultClips)
		}
		if metadata != nil {
			rawClips, ok := metadata["shorts"].([]any)
			if !ok {
				rawClips, _ = metadata["clips"].([]any)
			}
			if len(rawClips) > clipCount {
				clipCount = len(rawClips)
			}
		}
		for index := 0; index < clipCount; index++ {
			if index == clipIndex {
				continue
			}
			_, versionsForClip, err := s.versionRepository.List(r.Context(), jobID, index)
			if err != nil {
				writeJSON(w, http.StatusInternalServerError, map[string]string{"detail": "Could not check other clip renders"})
				return
			}
			for _, version := range versionsForClip {
				if version.Status == versions.RenderStatusRendering {
					otherClipRenderActive = true
					break
				}
			}
		}
	}

	if projectClipDeleted(resultClip) || projectClipDeleted(metadataClip) {
		if !projectClipDeletionPending(resultClip) && !projectClipDeletionPending(metadataClip) {
			writeJSON(w, http.StatusNotFound, map[string]string{"detail": "Clip not found"})
			return
		}
	}
	if !projectClipDeletionPending(resultClip) || !projectClipDeletionPending(metadataClip) {
		persisted, persistErr := s.persistProjectClipDeletionState(r.Context(), jobID, clipIndex, true)
		if persistErr != nil {
			if persisted {
				writeProjectClipDeletionPending(w, jobID, clipIndex, persistErr)
				return
			}
			writeJSON(w, http.StatusBadGateway, map[string]any{"detail": "Could not mark clip deletion for retry", "cleanup_error": persistErr.Error()})
			return
		}
	}

	if err := s.deleteProjectClipArtifacts(r.Context(), jobID, clipIndex, clip, projectSourceFilename, clipRenderIDs, clipVersions, outputDir, !otherClipRenderActive); err != nil {
		writeProjectClipDeletionPending(w, jobID, clipIndex, err)
		return
	}

	if s.versionRepository != nil {
		if err := s.versionRepository.DeleteClip(r.Context(), jobID, clipIndex); err != nil {
			writeProjectClipDeletionPending(w, jobID, clipIndex, fmt.Errorf("remove clip versions: %w", err))
			return
		}
	}

	if _, err := s.persistProjectClipDeletionState(r.Context(), jobID, clipIndex, false); err != nil {
		writeProjectClipDeletionPending(w, jobID, clipIndex, fmt.Errorf("save completed deletion state: %w", err))
		return
	}
	if id, _ := clip["discovery_cut"].(string); id != "" && s.discovery != nil {
		s.discovery.forgetProject(jobID, id)
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"success":          true,
		"job_id":           jobID,
		"clip_index":       clipIndex,
		"cleanup_complete": true,
	})
}

func writeProjectClipDeletionPending(w http.ResponseWriter, jobID string, clipIndex int, err error) {
	writeJSON(w, http.StatusOK, map[string]any{
		"success":          false,
		"job_id":           jobID,
		"clip_index":       clipIndex,
		"cleanup_complete": false,
		"deletion_pending": true,
		"detail":           "Clip cleanup is incomplete. Retry cleanup to finish deleting its files and versions.",
		"cleanup_error":    err.Error(),
	})
}

func projectClipAtIndex(clips []any, clipIndex int) map[string]any {
	if clipIndex < 0 || clipIndex >= len(clips) {
		return nil
	}
	clip, _ := clips[clipIndex].(map[string]any)
	return clip
}

func projectClipDeletionPending(clip map[string]any) bool {
	pending, _ := clip["deletion_pending"].(bool)
	return pending
}

func setProjectClipDeletionState(clip map[string]any, pending bool) {
	if pending {
		clip["deletion_pending"] = true
		clip["deleted"] = false
		clip["deletion_started_at"] = time.Now().UTC().Format(time.RFC3339Nano)
		delete(clip, "deleted_at")
		return
	}
	clip["deleted"] = true
	clip["deleted_at"] = time.Now().UTC().Format(time.RFC3339Nano)
	delete(clip, "deletion_pending")
	delete(clip, "deletion_started_at")
}

func (s *Server) persistProjectClipDeletionState(ctx context.Context, jobID string, clipIndex int, pending bool) (bool, error) {
	var persisted bool
	var stateErrors []error
	job, hasJob := s.store.Get(ctx, jobID)
	var resultPayload map[string]any
	var resultClips []any
	resultClipUpdated := false
	if hasJob && len(job.Result) > 0 {
		if err := json.Unmarshal(job.Result, &resultPayload); err != nil {
			stateErrors = append(stateErrors, fmt.Errorf("decode project result: %w", err))
		} else if rawClips, ok := resultPayload["clips"].([]any); ok {
			resultClips = rawClips
			if resultClip := projectClipAtIndex(resultClips, clipIndex); resultClip != nil {
				setProjectClipDeletionState(resultClip, pending)
				resultClipUpdated = true
			}
		}
	}

	writeResult := func() {
		if !resultClipUpdated {
			return
		}
		updated, err := json.Marshal(resultPayload)
		if err != nil {
			stateErrors = append(stateErrors, fmt.Errorf("encode project result: %w", err))
			return
		}
		if err := s.store.SetResult(ctx, jobID, updated); err != nil {
			stateErrors = append(stateErrors, fmt.Errorf("save project result: %w", err))
			return
		}
		persisted = true
	}
	syncMetadataToStorage := func(metadataPath string, updated []byte) {
		if s.objectStorage == nil || !s.objectStorage.Configured() {
			return
		}
		keys := []string{jobID + "/master/" + filepath.Base(metadataPath)}
		if filepath.Base(metadataPath) != "source_metadata.json" {
			keys = append(keys, jobID+"/master/source_metadata.json")
		}
		for _, key := range keys {
			if err := s.objectStorage.WriteObject(ctx, key, updated, "application/json"); err != nil {
				stateErrors = append(stateErrors, fmt.Errorf("synchronize project metadata to storage: %w", err))
			}
		}
	}

	writeMetadata := func() {
		outputDir := s.sourceTranscriptOutputDir(ctx, jobID)
		metadataPath, err := s.deferredMetadataPath(ctx, outputDir, jobID)
		if err != nil {
			if errors.Is(err, os.ErrNotExist) && resultClipUpdated {
				return
			}
			stateErrors = append(stateErrors, fmt.Errorf("load project metadata: %w", err))
			return
		}
		contents, err := os.ReadFile(metadataPath)
		if err != nil {
			stateErrors = append(stateErrors, fmt.Errorf("read project metadata: %w", err))
			return
		}
		var metadata map[string]any
		if err := json.Unmarshal(contents, &metadata); err != nil {
			stateErrors = append(stateErrors, fmt.Errorf("decode project metadata: %w", err))
			return
		}
		rawClips, exists := metadata["shorts"]
		clips, ok := rawClips.([]any)
		if !exists || !ok {
			rawClips, exists = metadata["clips"]
			clips, ok = rawClips.([]any)
		}
		clip := projectClipAtIndex(clips, clipIndex)
		if !exists || !ok || clip == nil {
			stateErrors = append(stateErrors, errors.New("project metadata does not contain the clip"))
			return
		}
		setProjectClipDeletionState(clip, pending)
		updated, err := json.MarshalIndent(metadata, "", "  ")
		if err != nil {
			stateErrors = append(stateErrors, fmt.Errorf("encode project metadata: %w", err))
			return
		}
		if !pending {
			previousErrors := len(stateErrors)
			syncMetadataToStorage(metadataPath, updated)
			if len(stateErrors) > previousErrors {
				return
			}
		}
		if err := writeJSONFileAtomic(metadataPath, updated); err != nil {
			stateErrors = append(stateErrors, fmt.Errorf("save project metadata: %w", err))
			return
		}
		persisted = true
		if pending {
			syncMetadataToStorage(metadataPath, updated)
		}
	}

	if pending {
		writeResult()
		writeMetadata()
	} else {
		// Keep the result marked pending until metadata has finalized. The
		// result drives project listings, so it must remain retryable if the
		// metadata write fails; retries repair both pending markers first.
		writeMetadata()
		if len(stateErrors) == 0 {
			writeResult()
		}
	}
	if !resultClipUpdated && !persisted {
		stateErrors = append(stateErrors, errors.New("project clip deletion state could not be persisted"))
	}
	return persisted, errors.Join(stateErrors...)
}

func (s *Server) projectClipIsDeleted(ctx context.Context, jobID string, clipIndex int) (bool, error) {
	if job, exists := s.store.Get(ctx, jobID); exists && len(job.Result) > 0 {
		var result map[string]any
		if json.Unmarshal(job.Result, &result) == nil {
			if clips, ok := result["clips"].([]any); ok && clipIndex < len(clips) {
				if clip, ok := clips[clipIndex].(map[string]any); ok {
					if projectClipDeleted(clip) || projectClipDeletionPending(clip) || clip["discovery_hidden"] == true {
						return true, nil
					}
				}
			}
		}
	}
	outputDir := s.sourceTranscriptOutputDir(ctx, jobID)
	metadataPath, err := s.deferredMetadataPath(ctx, outputDir, jobID)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return false, nil
		}
		return false, err
	}
	contents, err := os.ReadFile(metadataPath)
	if errors.Is(err, os.ErrNotExist) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	var metadata map[string]any
	if err := json.Unmarshal(contents, &metadata); err != nil {
		return false, err
	}
	rawClips, exists := metadata["shorts"]
	clips, ok := rawClips.([]any)
	if !exists || !ok {
		rawClips, exists = metadata["clips"]
		clips, ok = rawClips.([]any)
	}
	if !exists || !ok || clipIndex >= len(clips) {
		return false, nil
	}
	clip, ok := clips[clipIndex].(map[string]any)
	return ok && (projectClipDeleted(clip) || projectClipDeletionPending(clip) || clip["discovery_hidden"] == true), nil
}

func (s *Server) deleteProjectClipArtifacts(ctx context.Context, jobID string, clipIndex int, clip map[string]any, projectSourceFilename string, clipRenderIDs []string, clipVersions []versions.VersionRecord, outputDir string, pruneSharedProxyCache bool) error {
	var cleanupErrors []error
	artifactID, _ := clip["render_job_id"].(string)
	artifactID = strings.TrimSpace(artifactID)
	if artifactID == "" {
		artifactID = jobID
	}
	if !validProjectJobID(artifactID) {
		cleanupErrors = append(cleanupErrors, fmt.Errorf("clip has an invalid artifact id"))
		artifactID = jobID
	}
	filename, _ := clip["video_filename"].(string)
	filename = strings.TrimSpace(filename)
	if filename != "" && (filepath.Base(filename) != filename || strings.ContainsAny(filename, `/\\`) || filename == "." || filename == ".." || filename == "source.mp4" || strings.HasPrefix(filename, "master_") || strings.HasSuffix(filename, "_metadata.json")) {
		cleanupErrors = append(cleanupErrors, fmt.Errorf("clip has an invalid video filename"))
		filename = ""
	}
	clipFilenameIsProjectSource := filename != "" && projectSourceFilename != "" && strings.EqualFold(filename, projectSourceFilename)
	versionIDs := make([]string, 0, len(clipVersions))
	for _, version := range clipVersions {
		versionIDs = append(versionIDs, version.VersionID)
	}
	subtitleFilenames, subtitleFilenameErr := projectClipSubtitleFilenames(clip)
	if subtitleFilenameErr != nil {
		cleanupErrors = append(cleanupErrors, subtitleFilenameErr)
	}
	artifactIDs := make([]string, 0, len(clipRenderIDs)+1)
	artifactIDs = append(artifactIDs, artifactID)
	for _, renderID := range clipRenderIDs {
		renderID = strings.TrimSpace(renderID)
		if !validClipArtifactID(renderID) {
			cleanupErrors = append(cleanupErrors, fmt.Errorf("clip has an invalid render id"))
			continue
		}
		if renderID != artifactID {
			artifactIDs = append(artifactIDs, renderID)
		}
	}
	s.invalidatePublishedClipOutputs(jobID, clipIndex, artifactIDs, filename, versionIDs)

	if s.objectStorage != nil && s.objectStorage.Configured() {
		keys := make([]string, 0, 2)
		if filename != "" {
			keys = append(keys, jobID+"/clips/"+jobID+"/"+filename)
			if artifactID != jobID {
				keys = append(keys, jobID+"/clips/"+artifactID+"/"+filename)
			}
		}
		for _, subtitleFilename := range subtitleFilenames {
			keys = append(keys, jobID+"/clips/"+jobID+"/"+subtitleFilename)
			if artifactID != jobID {
				keys = append(keys, jobID+"/clips/"+artifactID+"/"+subtitleFilename)
			}
		}
		if _, err := s.objectStorage.DeleteObjects(ctx, keys...); err != nil {
			cleanupErrors = append(cleanupErrors, fmt.Errorf("delete clip storage objects: %w", err))
		}
		for _, renderID := range artifactIDs {
			if !validClipArtifactID(renderID) {
				cleanupErrors = append(cleanupErrors, fmt.Errorf("clip has an invalid render id"))
				continue
			}
			if renderID == jobID {
				continue
			}
			if _, err := s.objectStorage.DeletePrefix(ctx, jobID+"/clips/"+renderID+"/"); err != nil {
				cleanupErrors = append(cleanupErrors, fmt.Errorf("delete clip render storage objects: %w", err))
			}
		}
		if _, err := s.objectStorage.DeletePrefix(ctx, jobID+"/clips/"+strconv.Itoa(clipIndex)+"/"); err != nil {
			cleanupErrors = append(cleanupErrors, fmt.Errorf("delete clip version storage objects: %w", err))
		}
		for _, versionID := range versionIDs {
			if !validClipArtifactID(versionID) {
				cleanupErrors = append(cleanupErrors, fmt.Errorf("clip has an invalid version id"))
				continue
			}
			if _, err := s.objectStorage.DeletePrefix(ctx, jobID+"/clips/"+versionID+"/"); err != nil {
				cleanupErrors = append(cleanupErrors, fmt.Errorf("delete clip version output from storage: %w", err))
			}
		}
	}

	if filename != "" {
		if !clipFilenameIsProjectSource {
			if err := os.Remove(filepath.Join(outputDir, filename)); err != nil && !errors.Is(err, os.ErrNotExist) {
				cleanupErrors = append(cleanupErrors, fmt.Errorf("delete local clip file: %w", err))
			}
		}
		if err := os.Remove(filepath.Join(outputDir, "clips", artifactID, filename)); err != nil && !errors.Is(err, os.ErrNotExist) {
			cleanupErrors = append(cleanupErrors, fmt.Errorf("delete local clip cache copy: %w", err))
		}
	}
	for _, subtitleFilename := range subtitleFilenames {
		if err := os.Remove(filepath.Join(outputDir, subtitleFilename)); err != nil && !errors.Is(err, os.ErrNotExist) {
			cleanupErrors = append(cleanupErrors, fmt.Errorf("delete local clip subtitle sidecar: %w", err))
		}
	}
	for _, renderID := range artifactIDs {
		if !validClipArtifactID(renderID) {
			cleanupErrors = append(cleanupErrors, fmt.Errorf("clip has an invalid render id"))
			continue
		}
		if renderID == jobID {
			continue
		}
		if err := os.RemoveAll(filepath.Join(outputDir, "clips", renderID)); err != nil {
			cleanupErrors = append(cleanupErrors, fmt.Errorf("delete local clip render cache: %w", err))
		}
	}
	if err := os.RemoveAll(filepath.Join(outputDir, "clip_"+strconv.Itoa(clipIndex))); err != nil {
		cleanupErrors = append(cleanupErrors, fmt.Errorf("delete local clip versions: %w", err))
	}
	if err := os.RemoveAll(filepath.Join(outputDir, "render-cache", fmt.Sprintf("clip-%d", clipIndex))); err != nil {
		cleanupErrors = append(cleanupErrors, fmt.Errorf("delete clip range-proxy cache: %w", err))
	}
	if pruneSharedProxyCache {
		if err := deleteLegacyRangeProxyCache(outputDir); err != nil {
			cleanupErrors = append(cleanupErrors, fmt.Errorf("prune shared legacy range-proxy cache: %w", err))
		}
	} else {
		cleanupErrors = append(cleanupErrors, errors.New("other clip renders are active; retry cleanup after they finish to remove shared legacy range proxies"))
	}
	for _, pattern := range []string{
		fmt.Sprintf("remotion_%d_*.mp4", clipIndex),
		fmt.Sprintf("version_%d_*.mp4", clipIndex),
	} {
		matches, err := filepath.Glob(filepath.Join(outputDir, pattern))
		if err != nil {
			cleanupErrors = append(cleanupErrors, fmt.Errorf("find local clip render outputs: %w", err))
			continue
		}
		for _, outputPath := range matches {
			if err := os.Remove(outputPath); err != nil && !errors.Is(err, os.ErrNotExist) {
				cleanupErrors = append(cleanupErrors, fmt.Errorf("delete local clip render output: %w", err))
			}
		}
	}
	if err := deleteClipFaceTrackingCache(outputDir, clip); err != nil {
		cleanupErrors = append(cleanupErrors, fmt.Errorf("delete clip face-tracking cache: %w", err))
	}
	return errors.Join(cleanupErrors...)
}

func projectClipSubtitleFilenames(clip map[string]any) ([]string, error) {
	filenames := make(map[string]struct{})
	var validationErrors []error
	add := func(raw any) {
		filename, _ := raw.(string)
		filename = strings.TrimSpace(filename)
		if filename == "" {
			return
		}
		if filepath.Base(filename) != filename || strings.ContainsAny(filename, `/\\`) || filename == "." || filename == ".." || filename == "source.mp4" || strings.HasPrefix(filename, "master_") || strings.HasSuffix(filename, "_metadata.json") || !strings.EqualFold(filepath.Ext(filename), ".srt") {
			validationErrors = append(validationErrors, errors.New("clip has an invalid subtitle filename"))
			return
		}
		filenames[filename] = struct{}{}
	}
	add(clip["subtitle_filename"])
	if track, ok := clip["subtitles"].(map[string]any); ok {
		add(track["srt_filename"])
	}
	if tracks, ok := clip["subtitle_tracks"].([]any); ok {
		for _, rawTrack := range tracks {
			if track, ok := rawTrack.(map[string]any); ok {
				add(track["srt_filename"])
			}
		}
	}
	result := make([]string, 0, len(filenames))
	for filename := range filenames {
		result = append(result, filename)
	}
	sort.Strings(result)
	return result, errors.Join(validationErrors...)
}

func deleteLegacyRangeProxyCache(outputDir string) error {
	cacheDir := filepath.Join(outputDir, "render-cache")
	matches, err := filepath.Glob(filepath.Join(cacheDir, "clip-*.mp4*"))
	if err != nil {
		return err
	}
	var cleanupErrors []error
	for _, cachePath := range matches {
		info, err := os.Lstat(cachePath)
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil {
			cleanupErrors = append(cleanupErrors, err)
			continue
		}
		if info.IsDir() {
			continue
		}
		if err := os.Remove(cachePath); err != nil && !errors.Is(err, os.ErrNotExist) {
			cleanupErrors = append(cleanupErrors, err)
		}
	}
	return errors.Join(cleanupErrors...)
}

func validClipArtifactID(value string) bool {
	return value != "" && value != "." && value != ".." && path.Base(value) == value && !strings.ContainsAny(value, `/\\`)
}

func deleteClipFaceTrackingCache(outputDir string, clip map[string]any) error {
	start, hasStart := clip["start"].(float64)
	end, hasEnd := clip["end"].(float64)
	if !hasStart || !hasEnd || end <= start {
		return nil
	}
	cacheDir := filepath.Join(outputDir, "render-cache", "face-tracking")
	entries, err := os.ReadDir(cacheDir)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	var cleanupErrors []error
	for _, entry := range entries {
		if entry.IsDir() || filepath.Ext(entry.Name()) != ".json" {
			continue
		}
		cachePath := filepath.Join(cacheDir, entry.Name())
		contents, err := os.ReadFile(cachePath)
		if err != nil {
			cleanupErrors = append(cleanupErrors, err)
			continue
		}
		var record faceTrackingCacheRecord
		if err := json.Unmarshal(contents, &record); err != nil {
			cleanupErrors = append(cleanupErrors, err)
			continue
		}
		if record.SourceStartSeconds < start-0.001 || record.SourceEndSeconds > end+0.001 {
			continue
		}
		if err := os.Remove(cachePath); err != nil && !errors.Is(err, os.ErrNotExist) {
			cleanupErrors = append(cleanupErrors, err)
		}
	}
	return errors.Join(cleanupErrors...)
}

func (s *Server) invalidatePublishedClipOutputs(jobID string, clipIndex int, artifactIDs []string, filename string, versionIDs []string) {
	s.publicationMu.Lock()
	defer s.publicationMu.Unlock()
	keysToRemove := make(map[string]struct{})
	if filename != "" {
		keysToRemove[jobID+"/clips/"+jobID+"/"+filename] = struct{}{}
		for _, artifactID := range artifactIDs {
			keysToRemove[jobID+"/clips/"+artifactID+"/"+filename] = struct{}{}
		}
	}
	versionPrefix := jobID + "/clips/" + strconv.Itoa(clipIndex) + "/"
	artifactPrefixes := make([]string, 0, len(artifactIDs))
	for _, artifactID := range artifactIDs {
		if artifactID != "" && artifactID != jobID {
			artifactPrefixes = append(artifactPrefixes, jobID+"/clips/"+artifactID+"/")
		}
	}
	versionPrefixes := make([]string, 0, len(versionIDs))
	for _, versionID := range versionIDs {
		if validClipArtifactID(versionID) {
			versionPrefixes = append(versionPrefixes, jobID+"/clips/"+versionID+"/")
		}
	}
	for key := range s.publishedOutputs {
		_, exactMatch := keysToRemove[key]
		remove := exactMatch || strings.HasPrefix(key, versionPrefix)
		for _, prefix := range artifactPrefixes {
			remove = remove || strings.HasPrefix(key, prefix)
		}
		for _, prefix := range versionPrefixes {
			remove = remove || strings.HasPrefix(key, prefix)
		}
		if remove {
			delete(s.publishedOutputs, key)
		}
	}
}

func (s *Server) deleteProject(w http.ResponseWriter, r *http.Request, jobID string) {
	root := s.config.OutputDir
	if root == "" {
		root = "output"
	}
	if err := os.RemoveAll(filepath.Join(root, jobID)); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"detail": err.Error()})
		return
	}
	s3Deleted := 0
	if s.objectStorage != nil {
		deleted, err := s.objectStorage.DeletePrefix(r.Context(), jobID+"/")
		if err != nil {
			writeJSON(w, http.StatusBadGateway, map[string]string{"detail": err.Error()})
			return
		}
		s3Deleted = deleted
	}
	if err := s.store.DeleteJob(r.Context(), jobID); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"detail": err.Error()})
		return
	}
	if s.discovery != nil {
		s.discovery.forgetProject(jobID, "")
	}
	writeJSON(w, http.StatusOK, map[string]any{"success": true, "job_id": jobID, "s3_deleted_count": s3Deleted})
}
