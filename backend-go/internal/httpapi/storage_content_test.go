package httpapi

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"

	"github.com/mutonby/openshorts/backend-go/internal/config"
	"github.com/mutonby/openshorts/backend-go/internal/domain"
	"github.com/mutonby/openshorts/backend-go/internal/storage"
)

func TestDiscoveryMasterReadsOnlyApprovedNextcloudOriginal(t *testing.T) {
	t.Setenv("NEXTCLOUD_DISCOVERY_ROOT", "media")
	dav := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/dav/media/a b.mp4" || r.Header.Get("If-Match") != `"v1"` {
			t.Errorf("unexpected request %s, If-Match %q", r.URL.Path, r.Header.Get("If-Match"))
			http.NotFound(w, r)
			return
		}
		if r.Header.Get("Range") == "bytes=3-4" {
			w.WriteHeader(412)
			return
		}
		if r.Header.Get("Range") != "bytes=1-2" {
			t.Error("lost range")
		}
		w.Header().Set("ETag", `"v1"`)
		w.Header().Set("Content-Range", "bytes 1-2/5")
		w.WriteHeader(206)
		fmt.Fprint(w, "bc")
	}))
	defer dav.Close()
	store, err := storage.NewNextcloudStore(storage.NextcloudConfig{WebDAVURL: dav.URL + "/dav", Username: "test", AppPassword: "pass", RootPath: "Apps", SourceBucket: "old", ArtifactBucket: "out"})
	if err != nil {
		t.Fatal(err)
	}
	s := NewServer(config.Config{OutputDir: t.TempDir()})
	s.objectStorage = store
	s.setupDiscovery()
	q := s.discovery
	task := &discoveryTask{Item: storage.CloudItem{Key: "a b.mp4", ETag: `"v1"`, Size: 5}, State: "done", SourceDigest: "abc"}
	q.Tasks = []*discoveryTask{task}
	q.prepareProjects()
	meta := map[string]any{"discovery_scope": digest(q.cloud.DiscoveryScope()), "discovery_source": task.ProjectKey, "approved_cut": map[string]any{"source_digest": "abc"}, "source_object": map[string]any{"bucket": q.cloud.SourceBucketName(), "key": task.Item.Key}}
	check := func(rng string, want int) {
		t.Helper()
		job, err := s.store.Create(context.Background(), domain.CreateJobInput{Kind: "clip-generation", Metadata: meta})
		if err != nil {
			t.Fatal(err)
		}
		r := httptest.NewRequest("GET", s.directMasterArtifactURL(job.ID, "source.mp4"), nil)
		r.Header.Set("Range", rng)
		w := httptest.NewRecorder()
		s.Handler().ServeHTTP(w, r)
		if w.Code != want || (want == 206 && (w.Body.String() != "bc" || w.Header().Get("Content-Range") != "bytes 1-2/5" || w.Header().Get("Accept-Ranges") != "bytes")) {
			t.Fatalf("got %d %q", w.Code, w.Body.String())
		}
	}
	check("bytes=1-2", 206)
	check("bytes=3-4", 412)
	q.Tasks = nil
	meta["approved_cut"] = map[string]any{"source_digest": "abc", "etag": `"v1"`}
	check("bytes=1-2", 206)
	delete(meta, "approved_cut")
	delete(meta, "discovery_source")
	meta["discovery_version"] = map[string]any{"source_digest": "abc", "etag": `"v1"`}
	check("bytes=1-2", 206)
	meta["discovery_scope"] = "different"
	check("bytes=1-2", 404)
	s.discovery = nil
	check("bytes=1-2", 503)
	if _, err := s.discoveryStream(domain.Job{Metadata: meta}); err == nil {
		t.Fatal("missing Discovery must not enable local fallback")
	}
}

func TestStorageContentRefreshesChangedETagOnlyForMatchingDiscoverySource(t *testing.T) {
	t.Setenv("NEXTCLOUD_DISCOVERY_ROOT", "media")
	currentETag := `"v2"`
	dav := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/dav/media/a b.mp4" {
			t.Errorf("unexpected path %q", r.URL.Path)
			w.WriteHeader(http.StatusNotFound)
			return
		}
		if r.Header.Get("If-Match") != currentETag {
			w.WriteHeader(http.StatusPreconditionFailed)
			return
		}
		if r.Header.Get("Range") != "bytes=1-2" {
			t.Errorf("unexpected Range header %q", r.Header.Get("Range"))
		}
		w.Header().Set("ETag", currentETag)
		w.Header().Set("Content-Range", "bytes 1-2/5")
		w.WriteHeader(http.StatusPartialContent)
		fmt.Fprint(w, "bc")
	}))
	defer dav.Close()
	store, err := storage.NewNextcloudStore(storage.NextcloudConfig{
		WebDAVURL:      dav.URL + "/dav",
		Username:       "test",
		AppPassword:    "pass",
		RootPath:       "Apps",
		SourceBucket:   "old",
		ArtifactBucket: "out",
	})
	if err != nil {
		t.Fatal(err)
	}
	server := NewServer(config.Config{OutputDir: t.TempDir()})
	server.objectStorage = store
	server.setupDiscovery()
	server.discovery.Tasks = []*discoveryTask{{
		ProjectKey:   "new-source-project-key",
		Item:         storage.CloudItem{Key: "a b.mp4", ETag: currentETag, Size: 5},
		State:        "done",
		SourceDigest: "same-content",
	}}
	metadata := map[string]any{
		"discovery_scope":  digest(server.discovery.cloud.DiscoveryScope()),
		"discovery_source": "old-source-project-key",
		"source_object":    map[string]any{"bucket": server.discovery.cloud.SourceBucketName(), "key": "a b.mp4"},
		"approved_cut":     map[string]any{"source_digest": "same-content", "etag": `"v1"`},
	}
	job, err := server.store.Create(context.Background(), domain.CreateJobInput{
		Kind:     "clip-generation",
		Metadata: metadata,
	})
	if err != nil {
		t.Fatal(err)
	}
	request := func(wantStatus int, wantBody string) {
		t.Helper()
		request := httptest.NewRequest(http.MethodGet, server.directMasterArtifactURL(job.ID, "source.mp4"), nil)
		request.Header.Set("Range", "bytes=1-2")
		response := httptest.NewRecorder()
		server.Handler().ServeHTTP(response, request)
		if response.Code != wantStatus || (wantBody != "" && response.Body.String() != wantBody) {
			t.Fatalf("got %d %q, want %d %q", response.Code, response.Body.String(), wantStatus, wantBody)
		}
	}

	request(http.StatusPartialContent, "bc")

	currentETag = `"v3"`
	server.discovery.Tasks[0].Item.ETag = currentETag
	server.discovery.Tasks[0].SourceDigest = "changed-content"
	request(http.StatusPreconditionFailed, `{"detail":"Nextcloud source changed. Scan again."}`+"\n")
}

func TestStorageContentStreamsAuthenticatedNextcloudRanges(t *testing.T) {
	webdav := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			t.Errorf("unexpected WebDAV method %s", r.Method)
		}
		if got := r.Header.Get("Range"); got != "bytes=1-3" {
			t.Errorf("unexpected Range header %q", got)
		}
		username, password, ok := r.BasicAuth()
		if !ok || username != "alice" || password != "app-token" {
			t.Errorf("Nextcloud request did not use configured app credentials")
		}
		w.Header().Set("Content-Type", "video/mp4")
		w.Header().Set("Content-Range", "bytes 1-3/10")
		w.WriteHeader(http.StatusPartialContent)
		_, _ = io.WriteString(w, "abc")
	}))
	defer webdav.Close()

	store, err := storage.NewNextcloudStore(storage.NextcloudConfig{
		WebDAVURL:      webdav.URL + "/remote.php/dav/files/alice",
		Username:       "alice",
		AppPassword:    "app-token",
		ArtifactBucket: "openshorts-media",
		SourceBucket:   "youtube-downloads",
	})
	if err != nil {
		t.Fatal(err)
	}
	server := NewServer(config.Config{})
	server.objectStorage = store
	query := url.Values{"bucket": {"openshorts-media"}, "key": {"job-1/master/source.mp4"}}
	request := httptest.NewRequest(http.MethodGet, "/api/storage/content?"+query.Encode(), nil)
	request.Header.Set("Range", "bytes=1-3")
	response := httptest.NewRecorder()
	server.Handler().ServeHTTP(response, request)

	if response.Code != http.StatusPartialContent || response.Body.String() != "abc" {
		t.Fatalf("unexpected storage response: %d %q", response.Code, response.Body.String())
	}
	if response.Header().Get("Content-Range") != "bytes 1-3/10" || response.Header().Get("Content-Type") != "video/mp4" {
		t.Fatalf("missing object response headers: %#v", response.Header())
	}
}

func TestStorageContentRejectsTraversalBeforeCallingProvider(t *testing.T) {
	webdav := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		t.Fatal("unsafe storage key reached Nextcloud")
	}))
	defer webdav.Close()
	store, err := storage.NewNextcloudStore(storage.NextcloudConfig{
		WebDAVURL:      webdav.URL + "/remote.php/dav/files/alice",
		Username:       "alice",
		AppPassword:    "app-token",
		ArtifactBucket: "openshorts-media",
		SourceBucket:   "youtube-downloads",
	})
	if err != nil {
		t.Fatal(err)
	}
	server := NewServer(config.Config{})
	server.objectStorage = store
	request := httptest.NewRequest(http.MethodGet, "/api/storage/content?bucket=openshorts-media&key=../secret", nil)
	response := httptest.NewRecorder()
	server.Handler().ServeHTTP(response, request)
	if response.Code != http.StatusBadRequest {
		t.Fatalf("expected unsafe key to be rejected, got %d: %s", response.Code, response.Body.String())
	}
}

func TestStorageContentDoesNotExposeSourceObjects(t *testing.T) {
	webdav := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		t.Fatal("source object request reached Nextcloud content proxy")
	}))
	defer webdav.Close()
	store, err := storage.NewNextcloudStore(storage.NextcloudConfig{
		WebDAVURL:      webdav.URL + "/remote.php/dav/files/alice",
		Username:       "alice",
		AppPassword:    "app-token",
		ArtifactBucket: "openshorts-media",
		SourceBucket:   "youtube-downloads",
	})
	if err != nil {
		t.Fatal(err)
	}
	server := NewServer(config.Config{})
	server.objectStorage = store
	request := httptest.NewRequest(http.MethodGet, "/api/storage/content?bucket=youtube-downloads&key=original.mp4", nil)
	response := httptest.NewRecorder()
	server.Handler().ServeHTTP(response, request)
	if response.Code != http.StatusBadRequest {
		t.Fatalf("expected source content request to be rejected, got %d: %s", response.Code, response.Body.String())
	}
}
