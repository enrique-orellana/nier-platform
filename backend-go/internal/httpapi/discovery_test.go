package httpapi

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/mutonby/openshorts/backend-go/internal/storage"
)

type fakeDiscoveryRunner struct{}

func TestDiscoveryLanguageAndEmptyMaster(t *testing.T) {
	q := &discoveryQueue{}
	items := []storage.CloudItem{{Key: "source.mov"}}
	spec := discoverySpec{Mode: "vision", OutputLanguage: "it"}
	if q.enqueue(spec, items, "") != 1 || q.enqueue(spec, items, "") != 0 {
		t.Fatal("did not deduplicate same language")
	}
	spec.OutputLanguage = "de"
	if q.enqueue(spec, items, "") != 1 {
		t.Fatal("reused analysis in a different language")
	}
	s := &Server{}
	s.config.OutputDir = t.TempDir()
	dir := filepath.Join(s.config.OutputDir, "test")
	if err := os.MkdirAll(dir, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "source_metadata.json"), []byte(`{"shorts":[{"start":10,"end":13}],"transcript":{"language":"und","segments":[]}}`), 0600); err != nil {
		t.Fatal(err)
	}
	w := httptest.NewRecorder()
	s.clipTranscript(w, context.Background(), "test", 0)
	if w.Code != 200 || !strings.Contains(w.Body.String(), `"captions":[]`) || !strings.Contains(w.Body.String(), `"durationSec":3`) {
		t.Fatalf("invalid empty track: %d %s", w.Code, w.Body.String())
	}
	w = httptest.NewRecorder()
	s.clipTranscript(w, context.Background(), "test", 1)
	if w.Code != 404 {
		t.Fatal("accepted invalid index")
	}
}

func (fakeDiscoveryRunner) Run(_ context.Context, id, op string, p map[string]any, h map[string]string) (json.RawMessage, error) {
	src := p["source_path"].(string)
	if !strings.HasPrefix(src, "http://127.0.0.1:8000/api/discovery/preview?") || !strings.Contains(src, "version=v1") || op != "discovery" || h["X-AI-Api-Key"] != "private-value" {
		return nil, fmt.Errorf("bad worker request")
	}
	return json.RawMessage(`{"source_digest":"original","duration":10,"fps":25,"clips":[{"start":2,"end":6,"title":"Cut","score":75}]}`), nil
}
func TestDiscoveryWorkerError(t *testing.T) {
	if !strings.Contains(discoveryWorkerError(fmt.Errorf("Ollama exhausted the output budget")).Error(), "límite") {
		t.Fatal("missing output budget explanation")
	}
	if strings.Contains(discoveryWorkerError(fmt.Errorf("Ollama exhausted the output budget: private")).Error(), "private") {
		t.Fatal("leaked internal worker details")
	}
}

func TestDiscoveryNextcloud(t *testing.T) {
	t.Setenv("NEXTCLOUD_DISCOVERY_ROOT", "arthouse")
	cloud := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == "GET" && r.URL.Path == "/dav/arthouse/a b.mp4" {
			fmt.Fprint(w, "test")
			return
		}
		if r.Method != "PROPFIND" || r.URL.Path != "/dav/arthouse/" || r.Header.Get("Depth") != "1" {
			t.Errorf("unexpected request %s %s", r.Method, r.URL.Path)
			w.WriteHeader(400)
			return
		}
		w.WriteHeader(207)
		fmt.Fprint(w, `<multistatus xmlns="DAV:">`)
		for _, leaf := range []string{"a%20b.mp4", "notes.txt", "child/b.mp4", "../other.mp4", "%2e%2e/out.mp4"} {
			fmt.Fprintf(w, `<response><href>/dav/arthouse/%s</href><propstat><prop><getcontentlength>4</getcontentlength><getetag>v1</getetag></prop><status>HTTP/1.1 200 OK</status></propstat></response>`, leaf)
		}
		fmt.Fprint(w, `</multistatus>`)
	}))
	defer cloud.Close()
	original, err := storage.NewNextcloudStore(storage.NextcloudConfig{WebDAVURL: cloud.URL + "/dav", Username: "user", AppPassword: "pass", RootPath: "Apps", SourceBucket: "old", ArtifactBucket: "out"})
	if err != nil {
		t.Fatal(err)
	}
	view, err := original.Discovery()
	if err != nil {
		t.Fatal(err)
	}
	if _, err = view.Browse(context.Background(), "../Apps"); err == nil {
		t.Fatal("escaped root")
	}
	q := &discoveryQueue{port: 8000, cloud: view, runner: fakeDiscoveryRunner{}, file: filepath.Join(t.TempDir(), "state.json"), secrets: map[string]map[string]string{}}
	post := func(body string) {
		r := httptest.NewRequest("POST", "/api/discovery", strings.NewReader(body))
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("X-AI-Api-Key", "private-value")
		w := httptest.NewRecorder()
		q.handle(w, r)
		if w.Code != 200 {
			t.Fatal(w.Body.String())
		}
	}
	scan := `{"action":"scan","acknowledged":true,"spec":{"mode":"transcript","min":1,"max":10,"limit":3}}`
	post(scan)
	post(scan)
	if len(q.Tasks) != 1 || q.Tasks[0].Item.ETag != "v1" || !q.step() || q.Tasks[0].State != "done" {
		t.Fatalf("wrong jobs: %+v", q.Tasks)
	}
	b, err := os.ReadFile(q.file)
	if err != nil || strings.Contains(string(b), "private-value") {
		t.Fatal("credentials persisted or missing state")
	}
	p := processRequest{DiscoveryID: q.Tasks[0].ID, SourceObject: map[string]any{"key": "a b.mp4", "bucket": view.SourceBucketName()}}
	if q.sourceFPS(context.Background(), p.DiscoveryID) != 25 || q.sourceFPS(context.Background(), "unknown") != 0 {
		t.Fatal("wrong cached timing")
	}
	if _, err = q.approved(context.Background(), p); err == nil {
		t.Fatal("allowed unapproved cut")
	}
	post(fmt.Sprintf(`{"action":"review","id":"%s","start":1.28,"end":7.28,"state":"approved"}`, p.DiscoveryID))
	plan, err := q.approved(context.Background(), p)
	if err != nil || plan["clip"].(moment).Start != 1.28 || plan["clip"].(moment).End != 7.28 || plan["source_digest"] != "original" {
		t.Fatal("approval lost", err)
	}
	post(strings.Replace(scan, "scan", "watch", 1))
	q.Watches[0].Next = 0
	q.step()
	if len(q.Tasks) != 1 {
		t.Fatal("watch repeated work")
	}
	if err = original.DownloadSourceObject(context.Background(), view.SourceBucketName(), "a b.mp4", filepath.Join(t.TempDir(), "source.mp4"), 100); err != nil {
		t.Fatal(err)
	}
	submit := func(action, key string, want int) {
		r := httptest.NewRequest("POST", "/api/discovery", strings.NewReader(strings.Replace(strings.Replace(scan, "transcript", "vision", 1), "scan", action, 1)))
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("X-AI-Provider", "openrouter")
		r.Header.Set("X-AI-Vision-Model", "chosen")
		r.Header.Set("X-AI-Api-Key", key)
		w := httptest.NewRecorder()
		q.handle(w, r)
		if w.Code != want {
			t.Fatalf("unexpected status %d: %s", w.Code, w.Body.String())
		}
	}
	submit("scan", "", 400)
	submit("scan", "private-scan", 200)
	submit("scan", "private-duplicate", 200)
	submit("watch", "private-watch", 200)
	submit("watch", "private-duplicate", 400)
	job := q.Tasks[len(q.Tasks)-1]
	watch := q.Watches[len(q.Watches)-1]
	if q.secrets[job.credentialGroup()]["X-AI-Api-Key"] != "private-scan" || q.secrets[watch.credentialGroup()]["X-AI-Api-Key"] != "private-watch" {
		t.Fatal("duplicate replaced credentials")
	}
	b, err = os.ReadFile(q.file)
	if err != nil || strings.Contains(string(b), "private-") {
		t.Fatal("vision key persisted")
	}
	q.secrets = map[string]map[string]string{}
	q.step()
	if job.State != "credentials" {
		t.Fatal("missing vision key must pause the task")
	}

	t.Setenv("AI_TRANSCRIPTION_PROVIDER", "openai-compatible")
	t.Setenv("AI_TRANSCRIPTION_BASE_URL", "http://speaches:8000/v1")
	t.Setenv("AI_TRANSCRIPTION_MODEL", "whisper-test")
	q.Tasks = nil
	q.Watches = nil
	q.runner = localSpeechRunner{}
	r := httptest.NewRequest("POST", "/api/discovery", strings.NewReader(scan))
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set(speechHeader, "local")
	r.Header.Set("X-AI-Provider", "ollama")
	r.Header.Set("X-Clip-Ollama-Base-Url", "http://127.0.0.1:11434")
	r.Header.Set("X-Clip-Ollama-Model", "local-text")
	w := httptest.NewRecorder()
	q.handle(w, r)
	if w.Code != 200 || len(q.Tasks) != 1 || !q.step() || q.Tasks[0].State != "done" {
		t.Fatalf("local scan did not run without keys: %d %s", w.Code, w.Body.String())
	}
	task := q.Tasks[0]
	task.Spec.Options[correctionHeader] = "astra"
	dir := q.cache(task.Item, task.Spec)
	other := task.Spec
	other.Prompt = "different vocabulary"
	if dir == q.cache(task.Item, other) {
		t.Fatal("corrections reused across directions")
	}
	if err := os.MkdirAll(dir, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "corrected.json"), []byte(`{"text":"private","changes":[{"original":"test"}]}`), 0600); err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{task.ID, "../other"} {
		w := httptest.NewRecorder()
		q.handle(w, httptest.NewRequest("GET", "/api/discovery?corrections="+id, nil))
		if id == task.ID {
			if w.Code != 200 || strings.Contains(w.Body.String(), "private") || !strings.Contains(w.Body.String(), "original") {
				t.Fatal("wrong correction report")
			}
		} else if w.Code != 400 {
			t.Fatal("accepted unknown job")
		}
	}
}

func TestVisionProviders(t *testing.T) {
	for _, tc := range []struct {
		provider, model, origin, key string
		valid                        bool
	}{
		{"openai-codex", "chosen", "", "", true},
		{"gemini", "chosen", "", "X-Gemini-Key", true},
		{"openrouter", "chosen", "", "X-AI-Api-Key", true},
		{"lmstudio", "chosen", "http://host.docker.internal:1234", "", true},
		{"lmstudio", "chosen", "http://user:pass@localhost:1234", "", false},
		{"lmstudio", "chosen", "https://example.org", "", false},
		{"unknown", "chosen", "", "", false},
		{"openai-codex", "", "", "", false},
	} {
		t.Run(tc.provider, func(t *testing.T) {
			r := httptest.NewRequest("POST", "/api/discovery", nil)
			r.Header.Set("X-AI-Provider", tc.provider)
			r.Header.Set("X-AI-Vision-Model", tc.model)
			r.Header.Set("X-AI-Base-Url", tc.origin)
			r.Header.Set("X-AI-Api-Key", "private")
			spec := discoverySpec{Mode: "vision", Options: map[string]string{"injected": "private"}}
			err := spec.configureAnalysis(r)
			if (err == nil) != tc.valid {
				t.Fatalf("unexpected validation: %v", err)
			}
			if !tc.valid {
				return
			}
			data, _ := json.Marshal(spec)
			if strings.Contains(string(data), "private") || strings.Join(spec.keyHeaders(), "") != tc.key || spec.Options["X-AI-Vision-Model"] != tc.model || spec.Options["X-AI-Provider"] != tc.provider {
				t.Fatal("incorrect provider, credential or model")
			}
		})
	}
}

type localSpeechRunner struct{}

func (localSpeechRunner) Run(_ context.Context, id, op string, p map[string]any, h map[string]string) (json.RawMessage, error) {
	if h[speechHeader] != "local" || h["X-AI-Transcription-Model"] != "whisper-test" || h["X-Clip-Ollama-Model"] != "local-text" || h["X-AI-Api-Key"] != "" || h["X-Gemini-Key"] != "" {
		return nil, fmt.Errorf("wrong local route")
	}
	return json.RawMessage(`{"source_digest":"local","duration":10,"clips":[]}`), nil
}

func TestDiscoveryCorrection(t *testing.T) {
	t.Setenv("AI_TRANSCRIPTION_PROVIDER", "openai-compatible")
	t.Setenv("AI_TRANSCRIPTION_MODEL", "medium")
	t.Setenv("AI_TRANSCRIPTION_BASE_URL", "http://speaches:8000/v1")
	t.Setenv("DISCOVERY_WHISPER_MODEL", "large")
	spec := discoverySpec{Mode: "transcript", Options: map[string]string{}}
	r := httptest.NewRequest("POST", "/api/discovery", nil)
	r.Header.Set(speechHeader, "local")
	r.Header.Set("X-AI-Transcription-Model", "large")
	r.Header.Set(correctionHeader, "astra")
	r.Header.Set("X-AI-Correction-Effort", "high")
	if spec.configureSpeech(r) == nil {
		t.Fatal("missing frame preference")
	}
	r.Header.Set("X-AI-Correction-Frames", "0")
	if spec.configureSpeech(r) != nil || spec.Options[correctionHeader] != "astra" || spec.Options["X-AI-Transcription-Model"] != "large" {
		t.Fatal("wrong correction settings")
	}
	r.Header.Set("X-AI-Transcription-Model", "unapproved")
	if spec.configureSpeech(r) == nil {
		t.Fatal("arbitrary model download")
	}
	r.Header.Set(speechHeader, "openrouter")
	if spec.configureSpeech(r) == nil {
		t.Fatal("correction for nonlocal speech")
	}
}

func TestDiscoveryTextEffort(t *testing.T) {
	const header = "X-AI-Analyze-Reasoning-Effort"
	r := httptest.NewRequest("POST", "/api/discovery", nil)
	r.Header.Set("X-AI-Provider", "openai-codex")
	r.Header.Set("X-AI-Analyze-Model", "astra")
	spec := discoverySpec{Mode: "transcript"}
	r.Header.Set(header, "unknown")
	if spec.configureAnalysis(r) == nil {
		t.Fatal("accepted invalid effort")
	}
	r.Header.Set(header, "ultra")
	if spec.configureAnalysis(r) != nil || spec.Options[header] != "ultra" {
		t.Fatal("lost effort")
	}
	r.Header.Set("X-AI-Provider", "gemini")
	if spec.configureAnalysis(r) != nil || spec.Options[header] != "" {
		t.Fatal("leaked effort")
	}
}

func TestDiscoverySpeechBoundaries(t *testing.T) {
	t.Setenv("AI_TRANSCRIPTION_PROVIDER", "openai-compatible")
	t.Setenv("AI_TRANSCRIPTION_MODEL", "local-test")
	t.Setenv("AI_TRANSCRIPTION_BASE_URL", "https://example.org/v1")
	r := httptest.NewRequest("POST", "/api/discovery", nil)
	r.Header.Set("X-AI-Provider", "gemini")
	r.Header.Set("X-AI-Analyze-Model", "text")
	r.Header.Set("X-AI-Transcription-Model", "voice")
	r.Header.Set("X-Gemini-Key", "private-text")
	r.Header.Set(speechHeader, "local")
	spec := discoverySpec{Mode: "transcript"}
	if err := spec.configureAnalysis(r); err != nil {
		t.Fatal(err)
	}
	if err := spec.configureSpeech(r); err == nil {
		t.Fatal("remote server offered as local")
	}
	r.Header.Set(speechHeader, "openrouter")
	if err := spec.configureSpeech(r); err != nil {
		t.Fatal(err)
	}
	if _, err := spec.credentials(r); err == nil {
		t.Fatal("Gemini credential accepted for speech")
	}
	r.Header.Set("X-AI-Api-Key", "private-voice")
	keys, err := spec.credentials(r)
	if err != nil || len(keys) != 2 || keys["X-AI-Api-Key"] != "private-voice" || keys["X-Gemini-Key"] != "private-text" {
		t.Fatal("missing separate keys")
	}
	b, _ := json.Marshal(spec)
	if strings.Contains(string(b), "private") {
		t.Fatal("speech or analysis secret persisted")
	}
}
