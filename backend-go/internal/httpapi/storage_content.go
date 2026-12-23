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
	if s.objectStorage == nil {
		writeJSON(w, 503, map[string]string{"detail": "Storage is not configured"})
		return
	}
	s.serveObject(w, r, s.objectStorage, s.objectStorage.ArtifactBucket())
}
func (s *Server) serveObject(w http.ResponseWriter, r *http.Request, store storage.Store, allowed string) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"detail": "Method not allowed"})
		return
	}
	if !store.Configured() {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"detail": "Storage is not configured"})
		return
	}
	bucket := strings.TrimSpace(r.URL.Query().Get("bucket"))
	key := r.URL.Query().Get("key")
	if bucket != allowed || storage.ValidateObjectKey(key) != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"detail": "Storage object identity is invalid"})
		return
	}

	var content storage.ObjectContent
	var err error
	preview := r.URL.Path == "/api/discovery/preview"
	jobID, master := strings.CutSuffix(key, "/master/source.mp4")
	var source, etag string
	if preview {
		source, etag = key, r.URL.Query().Get("version")
	} else if master && validProjectJobID(jobID) {
		if job, ok := s.store.Get(r.Context(), jobID); ok && job.Metadata["discovery_scope"] != nil {
			if s.discovery == nil {
				writeJSON(w, 503, map[string]string{"detail": "Discovery is unavailable"})
				return
			}
			source, etag = s.discovery.masterSource(job)
			if etag == "" {
				writeJSON(w, 404, map[string]string{"detail": "Discovery source unavailable"})
				return
			}
		}
	}
	if etag != "" {
		content, err = s.discovery.cloud.OpenDiscoveryVideo(r.Context(), source, r.Header.Get("Range"), etag)
		if errors.Is(err, storage.ErrSourceChanged) && master && s.discovery != nil && s.store != nil {
			if job, ok := s.store.Get(r.Context(), jobID); ok {
				currentSource, currentETag := s.discovery.matchingMasterSourceVersion(job)
				if currentSource == source && currentETag != "" && currentETag != etag {
					content, err = s.discovery.cloud.OpenDiscoveryVideo(r.Context(), source, r.Header.Get("Range"), currentETag)
				}
			}
		}
	} else if rangeStore, ok := store.(storage.RangeObjectStore); ok {
		content, err = rangeStore.OpenObjectWithRange(r.Context(), bucket, key, r.Header.Get("Range"))
	} else {
		content.Body, content.Length, content.ContentType, err = store.OpenObject(r.Context(), bucket, key)
		content.StatusCode = http.StatusOK
	}
	if err != nil {
		if errors.Is(err, storage.ErrSourceChanged) {
			writeJSON(w, 412, map[string]string{"detail": "Nextcloud source changed. Scan again."})
			return
		}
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
	if preview || source != "" {
		contentType = mime.TypeByExtension(path.Ext(source))
		w.Header().Set("Accept-Ranges", "bytes")
	}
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
