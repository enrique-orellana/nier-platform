package httpapi

import (
	"github.com/mutonby/openshorts/backend-go/internal/domain"
	"net/http/httptest"
	"os/exec"
	"path/filepath"
	"testing"
)

func TestCleanClipDownload(t *testing.T) {
	if _, err := exec.LookPath("ffmpeg"); err != nil {
		t.Skip("requires ffmpeg")
	}
	dir := t.TempDir()
	cmd := exec.Command("ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=blue:size=160x90:duration=1", "-c:v", "libx264", filepath.Join(dir, "master.mp4"))
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("%v %s", err, out)
	}
	job := domain.Job{OutputDir: dir, Result: []byte(`{"clips":[
		{"start":0.2,"end":0.8,"source_video_filename":"master.mp4"},
		{"start":2,"end":3,"source_video_filename":"master.mp4"},
		{"start":1,"end":1,"source_video_filename":"master.mp4"}
	]}`)}
	s := &Server{}
	for index, status := range map[string]int{"0": 200, "-1": 404, "3": 404, "1": 500, "2": 422} {
		w := httptest.NewRecorder()
		s.downloadCleanClip(w, httptest.NewRequest("GET", "/clean.mp4", nil), job, index)
		if w.Code != status {
			t.Fatalf("index %s returned %d", index, w.Code)
		}
		if status != 200 && w.Header().Get("Content-Disposition") != "" {
			t.Fatalf("unexpected attachment for invalid clip %s", index)
		}
		if status == 200 && (w.Header().Get("Content-Disposition") != `attachment; filename="clip-1-clean.mp4"` || w.Body.Len() < 12 || w.Body.String()[4:8] != "ftyp") {
			t.Fatal("expected an MP4 attachment")
		}
	}
}
