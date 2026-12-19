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

func (fakeDiscoveryRunner) Run(_ context.Context, id, op string, p map[string]any, h map[string]string) (json.RawMessage, error) {
	b, err := os.ReadFile(p["source_path"].(string))
	if err != nil || string(b) != "test" || op != "discovery" || h["X-AI-Api-Key"] != "private-value" {
		return nil, fmt.Errorf("bad worker request")
	}
	return json.RawMessage(`{"source_digest":"original","duration":10,"clips":[{"start":2,"end":6,"title":"Cut","score":75}]}`), nil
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
	q := &discoveryQueue{cloud: view, runner: fakeDiscoveryRunner{}, file: filepath.Join(t.TempDir(), "state.json"), secrets: map[string]map[string]string{}}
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
	if _, err = q.approved(context.Background(), p); err == nil {
		t.Fatal("allowed unapproved cut")
	}
	post(fmt.Sprintf(`{"action":"review","id":"%s","start":1,"end":7,"state":"approved"}`, p.DiscoveryID))
	plan, err := q.approved(context.Background(), p)
	if err != nil || plan["clip"].(moment).End != 7 || plan["source_digest"] != "original" {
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
}
