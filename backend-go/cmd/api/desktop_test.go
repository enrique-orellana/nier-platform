package main

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func TestDesktopRouting(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "index.html"), []byte("editor"), 0600); err != nil {
		t.Fatal(err)
	}
	api := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { fmt.Fprint(w, "api") })
	renderer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, r.URL.RequestURI(), r.Header.Get("Range"))
	}))
	defer renderer.Close()
	handler := desktopHandler(api, dir, renderer.URL, 18575)
	for _, tc := range []struct{ path, want string }{
		{"/projects/one", "editor"}, {"/api/status/id", "api"}, {"/videos/url", "api"},
		{"/output/a.mp4?token=1", "/output/a.mp4?token=1bytes=0-7"}, {"/render/id", "/render/idbytes=0-7"},
	} {
		req := httptest.NewRequest("GET", "http://localhost:18575"+tc.path, nil)
		req.Header.Set("Range", "bytes=0-7")
		if tc.want == "editor" {
			req.Header.Del("Range")
		}
		res := httptest.NewRecorder()
		handler.ServeHTTP(res, req)
		if res.Code != 200 || res.Body.String() != tc.want {
			t.Errorf("%s: %d %q", tc.path, res.Code, res.Body.String())
		}
	}
	for _, host := range []string{"localhost:18575", "127.0.0.1:18575", "unrelated.example"} {
		req := httptest.NewRequest("POST", "http://"+host+"/api/process", nil)
		if host != "unrelated.example" {
			req.Header.Set("Origin", "https://unrelated.example")
		}
		res := httptest.NewRecorder()
		handler.ServeHTTP(res, req)
		if res.Code != 403 {
			t.Errorf("%s got %d", host, res.Code)
		}
	}
}
