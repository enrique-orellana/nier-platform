package storage

import (
	"context"
	"encoding/pem"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
)

func newTestNextcloudStore(t *testing.T, handler http.HandlerFunc) (*NextcloudStore, *httptest.Server) {
	t.Helper()
	server := httptest.NewServer(handler)
	store, err := NewNextcloudStore(NextcloudConfig{
		WebDAVURL:      server.URL + "/remote.php/dav/files/alice",
		Username:       "alice",
		AppPassword:    "app-token",
		RootPath:       "Apps",
		ArtifactBucket: "openshorts-media",
		SourceBucket:   "youtube-downloads",
		ArtifactFolder: "openshorts-media",
		SourceFolder:   "youtube-downloads",
	})
	if err != nil {
		server.Close()
		t.Fatalf("create Nextcloud store: %v", err)
	}
	return store, server
}

func TestNextcloudUploadCreatesCollectionsAndUsesAppPassword(t *testing.T) {
	var created []string
	store, server := newTestNextcloudStore(t, func(w http.ResponseWriter, r *http.Request) {
		username, password, ok := r.BasicAuth()
		if !ok || username != "alice" || password != "app-token" {
			t.Errorf("unexpected WebDAV authentication")
		}
		switch r.Method {
		case "MKCOL":
			created = append(created, r.URL.Path)
			w.WriteHeader(http.StatusCreated)
		case http.MethodPut:
			if r.URL.Path != "/remote.php/dav/files/alice/Apps/openshorts-media/job-1/master/source.mp4" {
				t.Errorf("unexpected upload path: %s", r.URL.Path)
			}
			body, err := io.ReadAll(r.Body)
			if err != nil || string(body) != "video" {
				t.Errorf("unexpected upload body %q, err=%v", body, err)
			}
			w.WriteHeader(http.StatusCreated)
		default:
			t.Errorf("unexpected WebDAV method %s", r.Method)
			w.WriteHeader(http.StatusMethodNotAllowed)
		}
	})
	defer server.Close()

	temporary := t.TempDir() + "/source.mp4"
	if err := os.WriteFile(temporary, []byte("video"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := store.UploadFile(context.Background(), "job-1/master/source.mp4", temporary, "video/mp4"); err != nil {
		t.Fatalf("upload to Nextcloud: %v", err)
	}
	if len(created) != 4 {
		t.Fatalf("expected the Apps, provider, job, and master collections to be created, got %#v", created)
	}
}

func TestNextcloudListsSourceObjects(t *testing.T) {
	store, server := newTestNextcloudStore(t, func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "PROPFIND" || r.URL.Path != "/remote.php/dav/files/alice/Apps/youtube-downloads/" {
			t.Errorf("unexpected request %s %s", r.Method, r.URL.Path)
		}
		w.WriteHeader(207)
		_, _ = io.WriteString(w, `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">
<d:response><d:href>/remote.php/dav/files/alice/Apps/youtube-downloads/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>
<d:response><d:href>/remote.php/dav/files/alice/Apps/youtube-downloads/Source%20Video.mp4</d:href><d:propstat><d:prop><d:resourcetype/><d:getcontentlength>123</d:getcontentlength><d:getlastmodified>Mon, 02 Jan 2006 15:04:05 GMT</d:getlastmodified></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>
</d:multistatus>`)
	})
	defer server.Close()

	page, err := store.ListSourceObjects(context.Background(), "video", 20, "")
	if err != nil {
		t.Fatalf("list Nextcloud source objects: %v", err)
	}
	if len(page.Objects) != 1 || page.Objects[0].Key != "Source Video.mp4" || page.Objects[0].Size != 123 || page.Bucket != "youtube-downloads" {
		t.Fatalf("unexpected source listing: %#v", page)
	}
}

func TestNextcloudOpenObjectForwardsByteRanges(t *testing.T) {
	store, server := newTestNextcloudStore(t, func(w http.ResponseWriter, r *http.Request) {
		if got := r.Header.Get("Range"); got != "bytes=4-6" {
			t.Errorf("Range header = %q", got)
		}
		w.Header().Set("Content-Type", "video/mp4")
		w.Header().Set("Content-Range", "bytes 4-6/10")
		w.WriteHeader(http.StatusPartialContent)
		_, _ = io.WriteString(w, "abc")
	})
	defer server.Close()

	content, err := store.OpenObjectWithRange(context.Background(), "openshorts-media", "job-1/master/source.mp4", "bytes=4-6")
	if err != nil {
		t.Fatalf("open ranged Nextcloud object: %v", err)
	}
	defer content.Body.Close()
	body, err := io.ReadAll(content.Body)
	if err != nil {
		t.Fatal(err)
	}
	if content.StatusCode != http.StatusPartialContent || content.Length != 3 || content.ContentRange != "bytes 4-6/10" || string(body) != "abc" {
		t.Fatalf("unexpected ranged content: %#v body=%q", content, body)
	}
}

func TestNextcloudDirectURLsUseBackendStorageProxy(t *testing.T) {
	store, err := NewNextcloudStore(NextcloudConfig{
		WebDAVURL:      "https://cloud.example/remote.php/dav/files/alice",
		Username:       "alice",
		AppPassword:    "app-token",
		ArtifactBucket: "openshorts-media",
		SourceBucket:   "youtube-downloads",
	})
	if err != nil {
		t.Fatal(err)
	}
	value, err := store.DirectDownloadURL(context.Background(), "job-1/master/final.mp4", "final video.mp4", 0)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(value, "/api/storage/content?") || !strings.Contains(value, "bucket=openshorts-media") || !strings.Contains(value, "final+video.mp4") {
		t.Fatalf("unexpected proxy URL: %s", value)
	}
}

func TestNewNextcloudStoreRejectsUnsafeWebDAVURLPaths(t *testing.T) {
	_, err := NewNextcloudStore(NextcloudConfig{
		WebDAVURL:      "https://cloud.example/remote.php/../files/alice",
		Username:       "alice",
		AppPassword:    "app-token",
		ArtifactBucket: "openshorts-media",
		SourceBucket:   "youtube-downloads",
	})
	if err == nil {
		t.Fatal("expected WebDAV path traversal to be rejected")
	}
}

func TestNextcloudStoreTrustsConfiguredCACertificate(t *testing.T) {
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "PROPFIND" {
			t.Errorf("unexpected WebDAV method %s", r.Method)
		}
		w.WriteHeader(207)
		_, _ = io.WriteString(w, `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:"></d:multistatus>`)
	}))
	defer server.Close()
	caPEM := pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: server.Certificate().Raw})
	store, err := NewNextcloudStore(NextcloudConfig{
		WebDAVURL:      server.URL + "/remote.php/dav/files/alice",
		Username:       "alice",
		AppPassword:    "app-token",
		CACertPEM:      string(caPEM),
		ArtifactBucket: "openshorts-media",
		SourceBucket:   "youtube-downloads",
	})
	if err != nil {
		t.Fatalf("create Nextcloud store: %v", err)
	}
	if _, err := store.ListSourceObjects(context.Background(), "", 10, ""); err != nil {
		t.Fatalf("list source objects using configured CA: %v", err)
	}
}

func TestNewNextcloudStoreRejectsInvalidCACertificate(t *testing.T) {
	_, err := NewNextcloudStore(NextcloudConfig{
		WebDAVURL:      "https://cloud.example/remote.php/dav/files/alice",
		Username:       "alice",
		AppPassword:    "app-token",
		CACertPEM:      "not-a-certificate",
		ArtifactBucket: "openshorts-media",
		SourceBucket:   "youtube-downloads",
	})
	if err == nil {
		t.Fatal("expected invalid Nextcloud CA certificate to be rejected")
	}
}
