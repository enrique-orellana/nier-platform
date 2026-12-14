package httpapi

import (
	"errors"
	"io"
	"mime"
	"net/http"
	"path"
	"strconv"
	"strings"

	"github.com/mutonby/openshorts/backend-go/internal/storage"
)

func (s *Server) storageContent(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"detail": "Method not allowed"})
		return
	}
	if s.objectStorage == nil || !s.objectStorage.Configured() {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"detail": "Storage is not configured"})
		return
	}
	bucket := strings.TrimSpace(r.URL.Query().Get("bucket"))
	key := r.URL.Query().Get("key")
	if bucket != s.objectStorage.ArtifactBucket() || storage.ValidateObjectKey(key) != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"detail": "Storage object identity is invalid"})
		return
	}

	var content storage.ObjectContent
	var err error
	if rangeStore, ok := s.objectStorage.(storage.RangeObjectStore); ok {
		content, err = rangeStore.OpenObjectWithRange(r.Context(), bucket, key, r.Header.Get("Range"))
	} else {
		content.Body, content.Length, content.ContentType, err = s.objectStorage.OpenObject(r.Context(), bucket, key)
		content.StatusCode = http.StatusOK
	}
	if err != nil {
		if errors.Is(err, storage.ErrObjectNotFound) {
			writeJSON(w, http.StatusNotFound, map[string]string{"detail": "Storage object not found"})
			return
		}
		writeJSON(w, http.StatusBadGateway, map[string]string{"detail": "Could not read storage object"})
		return
	}
	if content.Body != nil {
		defer content.Body.Close()
	}
	if content.StatusCode == 0 {
		content.StatusCode = http.StatusOK
	}
	if content.StatusCode == http.StatusRequestedRangeNotSatisfiable {
		if content.ContentRange != "" {
			w.Header().Set("Content-Range", content.ContentRange)
		}
		w.WriteHeader(http.StatusRequestedRangeNotSatisfiable)
		return
	}
	contentType := strings.TrimSpace(content.ContentType)
	if contentType == "" {
		contentType = mime.TypeByExtension(path.Ext(key))
	}
	if contentType == "" {
		contentType = "application/octet-stream"
	}
	w.Header().Set("Content-Type", contentType)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Cache-Control", "private, no-store")
	if content.Length >= 0 {
		w.Header().Set("Content-Length", strconv.FormatInt(content.Length, 10))
	}
	if content.ContentRange != "" {
		w.Header().Set("Content-Range", content.ContentRange)
	}
	if disposition := strings.TrimSpace(r.URL.Query().Get("download")); disposition != "" {
		filename := path.Base(strings.ReplaceAll(disposition, "\\", "/"))
		if filename == "." || filename == "/" {
			filename = "download"
		}
		if value := mime.FormatMediaType("attachment", map[string]string{"filename": filename}); value != "" {
			w.Header().Set("Content-Disposition", value)
		}
	}
	w.WriteHeader(content.StatusCode)
	if r.Method == http.MethodHead || content.Body == nil {
		return
	}
	_, _ = io.Copy(w, content.Body)
}
