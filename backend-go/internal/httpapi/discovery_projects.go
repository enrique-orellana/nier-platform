package httpapi

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path"
	"path/filepath"
	"strings"
	"time"

	"github.com/mutonby/openshorts/backend-go/internal/domain"
	"github.com/mutonby/openshorts/backend-go/internal/storage"
)

func (s *Server) discoveryStream(job domain.Job) (string, error) {
	if job.Metadata["discovery_scope"] == nil {
		return "", nil
	}
	if s.discovery == nil || s.objectStorage == nil {
		return "", fmt.Errorf("Discovery is unavailable")
	}
	if _, tag := s.discovery.masterSource(job); tag == "" {
		return "", fmt.Errorf("Discovery source unavailable")
	}
	return storage.DiscoveryMasterURL(s.config.Port, s.objectStorage.ArtifactBucket(), job.ID), nil
}

// Only resolve a project's recorded source in the account that approved it.
// Older projects have the original file version in the Discovery queue.
func (q *discoveryQueue) masterSource(job domain.Job) (string, string) {
	object, _ := job.Metadata["source_object"].(map[string]any)
	plan, _ := job.Metadata["approved_cut"].(map[string]any)
	if plan == nil {
		plan, _ = job.Metadata["discovery_version"].(map[string]any)
	}
	key, _ := object["key"].(string)
	hash, _ := plan["source_digest"].(string)
	if job.Kind != "clip-generation" || hash == "" || !storage.VideoKey(key) || object["bucket"] != q.cloud.SourceBucketName() || job.Metadata["discovery_scope"] != digest(q.cloud.DiscoveryScope()) {
		return "", ""
	}
	if tag, _ := plan["etag"].(string); tag != "" {
		return key, tag
	}
	q.mu.Lock()
	defer q.mu.Unlock()
	for _, task := range q.Tasks {
		if task.State == "done" && task.Item.Key == key && task.SourceDigest == hash && task.ProjectKey == job.Metadata["discovery_source"] {
			return key, task.Item.ETag
		}
	}
	return "", ""
}

// A provider migration can change an object's ETag while leaving its bytes
// untouched. Refresh the pinned ETag only when a completed scan confirms the
// exact source digest recorded for this project.
func (q *discoveryQueue) matchingMasterSourceVersion(job domain.Job) (string, string) {
	object, _ := job.Metadata["source_object"].(map[string]any)
	plan, _ := job.Metadata["approved_cut"].(map[string]any)
	if plan == nil {
		plan, _ = job.Metadata["discovery_version"].(map[string]any)
	}
	key, _ := object["key"].(string)
	hash, _ := plan["source_digest"].(string)
	if q == nil || q.cloud == nil || job.Kind != "clip-generation" || hash == "" || !storage.VideoKey(key) || object["bucket"] != q.cloud.SourceBucketName() || job.Metadata["discovery_scope"] != digest(q.cloud.DiscoveryScope()) {
		return "", ""
	}

	q.mu.Lock()
	defer q.mu.Unlock()
	for i := len(q.Tasks) - 1; i >= 0; i-- {
		task := q.Tasks[i]
		if task == nil || task.State != "done" || task.Item.Key != key || task.SourceDigest != hash {
			continue
		}
		etag := strings.TrimSpace(task.Item.ETag)
		if etag != "" && etag != "*" && !strings.ContainsAny(etag, "\r\n,") {
			return key, etag
		}
	}
	return "", ""
}

// One project per immutable source in the scope of this Discovery queue.
// Pending is durable, so closing the dashboard doesn't interrupt an approval.
type discoveryProject struct {
	JobID string `json:"job_id,omitempty"`
	State string `json:"state"`
	Count int    `json:"count"`
}

type approvedMoment struct {
	taskID     string
	index      int
	clip       moment
	transcript string
	file       string
}

func (m approvedMoment) key() string {
	// A retimed cut needs a fresh slot: rendered children are bound to indices.
	return digest([]any{m.taskID, m.index, m.clip.Start, m.clip.End})
}

func (t *discoveryTask) projectKey() string {
	return digest([]any{t.Item, t.SourceDigest})
}

// Keep reviewed moments recoverable without recreating a deleted project.
func (q *discoveryQueue) forgetProject(id, cut string) {
	q.mu.Lock()
	defer q.mu.Unlock()
	for key, p := range q.Projects {
		if p.JobID != id {
			continue
		}
		for _, t := range q.Tasks {
			if t.ProjectKey != key {
				continue
			}
			for i, c := range t.Clips {
				m := approvedMoment{taskID: t.ID, index: i, clip: c}
				if c.State == "approved" && cut == "" {
					t.Clips[i].State = "saved"
				} else if c.State == "approved" && m.key() == cut {
					t.Clips[i].State = "dismissed"
				}
			}
		}
		if cut == "" {
			delete(q.Projects, key)
		} else {
			q.queueProject(key)
		}
		q.save()
		return
	}
}

func (q *discoveryQueue) approvedMoments(key string) []approvedMoment {
	var cuts []approvedMoment
	for _, t := range q.Tasks {
		if t.ProjectKey != key || t.State != "done" {
			continue
		}
		for i, c := range t.Clips {
			if c.State == "approved" {
				cuts = append(cuts, approvedMoment{taskID: t.ID, index: i, clip: c, transcript: q.projectTranscript(t.Item, t.Spec), file: t.Item.Key})
			}
		}
	}
	return cuts
}

func (q *discoveryQueue) queueProject(key string) {
	if q.Projects == nil {
		q.Projects = map[string]*discoveryProject{}
	}
	p := discoveryProject{State: "pending", Count: len(q.approvedMoments(key))}
	if old := q.Projects[key]; old != nil {
		p.JobID = old.JobID
	}
	q.Projects[key] = &p
}

func (q *discoveryQueue) prepareProjects() {
	for _, t := range q.Tasks {
		t.ProjectKey = t.projectKey()
	}
	// Migrate approvals made before grouped projects were introduced.
	for _, t := range q.Tasks {
		if q.Projects[t.ProjectKey] != nil {
			continue
		}
		for _, c := range t.Clips {
			if c.State == "approved" {
				q.queueProject(t.ProjectKey)
				break
			}
		}
	}
}

func (s *Server) discoveryProjects() {
	for {
		if s.scheduler == nil || s.scheduler.Started() {
			q := s.discovery
			q.mu.Lock()
			var keys []string
			for k, p := range q.Projects {
				if p.State == "pending" {
					keys = append(keys, k)
				}
			}
			q.mu.Unlock()
			for _, k := range keys {
				ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
				s.syncDiscoveryProject(ctx, k)
				cancel()
			}
		}
		time.Sleep(2 * time.Second)
	}
}

func (s *Server) syncDiscoveryProject(ctx context.Context, key string) {
	q := s.discovery
	q.mu.Lock()
	p := q.Projects[key]
	if p == nil || p.State != "pending" {
		q.mu.Unlock()
		return
	}
	cuts := q.approvedMoments(key)
	jobID := p.JobID
	q.mu.Unlock()

	// Do not hold the discovery lock during storage or worker operations.
	id, state := s.applyDiscoveryProject(ctx, key, jobID, cuts)
	q.mu.Lock()
	defer q.mu.Unlock()
	current := q.Projects[key]
	if current == nil || current.JobID != jobID {
		return
	}
	if current != p {
		state = "pending"
	} // reviewed again during the sync
	if current.JobID == id && current.State == state {
		return
	}
	current.JobID, current.State = id, state
	q.save()
}

func (s *Server) applyDiscoveryProject(ctx context.Context, key, id string, cuts []approvedMoment) (string, string) {
	if id == "" {
		if len(cuts) == 0 {
			return "", "empty"
		}
		// Recover the job if the process stopped between creation and queue.save.
		jobs, err := s.store.ListByKind(ctx, "clip-generation")
		if err != nil {
			return "", "failed"
		}
		for _, job := range jobs {
			if job.Metadata["discovery_source"] == key && job.Metadata["discovery_scope"] == digest(s.discovery.cloud.DiscoveryScope()) && job.Status != domain.JobStatusFailed && job.Status != domain.JobStatusCancelled {
				id = job.ID
				break
			}
		}
		if id == "" {
			return s.startDiscoveryProject(ctx, key, cuts[0])
		}
	}
	s.projectClipMutationMu.Lock()
	defer s.projectClipMutationMu.Unlock()
	job, ok := s.store.Get(ctx, id)
	if !ok {
		return id, "failed"
	}
	switch job.Status {
	case domain.JobStatusQueued, domain.JobStatusProcessing:
		return id, "pending"
	case domain.JobStatusClipsReady, domain.JobStatusCompleted:
		children, err := s.store.ListByKind(ctx, "clip-render")
		if err != nil {
			return id, "failed"
		}
		for _, child := range children {
			if child.ParentJobID == id && (child.Status == domain.JobStatusQueued || child.Status == domain.JobStatusProcessing) {
				return id, "pending"
			}
		}
		if err := s.mergeDiscoveryCuts(ctx, job, cuts); err != nil {
			return id, "failed"
		}
		if len(cuts) == 0 {
			return id, "empty"
		}
		return id, "ready"
	default:
		return "", "failed"
	}
}

func (s *Server) startDiscoveryProject(ctx context.Context, key string, first approvedMoment) (string, string) {
	q := s.discovery
	file := first.file
	source := map[string]any{"key": file, "bucket": q.cloud.SourceBucketName()}
	plan, err := q.approved(ctx, processRequest{DiscoveryID: first.taskID, DiscoveryIndex: first.index, SourceObject: source})
	if err != nil {
		return "", "failed"
	}
	if plan["clip"] != first.clip {
		return "", "pending"
	}
	root := s.config.OutputDir
	if root == "" {
		root = "output"
	}
	// All cuts share the approved Nextcloud version and transcript.
	job, err := s.store.Create(ctx, domain.CreateJobInput{
		Kind: "clip-generation", ClipCount: 1, OutputDir: filepath.Join(root, "pending"),
		Metadata: map[string]any{"defer_render": true, "layout_format": "standard", "facecam_size": "medium",
			"source_object": source, "approved_cut": plan, "discovery_source": key, "discovery_scope": digest(q.cloud.DiscoveryScope()), "discovery_first": first.key(),
			"discovery_title": strings.TrimSuffix(path.Base(file), path.Ext(file))},
	})
	if err != nil {
		return "", "failed"
	}
	if err = s.store.SetOutputDir(ctx, job.ID, filepath.Join(root, job.ID)); err == nil {
		err = s.submitClipRenderJob(ctx, job.ID)
	}
	if err != nil {
		_, _ = s.store.Transition(context.Background(), job.ID, domain.JobStatusFailed, "Could not start discovery project")
		return "", "failed"
	}
	return job.ID, "pending"
}

func (s *Server) mergeDiscoveryCuts(ctx context.Context, job domain.Job, cuts []approvedMoment) error {
	file, err := s.deferredMetadataPath(ctx, job.OutputDir, job.ID)
	if err != nil {
		return err
	}
	original, err := os.ReadFile(file)
	if err != nil {
		return err
	}
	var meta, result map[string]any
	if json.Unmarshal(original, &meta) != nil || json.Unmarshal(job.Result, &result) != nil {
		return fmt.Errorf("invalid project")
	}
	shorts, _ := meta["shorts"].([]any)
	clips, _ := result["clips"].([]any)
	if len(clips) == 0 || len(clips) > len(shorts) {
		return fmt.Errorf("inconsistent project")
	}
	// Recover an interrupted append after metadata was saved but before SetResult.
	for _, row := range shorts[len(clips):] {
		short, _ := row.(map[string]any)
		if id, _ := short["discovery_cut"].(string); id == "" {
			return fmt.Errorf("unknown project row")
		}
		clips = append(clips, short)
	}
	// A later transcript can supply subtitles to a visual project. Preserve existing edits.
	transcript, _ := meta["transcript"].(map[string]any)
	segments, _ := transcript["segments"].([]any)
	if len(segments) == 0 && firstString(transcript, "text") == "" {
		for _, cut := range cuts {
			if cut.transcript == "" {
				continue
			}
			data, err := os.ReadFile(cut.transcript)
			if err != nil {
				return err
			}
			var cached map[string]any
			if err = json.Unmarshal(data, &cached); err != nil {
				return err
			}
			delete(cached, "changes")
			meta["transcript"] = cached
			transcript = cached
			break
		}
	}
	persisted, _ := result["transcript"].(map[string]any)
	savedSegments, _ := persisted["segments"].([]any)
	if transcript != nil && len(savedSegments) == 0 && firstString(persisted, "text") == "" {
		result["transcript"] = transcript
	}
	active := make(map[string]bool)
	for _, m := range cuts {
		active[m.key()] = true
	}
	seen := make(map[string]bool)
	for i, row := range shorts {
		short, ok := row.(map[string]any)
		clip, valid := clips[i].(map[string]any)
		if !ok || !valid {
			return fmt.Errorf("invalid clip")
		}
		id, _ := short["discovery_cut"].(string)
		if i == 0 && id == "" {
			id, _ = job.Metadata["discovery_first"].(string)
		}
		if id == "" {
			return fmt.Errorf("missing cut identity")
		}
		if !projectClipDeleted(short) && !projectClipDeleted(clip) {
			seen[id] = true
		}
		for _, item := range []map[string]any{short, clip} {
			item["discovery_cut"] = id
			item["discovery_hidden"] = !active[id]
		}
	}
	// Keep stable indices so discarding an earlier moment can never move an
	// editor version, render or subtitle track onto a different clip.
	template := shorts[0].(map[string]any)
	for _, m := range cuts {
		if seen[m.key()] {
			continue
		}
		c := m.clip
		row := map[string]any{"discovery_cut": m.key(), "start": c.Start, "end": c.End,
			"video_title_for_youtube_short": c.Title, "viral_hook_text": c.Hook,
			"video_description_for_tiktok": c.Reason, "video_description_for_instagram": c.Reason, "render_status": "found"}
		for _, k := range []string{"language", "source_video_filename", "source_video_url", "output_width", "output_height", "output_fps", "source_has_audio", "layout_format", "facecam_size"} {
			if v, ok := template[k]; ok {
				row[k] = v
			}
		}
		if language := firstString(transcript, "language"); language != "" {
			row["language"] = language
		}
		shorts = append(shorts, row)
		clips = append(clips, row)
	}
	meta["shorts"], result["clips"] = shorts, clips
	data, err := json.Marshal(meta)
	if err != nil {
		return err
	}
	payload, err := json.Marshal(result)
	if err != nil {
		return err
	}
	if err = writeJSONFileAtomic(file, data); err != nil {
		return err
	}
	if err = s.persistDeferredMetadata(ctx, job.ID, data); err != nil {
		_ = writeJSONFileAtomic(file, original)
		return err
	}
	if err = s.store.SetResult(ctx, job.ID, payload); err != nil {
		_ = writeJSONFileAtomic(file, original)
		_ = s.persistDeferredMetadata(ctx, job.ID, original)
		return err
	}
	return nil
}
