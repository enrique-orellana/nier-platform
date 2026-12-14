package httpapi

import (
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"

	"github.com/mutonby/openshorts/backend-go/internal/config"
	"github.com/mutonby/openshorts/backend-go/internal/storage"
)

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
