package httpapi

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/mutonby/openshorts/backend-go/internal/storage"
)

type discoverySpec struct {
	OutputLanguage string            `json:"output_language,omitempty"`
	Mode           string            `json:"mode"`
	Profile        string            `json:"profile"`
	Prompt         string            `json:"prompt"`
	Min            int               `json:"min"`
	Max            int               `json:"max"`
	Limit          int               `json:"limit"`
	Dir            string            `json:"dir"`
	Recursive      bool              `json:"recursive"`
	Options        map[string]string `json:"options"`
}
type moment struct {
	Signature string  `json:"signature,omitempty"`
	Start     float64 `json:"start"`
	End       float64 `json:"end"`
	Title     string  `json:"title"`
	Reason    string  `json:"reason"`
	Hook      string  `json:"hook"`
	Score     int     `json:"score"`
	State     string  `json:"state"`
}
type discoveryTask struct {
	ProjectKey      string            `json:"project_key,omitempty"`
	CredentialGroup string            `json:"credential_group,omitempty"`
	SourceDigest    string            `json:"source_digest"`
	Width           int               `json:"width"`
	Height          int               `json:"height"`
	ID              string            `json:"id"`
	Item            storage.CloudItem `json:"item"`
	Spec            discoverySpec     `json:"spec"`
	State           string            `json:"state"`
	Error           string            `json:"error,omitempty"`
	Duration        float64           `json:"duration"`
	FPS             float64           `json:"fps,omitempty"`
	Clips           []moment          `json:"clips"`
}
type watchFolder struct {
	ID    string            `json:"id"`
	Spec  discoverySpec     `json:"spec"`
	Seen  map[string]string `json:"seen"`
	Next  int64             `json:"next"`
	Error string            `json:"error,omitempty"`
}
type discoveryQueue struct {
	Projects map[string]*discoveryProject `json:"projects,omitempty"`
	mu       sync.Mutex
	probeMu  sync.Mutex
	port     int
	cloud    *storage.NextcloudStore
	runner   OperationClient
	file     string
	secrets  map[string]map[string]string
	Tasks    []*discoveryTask `json:"tasks"`
	Watches  []*watchFolder   `json:"watches"`
	Paused   bool             `json:"paused"`
	Problem  string           `json:"problem,omitempty"`
}

func digest(v any) string { b, _ := json.Marshal(v); return fmt.Sprintf("%x", sha256.Sum256(b))[:32] }
func (s *Server) setupDiscovery() {
	store, ok := s.objectStorage.(*storage.NextcloudStore)
	if !ok || !store.Configured() {
		return
	}
	view, err := store.Discovery()
	if err != nil {
		s.discoveryError = err.Error()
		return
	}
	q := &discoveryQueue{cloud: view, runner: s.translationRunner, secrets: make(map[string]map[string]string), file: filepath.Join(s.config.OutputDir, ".openshorts", "discovery-"+digest(view.DiscoveryScope())+".json")}
	data, err := os.ReadFile(q.file)
	if (err != nil && !os.IsNotExist(err)) || (err == nil && json.Unmarshal(data, q) != nil) {
		s.discoveryError = "Cannot read discovery state"
		return
	}
	for _, job := range q.Tasks {
		if job.State == "running" {
			job.State = "queued"
		}
	}
	q.prepareProjects()
	s.discovery = q
	if s.scheduler != nil || s.runner != nil {
		go s.discoveryProjects()
	}
	q.port = s.config.Port
	s.mux.HandleFunc("/api/discovery", q.handle)
	s.mux.HandleFunc("/api/discovery/preview", func(w http.ResponseWriter, r *http.Request) {
		if !storage.VideoKey(r.URL.Query().Get("key")) || r.URL.Query().Get("bucket") != view.SourceBucketName() {
			http.Error(w, "Invalid video", 400)
			return
		}
		s.serveObject(w, r, view, view.SourceBucketName())
	})
	if q.runner != nil {
		go q.loop()
	}
}
func (q *discoveryQueue) save() error {
	b, err := json.Marshal(q)
	if err == nil {
		err = os.MkdirAll(filepath.Dir(q.file), 0700)
	}
	if err == nil {
		err = os.WriteFile(q.file+".tmp", b, 0600)
	}
	if err == nil {
		err = os.Rename(q.file+".tmp", q.file)
	}
	if err != nil {
		q.Problem = "Cannot save discovery state"
		q.Paused = true
	}
	return err
}
func (q *discoveryQueue) scan(ctx context.Context, spec discoverySpec, keys []string) ([]storage.CloudItem, error) {
	dirs := []string{spec.Dir}
	want := map[string]bool{}
	if len(keys) > 0 {
		dirs = nil
		parents := map[string]bool{}
		for _, key := range keys {
			if !storage.VideoKey(key) {
				return nil, fmt.Errorf("invalid video")
			}
			want[key] = true
			p := path.Dir(key)
			if p == "." {
				p = ""
			}
			if !parents[p] {
				dirs = append(dirs, p)
				parents[p] = true
			}
		}
	}
	var files []storage.CloudItem
	for i := 0; i < len(dirs); i++ {
		if len(dirs) > 1000 || len(files) > 20000 {
			return nil, fmt.Errorf("choose a smaller folder")
		}
		rows, err := q.cloud.Browse(ctx, dirs[i])
		if err != nil {
			return nil, err
		}
		for _, row := range rows {
			if row.Folder {
				if spec.Recursive && len(keys) == 0 {
					dirs = append(dirs, row.Key)
				}
			} else if row.Size > 0 && (len(keys) == 0 || want[row.Key]) {
				files = append(files, row)
				delete(want, row.Key)
			}
		}
	}
	if len(want) > 0 {
		return nil, fmt.Errorf("selection changed, refresh and try again")
	}
	return files, nil
}
func (watch *watchFolder) credentialGroup() string {
	if !watch.Spec.legacyTranscript() && len(watch.Spec.keyHeaders()) > 0 {
		return "watch:" + watch.ID
	}
	return digest(watch.Spec.Options)
}

func (job *discoveryTask) credentialGroup() string {
	if job.CredentialGroup != "" {
		return job.CredentialGroup
	}
	return digest(job.Spec.Options)
}

func (q *discoveryQueue) enqueue(spec discoverySpec, files []storage.CloudItem, group string) int {
	existing := map[string]bool{}
	for _, t := range q.Tasks {
		existing[t.ID] = true
	}
	n := 0
	for _, f := range files {
		id := digest([]any{f, spec.Mode, spec.Profile, spec.Prompt, spec.Min, spec.Max, spec.Limit, spec.Options})
		if spec.OutputLanguage != "" {
			id = digest([]string{id, spec.OutputLanguage})
		}
		if !existing[id] {
			if !spec.legacyTranscript() && len(spec.keyHeaders()) > 0 && group == "" {
				group = "scan:" + id
			}
			q.Tasks = append(q.Tasks, &discoveryTask{CredentialGroup: group, ID: id, Item: f, Spec: spec, State: "queued"})
			existing[id] = true
			n++
		}
	}
	return n
}

const speechHeader = "X-AI-Transcription-Provider"
const correctionHeader = "X-AI-Correction-Model"

func validEffort(value string) bool {
	switch value {
	case "", "none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra":
		return true
	}
	return false
}

// Local mode is only offered for the configured Speaches service.
func localSpeechModel() string {
	if os.Getenv("AI_TRANSCRIPTION_PROVIDER") != "openai-compatible" {
		return ""
	}
	u, err := url.Parse(os.Getenv("AI_TRANSCRIPTION_BASE_URL"))
	if err != nil || u.User != nil || (u.Scheme != "http" && u.Scheme != "https") || u.RawQuery != "" || u.Fragment != "" {
		return ""
	}
	switch strings.ToLower(u.Hostname()) {
	case "speaches", "host.docker.internal", "localhost", "127.0.0.1", "::1":
		return strings.TrimSpace(os.Getenv("AI_TRANSCRIPTION_MODEL"))
	}
	return ""
}

func (s discoverySpec) legacyTranscript() bool {
	return s.Mode == "transcript" && s.Options[speechHeader] == ""
}

func (s discoverySpec) keyHeaders() []string {
	var keys []string
	if s.Options["X-AI-Provider"] == "gemini" {
		keys = append(keys, "X-Gemini-Key")
	}
	if s.Options["X-AI-Provider"] == "openrouter" || s.Options[speechHeader] == "openrouter" {
		keys = append(keys, "X-AI-Api-Key")
	}
	return keys
}

func (s discoverySpec) credentials(r *http.Request) (map[string]string, error) {
	secrets := map[string]string{}
	for _, k := range s.keyHeaders() {
		value := strings.TrimSpace(r.Header.Get(k))
		if value == "" {
			return nil, fmt.Errorf("Falta la clave del proveedor seleccionado")
		}
		secrets[k] = value
	}
	return secrets, nil
}

func (s *discoverySpec) configureSpeech(r *http.Request) error {
	source := r.Header.Get(speechHeader)
	model := strings.TrimSpace(r.Header.Get("X-AI-Transcription-Model"))
	switch source {
	case "local":
		base := localSpeechModel()
		if base == "" {
			return fmt.Errorf("Whisper local no está configurado")
		}
		if model == "" {
			model = base
		} else if model != base && model != os.Getenv("DISCOVERY_WHISPER_MODEL") {
			return fmt.Errorf("Modelo de Whisper no configurado")
		}
	case "openrouter":
		if model == "" || len(model) > 200 {
			return fmt.Errorf("Elige un modelo de transcripción")
		}
		if route := r.Header.Get("X-AI-Transcription-OpenRouter-Provider"); route != "" {
			s.Options["X-AI-Transcription-OpenRouter-Provider"] = route
		}
	default:
		return fmt.Errorf("Proveedor de transcripción desconocido")
	}
	if correction := r.Header.Get(correctionHeader); correction != "" {
		effort := r.Header.Get("X-AI-Correction-Effort")
		frames := r.Header.Get("X-AI-Correction-Frames")
		if source != "local" || len(correction) > 160 || strings.TrimSpace(correction) == "" || !validEffort(effort) || (frames != "0" && frames != "1") {
			return fmt.Errorf("Comprueba las opciones de corrección")
		}
		s.Options[correctionHeader] = correction
		s.Options["X-AI-Correction-Effort"] = effort
		s.Options["X-AI-Correction-Frames"] = frames
	}
	s.Options[speechHeader] = source
	s.Options["X-AI-Transcription-Model"] = model
	s.Options["X-AI-Transcription-Language"] = r.Header.Get("X-AI-Transcription-Language")
	return nil
}

func (s *discoverySpec) configureAnalysis(r *http.Request) error {
	provider := r.Header.Get("X-AI-Provider")
	if provider == "" && s.Mode == "transcript" {
		return fmt.Errorf("Elige un proveedor de análisis")
	}
	if provider == "" || provider == "ollama" {
		r.Header.Set("X-Clip-Analysis-Provider", "ollama")
		if err := validateClipAnalysisSelection(r); err != nil {
			return err
		}
		s.Options = map[string]string{"X-Clip-Ollama-Base-Url": r.Header.Get("X-Clip-Ollama-Base-Url"), "X-Clip-Ollama-Model": r.Header.Get("X-Clip-Ollama-Model")}
		if s.Mode == "transcript" {
			if strings.Contains(strings.ToLower(s.Options["X-Clip-Ollama-Model"]), "cloud") {
				return fmt.Errorf("Elige un modelo local de Ollama")
			}
			s.Options["X-AI-Provider"] = "ollama"
		}
		return nil
	}
	modelHeader := "X-AI-Vision-Model"
	if s.Mode == "transcript" {
		modelHeader = "X-AI-Analyze-Model"
	}
	model := strings.TrimSpace(r.Header.Get(modelHeader))
	if model == "" || len(model) > 200 || model == "auto" {
		return fmt.Errorf("Elige un modelo de análisis")
	}
	s.Options = map[string]string{"X-AI-Provider": provider, modelHeader: model}
	if provider == "openai-codex" && s.Mode == "transcript" {
		const header = "X-AI-Analyze-Reasoning-Effort"
		effort := r.Header.Get(header)
		if !validEffort(effort) {
			return fmt.Errorf("Esfuerzo de razonamiento desconocido")
		}
		if effort != "" {
			s.Options[header] = effort
		}
	}
	switch provider {
	case "openai-codex", "gemini", "openrouter":
	case "lmstudio":
		u, err := url.Parse(r.Header.Get("X-AI-Base-Url"))
		if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.User != nil || u.Hostname() == "" || u.RawQuery != "" || u.Fragment != "" {
			return fmt.Errorf("Invalid LM Studio URL")
		}
		switch strings.ToLower(u.Hostname()) {
		case "localhost", "127.0.0.1", "::1", "host.docker.internal":
		default:
			return fmt.Errorf("Use a local LM Studio address")
		}
		s.Options["X-AI-Base-Url"] = u.Scheme + "://" + u.Host
	default:
		return fmt.Errorf("Proveedor de análisis desconocido")
	}
	return nil
}

// Older analyses lack FPS. Read just the stream metadata over the existing
// range proxy, without rerunning inference or holding the queue lock during I/O.
func (q *discoveryQueue) sourceFPS(ctx context.Context, id string) float64 {
	q.probeMu.Lock()
	defer q.probeMu.Unlock()
	q.mu.Lock()
	var item storage.CloudItem
	var fps float64
	for _, job := range q.Tasks {
		if job.ID == id && job.State == "done" {
			item, fps = job.Item, job.FPS
			break
		}
	}
	q.mu.Unlock()
	if fps > 0 || item.Key == "" || ctx.Err() != nil {
		return fps
	}
	ctx, cancel := context.WithTimeout(ctx, 25*time.Second)
	defer cancel()
	rows, err := q.scan(ctx, discoverySpec{}, []string{item.Key})
	if err != nil || len(rows) != 1 || rows[0] != item {
		return 0
	}
	params := url.Values{"bucket": {q.cloud.SourceBucketName()}, "key": {item.Key}}
	src := fmt.Sprintf("http://127.0.0.1:%d/api/discovery/preview?%s", q.port, params.Encode())
	raw, err := exec.CommandContext(ctx, "ffprobe", "-v", "error", "-protocol_whitelist", "http,tcp",
		"-select_streams", "v:0", "-show_entries", "stream=avg_frame_rate,r_frame_rate", "-of", "json", src).Output()
	if err != nil {
		return 0
	}
	var result struct {
		Streams []struct {
			Average string `json:"avg_frame_rate"`
			Rate    string `json:"r_frame_rate"`
		} `json:"streams"`
	}
	if json.Unmarshal(raw, &result) != nil || len(result.Streams) == 0 {
		return 0
	}
	for _, rate := range []string{result.Streams[0].Average, result.Streams[0].Rate} {
		n, d, _ := strings.Cut(rate, "/")
		num, e1 := strconv.Atoi(n)
		den, e2 := strconv.Atoi(d)
		if e1 == nil && e2 == nil && num > 0 && den > 0 {
			fps = float64(num) / float64(den)
			break
		}
	}
	if fps > 0 {
		q.mu.Lock()
		defer q.mu.Unlock()
		for _, job := range q.Tasks {
			if job.Item == item && job.State == "done" {
				job.FPS = fps
			}
		}
		q.save()
	}
	return fps
}

func (q *discoveryQueue) handle(w http.ResponseWriter, r *http.Request) {
	fail := func(msg string) { writeJSON(w, 400, map[string]string{"detail": msg}) }
	if r.Method == "GET" {
		if id := r.URL.Query().Get("timing"); id != "" {
			fps := q.sourceFPS(r.Context(), id)
			if fps <= 0 {
				fail("No se pudo leer la frecuencia de fotogramas del original")
				return
			}
			writeJSON(w, 200, map[string]float64{"fps": fps})
			return
		}
		if r.URL.Query().Has("dir") {
			rows, err := q.cloud.Browse(r.Context(), r.URL.Query().Get("dir"))
			if err != nil {
				fail(err.Error())
				return
			}
			writeJSON(w, 200, map[string]any{
				"items": rows, "root": q.cloud.DiscoveryRoot(), "bucket": q.cloud.SourceBucketName(),
				"localSpeechModel": localSpeechModel(), "discoveryWhisper": os.Getenv("DISCOVERY_WHISPER_MODEL"),
				"correctionModel": os.Getenv("DISCOVERY_CORRECTION_MODEL"),
			})
			return
		}
		if id := r.URL.Query().Get("corrections"); id != "" {
			q.mu.Lock()
			var file string
			for _, job := range q.Tasks {
				if job.ID == id && job.State == "done" && job.Spec.Options[correctionHeader] != "" {
					file = filepath.Join(q.cache(job.Item, job.Spec), "corrected.json")
					break
				}
			}
			q.mu.Unlock()
			var report struct {
				Changes json.RawMessage `json:"changes"`
			}
			data, err := os.ReadFile(file)
			if err != nil || json.Unmarshal(data, &report) != nil || report.Changes == nil {
				fail("No hay correcciones disponibles")
				return
			}
			w.Header().Set("Cache-Control", "no-store")
			writeJSON(w, 200, report)
			return
		}
		q.mu.Lock()
		defer q.mu.Unlock()
		writeJSON(w, 200, q)
		return
	}
	if r.Method != "POST" || !strings.HasPrefix(r.Header.Get("Content-Type"), "application/json") {
		fail("Expected JSON POST")
		return
	}
	var input struct {
		Action, ID, State string
		Index             int
		Start, End        float64
		Keys              []string
		Spec              discoverySpec
		Acknowledged      bool
	}
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&input) != nil {
		fail("Invalid request")
		return
	}
	spec := input.Spec
	var rows []storage.CloudItem
	var secrets = map[string]string{}
	if input.Action == "scan" || input.Action == "watch" {
		if spec.OutputLanguage != "" && (len(spec.OutputLanguage) != 2 || !validRediscoveryLanguage(spec.OutputLanguage)) {
			fail("Idioma de los textos no válido")
			return
		}
		if !input.Acknowledged || q.runner == nil || spec.Min < 1 || spec.Max < spec.Min || spec.Max > 300 || spec.Limit < 1 || spec.Limit > 15 || len(spec.Prompt) > 2000 || len(spec.Profile) > 100 || len(input.Keys) > 2000 {
			fail("Check permissions, worker and analysis settings")
			return
		}
		if spec.Mode == "vision" || (spec.Mode == "transcript" && r.Header.Get(speechHeader) != "") {
			if err := spec.configureAnalysis(r); err != nil {
				fail(err.Error())
				return
			}
			if spec.Mode == "transcript" {
				if err := spec.configureSpeech(r); err != nil {
					fail(err.Error())
					return
				}
			}
			var err error
			secrets, err = spec.credentials(r)
			if err != nil {
				fail(err.Error())
				return
			}
		} else if spec.Mode == "transcript" {
			spec.Options = translationHeaders(r)
			for _, k := range []string{"X-Gemini-Key", "X-AI-Api-Key"} {
				if spec.Options[k] != "" {
					secrets[k] = spec.Options[k]
				}
				delete(spec.Options, k)
			}
			if len(secrets) == 0 {
				fail("Configure transcription credentials in Settings")
				return
			}
		} else {
			fail("Unknown mode")
			return
		}
		if input.Action == "watch" && len(input.Keys) > 0 {
			fail("Select a folder")
			return
		}
		var err error
		rows, err = q.scan(r.Context(), spec, input.Keys)
		if err != nil {
			fail(err.Error())
			return
		}
	}
	q.mu.Lock()
	defer q.mu.Unlock()
	count := 0
	switch input.Action {
	case "scan", "watch":
		if input.Action == "scan" {
			count = q.enqueue(spec, rows, "")
			if count > 0 && len(secrets) > 0 {
				q.secrets[q.Tasks[len(q.Tasks)-1].credentialGroup()] = secrets
			}
		} else {
			id := digest(spec)
			for _, watch := range q.Watches {
				if watch.ID == id {
					fail("Already watching")
					return
				}
			}
			watch := &watchFolder{ID: id, Spec: spec, Seen: map[string]string{}, Next: time.Now().Unix() + 60}
			for _, f := range rows {
				watch.Seen[f.Key] = digest(f)
			}
			q.Watches = append(q.Watches, watch)
			if len(secrets) > 0 {
				q.secrets[watch.credentialGroup()] = secrets
			}
		}
	case "unwatch":
		for i, v := range q.Watches {
			if v.ID == input.ID {
				q.Watches = append(q.Watches[:i], q.Watches[i+1:]...)
				break
			}
		}
	case "pause":
		q.Paused = !q.Paused
		q.Problem = ""
	case "retry-project":
		if p := q.Projects[input.ID]; p == nil || p.State != "failed" {
			fail("Proyecto no disponible")
			return
		}
		q.queueProject(input.ID)
	case "retry", "review":
		found := false
		for _, job := range q.Tasks {
			if job.ID != input.ID {
				continue
			}
			found = true
			if input.Action == "review" {
				if input.Index < 0 || input.Index >= len(job.Clips) || input.Start < 0 || input.End <= input.Start || input.End > job.Duration || !(input.State == "approved" || input.State == "dismissed" || input.State == "saved" || input.State == "") {
					fail("Invalid cut")
					return
				}
				c := &job.Clips[input.Index]
				previous, project := *c, q.Projects[job.ProjectKey]
				wasApproved := c.State == "approved"
				c.Start = input.Start
				c.End = input.End
				c.State = input.State
				if wasApproved || c.State == "approved" {
					q.queueProject(job.ProjectKey)
				}
				if q.save() != nil {
					*c = previous
					if project != nil {
						q.Projects[job.ProjectKey] = project
					} else {
						delete(q.Projects, job.ProjectKey)
					}
					fail(q.Problem)
					return
				}
				writeJSON(w, 200, map[string]int{"added": 0})
				return
			} else if job.State == "failed" || job.State == "credentials" {
				if !job.Spec.legacyTranscript() && len(job.Spec.keyHeaders()) > 0 {
					if r.Header.Get("X-AI-Provider") != job.Spec.Options["X-AI-Provider"] || r.Header.Get(speechHeader) != job.Spec.Options[speechHeader] {
						fail("Restaura los proveedores originales")
						return
					}
					credentials, err := job.Spec.credentials(r)
					if err != nil {
						fail(err.Error())
						return
					}
					q.secrets[job.credentialGroup()] = credentials
				} else if job.Spec.legacyTranscript() {
					headers := translationHeaders(r)
					if headers["X-AI-Provider"] != job.Spec.Options["X-AI-Provider"] || headers["X-AI-Base-Url"] != job.Spec.Options["X-AI-Base-Url"] {
						fail("Restore the original provider and base URL")
						return
					}
					if headers["X-AI-Api-Key"] == "" && headers["X-Gemini-Key"] == "" {
						fail("Missing API key")
						return
					}
					q.secrets[job.credentialGroup()] = map[string]string{"X-AI-Api-Key": headers["X-AI-Api-Key"], "X-Gemini-Key": headers["X-Gemini-Key"]}
				}
				job.State = "queued"
				job.Error = ""
			}
		}
		if !found {
			fail("Task not found")
			return
		}
	default:
		fail("Unknown action")
		return
	}
	if q.save() != nil {
		fail(q.Problem)
		return
	}
	writeJSON(w, 200, map[string]int{"added": count})
}
func (q *discoveryQueue) loop() {
	for {
		if !q.step() {
			time.Sleep(3 * time.Second)
		}
	}
}
func (q *discoveryQueue) step() bool {
	q.mu.Lock()
	defer q.mu.Unlock()
	if q.Paused {
		return false
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Hour)
	defer cancel()
	for _, watch := range q.Watches {
		if watch.Next > time.Now().Unix() {
			continue
		}
		q.mu.Unlock()
		rows, err := q.scan(ctx, watch.Spec, nil)
		q.mu.Lock()
		watch.Next = time.Now().Unix() + 60
		if err != nil {
			watch.Error = err.Error()
			q.save()
			return false
		}
		active := false
		for _, w := range q.Watches {
			if w == watch {
				active = true
			}
		}
		if !active {
			return true
		}
		watch.Error = ""
		current := map[string]string{}
		var stable []storage.CloudItem
		for _, row := range rows {
			current[row.Key] = digest(row)
			if watch.Seen[row.Key] == current[row.Key] {
				stable = append(stable, row)
			}
		}
		q.enqueue(watch.Spec, stable, watch.credentialGroup())
		watch.Seen = current
		q.save()
		break
	}
	if q.Paused {
		return false
	}
	for _, job := range q.Tasks {
		if job.State != "queued" && job.State != "credentials" {
			continue
		}
		keys := q.secrets[job.credentialGroup()]
		if (job.Spec.legacyTranscript() || len(job.Spec.keyHeaders()) > 0) && len(keys) == 0 {
			job.State = "credentials"
			continue
		}
		headers := map[string]string{}
		for k, v := range job.Spec.Options {
			headers[k] = v
		}
		for k, v := range keys {
			headers[k] = v
		}
		job.State = "running"
		if q.save() != nil {
			job.State = "queued"
			return false
		}
		q.mu.Unlock()
		result, err := q.analyze(ctx, job, headers)
		q.mu.Lock()
		if err != nil {
			job.State = "failed"
			job.Error = err.Error()
		} else {
			job.State = "done"
			job.Clips = result.Clips
			job.SourceDigest = result.SourceDigest
			job.ProjectKey = job.projectKey()
			job.Duration = result.Duration
			job.FPS = result.FPS
			job.Width, job.Height = result.Width, result.Height
		}
		q.save()
		return true
	}
	return false
}
func (q *discoveryQueue) analyze(ctx context.Context, job *discoveryTask, headers map[string]string) (discoveryTask, error) {
	var result discoveryTask
	key := job.Item.Key
	if job.Item.ETag == "" || job.Item.Size <= 0 || job.Item.Size > 16<<30 {
		return result, fmt.Errorf("Missing Nextcloud version or invalid source size")
	}
	params := url.Values{"bucket": {q.cloud.SourceBucketName()}, "key": {key}, "version": {job.Item.ETag}}
	file := fmt.Sprintf("http://127.0.0.1:%d/api/discovery/preview?%s", q.port, params.Encode())
	rows, err := q.scan(ctx, job.Spec, []string{key})
	if err != nil || len(rows) != 1 || rows[0] != job.Item {
		return result, fmt.Errorf("Source changed. Scan again.")
	}
	raw, err := q.runner.Run(ctx, job.ID, "discovery", map[string]any{"source_path": file, "source_size": job.Item.Size, "spec": job.Spec, "cache": q.cache(job.Item, job.Spec)}, headers)
	if err != nil {
		return result, discoveryWorkerError(err)
	}
	if json.Unmarshal(raw, &result) != nil || result.Duration <= 0 || result.SourceDigest == "" {
		return result, fmt.Errorf("Invalid discovery result")
	}
	return result, nil
}

// Worker errors can contain private paths, URLs or provider responses.
func discoveryWorkerError(err error) error {
	switch err.Error() {
	case "Ollama exhausted the output budget":
		return fmt.Errorf("Ollama agotó el límite de salida. Prueba un modelo con menos razonamiento")
	case "Ollama returned an empty clip analysis response":
		return fmt.Errorf("Ollama no devolvió contenido. Comprueba el modelo y vuelve a intentarlo")
	case "Ollama returned invalid JSON for clip analysis", "Ollama returned invalid clip structure":
		return fmt.Errorf("Ollama devolvió un resultado con formato incorrecto. Reintenta o cambia de modelo")
	case "No decodable frames", "Motion scan failed", "Invalid media duration":
		return fmt.Errorf("No se pudo leer el vídeo. Comprueba el archivo y su formato")
	default:
		return fmt.Errorf("Analysis failed. Check media, model and provider settings.")
	}
}
func (q *discoveryQueue) approved(ctx context.Context, p processRequest) (map[string]any, error) {
	q.mu.Lock()
	var selected moment
	var sourceDigest string
	var item storage.CloudItem
	var spec discoverySpec
	for _, job := range q.Tasks {
		if job.ID == p.DiscoveryID && p.DiscoveryIndex >= 0 && p.DiscoveryIndex < len(job.Clips) {
			selected = job.Clips[p.DiscoveryIndex]
			sourceDigest = job.SourceDigest
			item = job.Item
			spec = job.Spec
			break
		}
	}
	q.mu.Unlock()
	if selected.State != "approved" || p.SourceObject["bucket"] != q.cloud.SourceBucketName() || p.SourceObject["key"] != item.Key {
		return nil, fmt.Errorf("Approve this cut first")
	}
	rows, err := q.scan(ctx, spec, []string{item.Key})
	if err != nil || len(rows) != 1 || rows[0] != item {
		return nil, fmt.Errorf("Source changed. Scan again.")
	}
	plan := map[string]any{"clip": selected, "source_digest": sourceDigest, "etag": item.ETag, "size_bytes": item.Size}
	if file := q.projectTranscript(item, spec); file != "" {
		plan["transcript"] = file
	}
	return plan, nil
}

func (q *discoveryQueue) projectTranscript(item storage.CloudItem, spec discoverySpec) string {
	if spec.Mode == "transcript" {
		name := "transcript.json"
		if spec.Options[correctionHeader] != "" {
			name = "corrected.json"
		}
		return filepath.Join(q.cache(item, spec), name)
	}
	return ""
}
func (q *discoveryQueue) cache(item storage.CloudItem, spec discoverySpec) string {
	key := []any{q.cloud.DiscoveryScope(), item, spec.Mode, spec.Options}
	if spec.Options[correctionHeader] != "" {
		key = append(key, spec.Profile, spec.Prompt)
	}
	return filepath.Join(filepath.Dir(q.file), "features", digest(key))
}
