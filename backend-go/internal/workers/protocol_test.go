package workers

import (
	"context"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"

	"github.com/mutonby/openshorts/backend-go/internal/domain"
)

func TestWorkerGrandchild(t *testing.T) {
	if os.Getenv("OPENSHORTS_GRANDCHILD") != "1" {
		return
	}
	time.Sleep(500 * time.Millisecond)
	_ = os.WriteFile(os.Getenv("OPENSHORTS_GRANDCHILD_MARKER"), []byte("survived"), 0o600)
}

func TestWorkerProcessHelper(t *testing.T) {
	if os.Getenv("OPENSHORTS_WORKER_HELPER") != "1" {
		return
	}
	child := exec.Command(os.Args[0], "-test.run=TestWorkerGrandchild", "-test.v=false")
	child.Env = append(os.Environ(), "OPENSHORTS_GRANDCHILD=1")
	if err := child.Start(); err != nil {
		return
	}
	_ = child.Process.Release()
	time.Sleep(10 * time.Second)
}

type recordingProtocolRunner struct {
	spec    CommandSpec
	request map[string]any
}

func (r *recordingProtocolRunner) RunProtocol(_ context.Context, spec CommandSpec, request map[string]any, onEvent func(ProtocolEvent)) error {
	r.spec = spec
	r.request = request
	onEvent(ProtocolEvent{Type: "log", Message: "worker started"})
	onEvent(ProtocolEvent{Type: "result", Result: json.RawMessage(`{"job_id":"job-1"}`)})
	return nil
}

type errorEventRunner struct{}

func (errorEventRunner) RunProtocol(_ context.Context, _ CommandSpec, _ map[string]any, onEvent func(ProtocolEvent)) error {
	onEvent(ProtocolEvent{Type: "error", Error: "worker rejected request"})
	return nil
}

type auditProtocolRunner struct{}

func (auditProtocolRunner) RunProtocol(_ context.Context, _ CommandSpec, _ map[string]any, onEvent func(ProtocolEvent)) error {
	onEvent(ProtocolEvent{Type: "audit", Audit: json.RawMessage(`{"phase":"start","event_id":"event-1","category":"external_request","name":"ai.analysis","host":"openrouter.ai","method":"POST"}`)})
	onEvent(ProtocolEvent{Type: "audit", Audit: json.RawMessage(`{"phase":"finish","event_id":"event-1","status":"completed","http_status":200,"response_body":"{\"ok\":true}"}`)})
	onEvent(ProtocolEvent{Type: "result", Result: json.RawMessage(`{"job_id":"job-1"}`)})
	return nil
}

type recordingAuditSink struct {
	started  []domain.StartAuditEventInput
	finished []domain.FinishAuditEventInput
	ids      []string
}

func (s *recordingAuditSink) StartAuditEvent(_ context.Context, _ string, input domain.StartAuditEventInput) (domain.JobAuditEvent, error) {
	s.started = append(s.started, input)
	return domain.JobAuditEvent{ID: "persisted-event-1"}, nil
}

func (s *recordingAuditSink) FinishAuditEvent(_ context.Context, _ string, eventID string, input domain.FinishAuditEventInput) (domain.JobAuditEvent, error) {
	s.ids = append(s.ids, eventID)
	s.finished = append(s.finished, input)
	return domain.JobAuditEvent{ID: eventID}, nil
}

func TestPythonWorkerAdapterPersistsAuditProtocolEventsAndReturnsResult(t *testing.T) {
	sink := &recordingAuditSink{}
	adapter := PythonWorkerAdapter{Runner: auditProtocolRunner{}, AuditSink: sink}
	result, err := adapter.RunResult(context.Background(), domain.Job{ID: "job-1"}, "output/job-1", nil)
	if err != nil {
		t.Fatalf("run worker: %v", err)
	}
	if string(result) != `{"job_id":"job-1"}` || len(sink.started) != 1 || len(sink.finished) != 1 {
		t.Fatalf("audit protocol was not forwarded: result=%s started=%#v finished=%#v", result, sink.started, sink.finished)
	}
	if sink.started[0].Name != "ai.analysis" || sink.started[0].Host != "openrouter.ai" || sink.finished[0].HTTPStatus != 200 || sink.ids[0] != "persisted-event-1" {
		t.Fatalf("unexpected forwarded audit payload: started=%#v finished=%#v ids=%#v", sink.started, sink.finished, sink.ids)
	}
}

type recordingSourceDownloader struct{ bucket, key, destination string }

func (d *recordingSourceDownloader) DownloadSourceObject(_ context.Context, bucket, key, destination string, _ int64) error {
	d.bucket, d.key, d.destination = bucket, key, destination
	return nil
}

type recordingArtifactDownloader struct{ jobID, destination string }

func (d *recordingArtifactDownloader) DownloadJobSourceArtifact(_ context.Context, jobID, destination string, _ int64) error {
	d.jobID, d.destination = jobID, destination
	return nil
}

func TestPythonWorkerAdapterReturnsProtocolError(t *testing.T) {
	adapter := PythonWorkerAdapter{Runner: errorEventRunner{}}

	err := adapter.Run(context.Background(), domain.Job{ID: "job-1", SourceURL: "https://example.com/video"}, "output/job-1", nil)
	if err == nil || err.Error() != "worker rejected request" {
		t.Fatalf("expected protocol failure, got %v", err)
	}
}

func TestExecProtocolRunnerCancelsWorkerProcessTree(t *testing.T) {
	marker := filepath.Join(t.TempDir(), "grandchild-survived")
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	runner := ExecProtocolRunner{}
	done := make(chan error, 1)
	go func() {
		done <- runner.RunProtocol(ctx, CommandSpec{Name: os.Args[0], Args: []string{"-test.run=TestWorkerProcessHelper", "-test.v=false"}, Env: []string{"OPENSHORTS_WORKER_HELPER=1", "OPENSHORTS_GRANDCHILD_MARKER=" + marker}}, map[string]any{"id": "job-1"}, nil)
	}()
	time.Sleep(150 * time.Millisecond)
	cancel()
	select {
	case err := <-done:
		if err == nil {
			t.Fatal("expected worker cancellation to return an error")
		}
	case <-time.After(2 * time.Second):
		t.Fatal("worker did not stop after cancellation")
	}
	time.Sleep(800 * time.Millisecond)
	if _, err := os.Stat(marker); err == nil {
		t.Fatal("worker grandchild survived cancellation")
	}
}

func TestPythonWorkerAdapterSendsNonURLSourcesAndContext(t *testing.T) {
	runner := &recordingProtocolRunner{}
	adapter := PythonWorkerAdapter{Runner: runner}
	job := domain.Job{
		ID:        "job-2",
		ClipCount: 5,
		Metadata: map[string]any{
			"source_url": "https://youtube.com/watch?v=2",
			"source_object": map[string]any{
				"bucket": "videos",
				"key":    "source.mp4",
			},
		},
	}
	if err := adapter.Run(context.Background(), job, "output/job-2", nil); err != nil {
		t.Fatalf("run worker: %v", err)
	}
	if runner.request["source_object"] == nil || runner.request["source_context_url"] != "https://youtube.com/watch?v=2" {
		t.Fatalf("missing object/context fields: %#v", runner.request)
	}
	job.Metadata = map[string]any{"source_path": "/tmp/source.mp4", "source_url": "https://youtube.com/watch?v=2"}
	if err := adapter.Run(context.Background(), job, "output/job-2", nil); err != nil {
		t.Fatalf("run file worker: %v", err)
	}
	if runner.request["source_path"] != "/tmp/source.mp4" || runner.request["source_context_url"] != "https://youtube.com/watch?v=2" {
		t.Fatalf("missing file/context fields: %#v", runner.request)
	}
}

func TestPythonWorkerAdapterDownloadsSourceObjectsBeforeStartingPython(t *testing.T) {
	runner := &recordingProtocolRunner{}
	downloader := &recordingSourceDownloader{}
	sink := &recordingAuditSink{}
	adapter := PythonWorkerAdapter{Runner: runner, SourceDownloader: downloader, AuditSink: sink}
	job := domain.Job{ID: "job-source", Metadata: map[string]any{"source_object": map[string]any{"bucket": "youtube-downloads", "key": "folder/source.mp4"}}}
	if err := adapter.Run(context.Background(), job, "output/job-source", nil); err != nil {
		t.Fatal(err)
	}
	if downloader.bucket != "youtube-downloads" || downloader.key != "folder/source.mp4" {
		t.Fatalf("unexpected download: %#v", downloader)
	}
	if runner.request["source_path"] != filepath.Join("output/job-source", "source.mp4") || runner.request["source_object"] != nil {
		t.Fatalf("unexpected worker request: %#v", runner.request)
	}
	if len(sink.started) != 1 || sink.started[0].Name != "source.download" || len(sink.finished) != 1 {
		t.Fatalf("source download was not audited: started=%#v finished=%#v", sink.started, sink.finished)
	}
}

func TestDiscoveryUsesRemoteMasterForApprovalAndRendering(t *testing.T) {
	for _, kind := range []string{"clip-generation", "clip-render"} {
		runner := &recordingProtocolRunner{}
		downloader := &recordingSourceDownloader{}
		adapter := PythonWorkerAdapter{Runner: runner, SourceDownloader: downloader, DiscoveryMasterURL: func(id string) string { return "stream/" + id }}
		job := domain.Job{ID: "project", Kind: kind, Metadata: map[string]any{
			"discovery_scope": "account", "discovery_source": "identity", "approved_cut": map[string]any{"source_digest": "hash"},
			"source_object": map[string]any{"bucket": "discovery:media", "key": "a.mp4"}}}
		if kind == "clip-render" {
			job.ID = "child"
			job.ParentJobID = "project"
		}
		if err := adapter.Run(context.Background(), job, t.TempDir(), nil); err != nil {
			t.Fatal(err)
		}
		if downloader.key != "" || runner.request["source_path"] != "stream/project" || runner.request["discovery_stream"] == nil || runner.request["source_object"] != nil {
			t.Fatalf("expected stream, got %+v", runner.request)
		}
	}
}

func TestPythonWorkerAdapterRehydratesMissingPersistedSourcePath(t *testing.T) {
	runner := &recordingProtocolRunner{}
	sourceDownloader := &recordingSourceDownloader{}
	artifactDownloader := &recordingArtifactDownloader{}
	adapter := PythonWorkerAdapter{Runner: runner, SourceDownloader: sourceDownloader, ArtifactDownloader: artifactDownloader}
	job := domain.Job{
		ID:          "render-job-1",
		Kind:        "clip-render",
		ParentJobID: "parent-job-1",
		Metadata: map[string]any{
			"source_path":   "output/parent/source.mp4",
			"source_object": map[string]any{"bucket": "youtube-downloads", "key": "source.mp4"},
		},
	}
	if err := adapter.Run(context.Background(), job, "output/parent", nil); err != nil {
		t.Fatal(err)
	}
	if artifactDownloader.jobID != "parent-job-1" || artifactDownloader.destination != filepath.Join("output", "parent", "source.mp4") {
		t.Fatalf("expected missing source path to be restored from the parent master artifact, got %#v", artifactDownloader)
	}
	if sourceDownloader.bucket != "" || sourceDownloader.key != "" {
		t.Fatalf("clip render fell back to the obsolete source object: %#v", sourceDownloader)
	}
	if runner.request["source_path"] != filepath.Join("output", "parent", "source.mp4") || runner.request["source_object"] != nil {
		t.Fatalf("unexpected worker request: %#v", runner.request)
	}
}

func TestPythonWorkerAdapterSendsJSONLJobRequest(t *testing.T) {
	runner := &recordingProtocolRunner{}
	adapter := PythonWorkerAdapter{
		PythonBinary: "python-test",
		WorkerScript: "python_worker.py",
		Runner:       runner,
	}
	job := domain.Job{
		ID:        "job-1",
		SourceURL: "https://example.com/video.mp4",
		ClipCount: 4,
		Metadata: map[string]any{
			"headers": map[string]string{
				"X-AI-Provider": "openrouter",
				"X-AI-Api-Key":  "secret",
			},
			"layout_format": "streamer_stack",
			"facecam_size":  "large",
		},
	}
	var logs []string

	if err := adapter.Run(context.Background(), job, "output/job-1", func(message string) { logs = append(logs, message) }); err != nil {
		t.Fatalf("run worker: %v", err)
	}
	if runner.spec.Name != "python-test" {
		t.Fatalf("unexpected command: %#v", runner.spec)
	}
	expectedArgs := []string{"-u", "python_worker.py"}
	if len(runner.spec.Args) != len(expectedArgs) {
		t.Fatalf("unexpected args: %#v", runner.spec.Args)
	}
	for i, expected := range expectedArgs {
		if runner.spec.Args[i] != expected {
			t.Fatalf("arg %d: expected %q, got %q", i, expected, runner.spec.Args[i])
		}
	}
	if runner.request["id"] != "job-1" || runner.request["operation"] != "clip_generation" {
		t.Fatalf("unexpected worker request: %#v", runner.request)
	}
	if runner.request["source_url"] != job.SourceURL || runner.request["output_dir"] != "output/job-1" {
		t.Fatalf("unexpected job inputs: %#v", runner.request)
	}
	if runner.request["layout_format"] != "streamer_stack" || runner.request["facecam_size"] != "large" {
		t.Fatalf("layout options were not forwarded: %#v", runner.request)
	}
	headers, ok := runner.request["headers"].(map[string]string)
	if !ok || headers["X-AI-Provider"] != "openrouter" || headers["X-AI-Api-Key"] != "secret" {
		t.Fatalf("clip-generation AI headers were not forwarded: %#v", runner.request)
	}
	if len(logs) != 1 || logs[0] != "worker started" {
		t.Fatalf("unexpected logs: %#v", logs)
	}
}

func TestPythonWorkerAdapterSendsDeferredDiscoveryFlag(t *testing.T) {
	runner := &recordingProtocolRunner{}
	adapter := PythonWorkerAdapter{Runner: runner}
	job := domain.Job{
		ID:        "job-deferred",
		Kind:      "clip-generation",
		SourceURL: "https://example.com/video.mp4",
		Metadata:  map[string]any{"defer_render": true},
	}
	if err := adapter.Run(context.Background(), job, "output/job-deferred", nil); err != nil {
		t.Fatalf("run deferred worker: %v", err)
	}
	if runner.request["operation"] != "clip_generation" || runner.request["defer_render"] != true {
		t.Fatalf("unexpected deferred worker request: %#v", runner.request)
	}
}

func TestPythonWorkerAdapterSendsOneClipRenderRequest(t *testing.T) {
	runner := &recordingProtocolRunner{}
	adapter := PythonWorkerAdapter{Runner: runner}
	job := domain.Job{
		ID:          "render-job-1",
		Kind:        "clip-render",
		ParentJobID: "parent-job-1",
		ClipIndex:   3,
		Metadata: map[string]any{
			"source_path":   "output/parent/source.mp4",
			"layout_format": "streamer_stack",
			"facecam_size":  "large",
		},
	}
	if err := adapter.Run(context.Background(), job, "output/parent", nil); err != nil {
		t.Fatalf("run clip render worker: %v", err)
	}
	if runner.request["operation"] != "clip_render" || runner.request["clip_index"] != 3 || runner.request["parent_job_id"] != "parent-job-1" {
		t.Fatalf("unexpected clip render request: %#v", runner.request)
	}
	if runner.request["source_path"] != "output/parent/source.mp4" || runner.request["layout_format"] != "streamer_stack" || runner.request["facecam_size"] != "large" {
		t.Fatalf("clip render inputs were not forwarded: %#v", runner.request)
	}
}

func TestPythonWorkerAdapterReusesPersistedSourceForClipRender(t *testing.T) {
	runner := &recordingProtocolRunner{}
	downloader := &recordingSourceDownloader{}
	adapter := PythonWorkerAdapter{Runner: runner, SourceDownloader: downloader}
	outputDir := t.TempDir()
	sourcePath := filepath.Join(outputDir, "source.mp4")
	if err := os.WriteFile(sourcePath, []byte("source"), 0o600); err != nil {
		t.Fatal(err)
	}
	job := domain.Job{
		ID:          "render-job-2",
		Kind:        "clip-render",
		ParentJobID: "parent-job-1",
		ClipIndex:   1,
		Metadata: map[string]any{
			"source_object": map[string]any{"bucket": "videos", "key": "source.mp4"},
			"source_path":   sourcePath,
		},
	}
	if err := adapter.Run(context.Background(), job, outputDir, nil); err != nil {
		t.Fatalf("run clip render worker: %v", err)
	}
	if downloader.bucket != "" || downloader.key != "" {
		t.Fatalf("clip render re-downloaded persisted source: %#v", downloader)
	}
	if runner.request["source_path"] != sourcePath || runner.request["source_object"] != nil {
		t.Fatalf("unexpected persisted source request: %#v", runner.request)
	}
}
