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

	"github.com/mutonby/openshorts/backend-go/internal/domain"
	"github.com/mutonby/openshorts/backend-go/internal/jobs"
	"github.com/mutonby/openshorts/backend-go/internal/storage"
)

func TestDiscoveryProjectReviews(t *testing.T) {
	ctx := context.Background()
	t.Setenv("NEXTCLOUD_DISCOVERY_ROOT", "media")
	dav := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "PROPFIND" {
			t.Errorf("unexpected %s", r.Method)
		}
		w.WriteHeader(207)
		fmt.Fprint(w, `<multistatus xmlns="DAV:"><response><href>/dav/media/test.mov</href><propstat><prop><getcontentlength>4</getcontentlength><getetag>v1</getetag></prop><status>HTTP/1.1 200 OK</status></propstat></response></multistatus>`)
	}))
	defer dav.Close()
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	store, err := storage.NewNextcloudStore(storage.NextcloudConfig{WebDAVURL: dav.URL + "/dav", Username: "test", AppPassword: "pass", RootPath: "Apps", SourceBucket: "old", ArtifactBucket: "out"})
	must(err)
	view, err := store.Discovery()
	must(err)
	dir := t.TempDir()
	first := &discoveryTask{ID: "first", Item: storage.CloudItem{Key: "test.mov", ETag: "v1", Size: 4}, State: "done", Duration: 100, SourceDigest: "v1", Spec: discoverySpec{Mode: "vision"}, Clips: []moment{{Start: 1, End: 4, Title: "A", State: "approved"}, {Start: 20, End: 22, State: "dismissed"}}}
	next := *first
	next.ID = "second"
	next.Spec.Mode = "transcript"
	next.Clips = []moment{{Start: 6, End: 9, Title: "B"}}
	changed := *first
	changed.ID = "changed"
	changed.SourceDigest = "different"
	changed.Clips = []moment{{Start: 6, End: 9, State: "approved"}}
	q := &discoveryQueue{file: filepath.Join(dir, "queue.json"), cloud: view, Tasks: []*discoveryTask{first, &next, &changed}}
	q.prepareProjects()
	cache := q.projectTranscript(next.Item, next.Spec)
	must(os.MkdirAll(filepath.Dir(cache), 0700))
	must(os.WriteFile(cache, []byte(`{"language":"es","text":"Hola","changes":["private"]}`), 0600))
	key := first.ProjectKey
	if len(q.Projects) != 2 || q.Projects[key].Count != 1 {
		t.Fatal("failed to isolate versions during migration")
	}
	s := &Server{store: jobs.NewMemoryStore(), discovery: q}
	s.config.OutputDir = dir
	syncNow := func() { s.syncDiscoveryProject(ctx, key) }
	syncNow()
	id := q.Projects[key].JobID
	job, ok := s.store.Get(ctx, id)
	if !ok || job.Metadata["approved_cut"] == nil || job.Metadata["defer_render"] != true {
		t.Fatalf("missing project: %+v", q.Projects[key])
	}
	review := func(task, state string, start float64) {
		t.Helper()
		r := httptest.NewRequest("POST", "/api/discovery", strings.NewReader(fmt.Sprintf(`{"action":"review","id":%q,"state":%q,"index":0,"start":%v,"end":9}`, task, state, start)))
		r.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		q.handle(w, r)
		if w.Code != 200 {
			t.Fatal(w.Body.String())
		}
		syncNow()
		if q.Projects[key].JobID != id {
			t.Fatal("project identity changed")
		}
	}
	review("second", "approved", 6.08)
	// Simulate the worker finishing while more approvals arrive.
	must(os.MkdirAll(job.OutputDir, 0700))
	file := filepath.Join(job.OutputDir, "source_metadata.json")
	must(os.WriteFile(file, []byte(`{"shorts":[{"start":1,"end":4,"language":"und","source_video_filename":"source.mov"}]}`), 0600))
	seed := []byte(`{"clips":[{"start":1,"end":4,"title":"Edited"}]}`)
	must(s.store.SetResult(ctx, id, seed))
	_, err = s.store.Transition(ctx, id, domain.JobStatusProcessing, "")
	must(err)
	_, err = s.store.Transition(ctx, id, domain.JobStatusClipsReady, "")
	must(err)
	syncNow()
	history := func(want int) []map[string]any {
		t.Helper()
		w := httptest.NewRecorder()
		s.projectHistory(w, httptest.NewRequest("GET", "/api/projects/history", nil))
		var data struct {
			Projects []struct {
				Title string
				Clips []map[string]any
			}
		}
		must(json.Unmarshal(w.Body.Bytes(), &data))
		if want == 0 && len(data.Projects) == 0 {
			return nil
		}
		if len(data.Projects) != 1 || data.Projects[0].Title != "test" || len(data.Projects[0].Clips) != want {
			t.Fatalf("expected %d in one project: %s", want, w.Body.String())
		}
		return data.Projects[0].Clips
	}
	if rows := history(2); rows[0]["title"] != "Edited" || rows[1]["start"] != 6.08 || rows[1]["source_video_filename"] != "source.mov" {
		t.Fatalf("bad merge: %v", rows)
	}
	must(s.store.SetResult(ctx, id, seed)) // interrupted DB update
	review("second", "approved", 6.08)
	recovered, _ := s.store.Get(ctx, id)
	if !strings.Contains(string(recovered.Result), "Hola") || strings.Contains(string(recovered.Result), "private") {
		t.Fatal("failed to restore clean transcript")
	}
	history(2)
	review("first", "dismissed", 1)
	if history(1)[0]["index"] != float64(1) {
		t.Fatal("discard moved a clip")
	}
	hidden, err := s.projectClipIsDeleted(ctx, id, 0)
	must(err)
	if !hidden {
		t.Fatal("discarded slot still editable")
	}
	review("second", "dismissed", 6.08)
	history(0)
	review("second", "approved", 6.08)
	if history(1)[0]["index"] != float64(1) {
		t.Fatal("reapproval lost slot")
	}
	review("second", "approved", 6.12)
	if history(1)[0]["index"] != float64(2) {
		t.Fatal("retime reused stale render")
	}
	w := httptest.NewRecorder()
	s.deleteProjectClip(w, httptest.NewRequest("DELETE", "/", nil), id, "2")
	if w.Code != 200 || next.Clips[0].State != "dismissed" {
		t.Fatalf("delete: %s %+v", w.Body.String(), next.Clips)
	}
	review("second", "approved", 6.12)
	if history(1)[0]["index"] != float64(3) {
		t.Fatal("reused a deleted slot")
	}
	all, err := s.store.ListByKind(ctx, "clip-generation")
	must(err)
	if len(all) != 1 {
		t.Fatal("created duplicate projects")
	}
	q.forgetProject(id, "")
	q.prepareProjects()
	if q.Projects[key] != nil || next.Clips[0].State != "saved" {
		t.Fatal("recreated deleted project")
	}
}
