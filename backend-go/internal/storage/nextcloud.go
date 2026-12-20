package storage

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/base64"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"
)

const (
	defaultNextcloudRoot      = "Apps"
	maxNextcloudListedObjects = 20000
	maxNextcloudFolderDepth   = 32
	propFindBody              = "<?xml version=\"1.0\" encoding=\"utf-8\" ?><d:propfind xmlns:d=\"DAV:\"><d:prop><d:resourcetype/><d:getcontentlength/><d:getlastmodified/><d:getetag/></d:prop></d:propfind>"
)

type NextcloudConfig struct {
	WebDAVURL      string
	Username       string
	AppPassword    string
	CACertPEM      string
	RootPath       string
	ArtifactBucket string
	SourceBucket   string
	ArtifactFolder string
	SourceFolder   string
	HTTPClient     *http.Client
}

type NextcloudStore struct {
	client         *http.Client
	webDAVURL      *url.URL
	username       string
	appPassword    string
	rootPath       string
	artifactBucket string
	sourceBucket   string
	artifactFolder string
	sourceFolder   string
}

func NewNextcloudStore(config NextcloudConfig) (*NextcloudStore, error) {
	webDAVURL, err := url.Parse(strings.TrimSpace(config.WebDAVURL))
	if err != nil || webDAVURL.Host == "" || (webDAVURL.Scheme != "https" && webDAVURL.Scheme != "http") || webDAVURL.User != nil || webDAVURL.RawQuery != "" || webDAVURL.Fragment != "" {
		return nil, fmt.Errorf("Nextcloud WebDAV URL must be an absolute HTTP(S) URL without embedded credentials")
	}
	for _, segment := range strings.Split(webDAVURL.Path, "/") {
		if segment == "." || segment == ".." || strings.ContainsAny(segment, "\\\x00") {
			return nil, fmt.Errorf("Nextcloud WebDAV URL contains an invalid path")
		}
	}
	if strings.TrimSpace(config.Username) == "" || strings.TrimSpace(config.AppPassword) == "" {
		return nil, fmt.Errorf("Nextcloud username and app password are required")
	}
	if config.ArtifactBucket == "" || config.SourceBucket == "" {
		return nil, fmt.Errorf("Nextcloud artifact and source bucket names are required")
	}
	rootPath := strings.Trim(strings.TrimSpace(config.RootPath), "/")
	if rootPath == "" {
		rootPath = defaultNextcloudRoot
	}
	if err := validateObjectKey(rootPath, false); err != nil {
		return nil, fmt.Errorf("invalid Nextcloud root path")
	}
	artifactFolder := config.ArtifactFolder
	if artifactFolder == "" {
		artifactFolder = config.ArtifactBucket
	}
	sourceFolder := config.SourceFolder
	if sourceFolder == "" {
		sourceFolder = config.SourceBucket
	}
	if err := validateObjectKey(artifactFolder, false); err != nil {
		return nil, fmt.Errorf("invalid Nextcloud artifact folder")
	}
	if err := validateObjectKey(sourceFolder, false); err != nil {
		return nil, fmt.Errorf("invalid Nextcloud source folder")
	}
	if nextcloudFoldersOverlap(artifactFolder, sourceFolder) {
		return nil, fmt.Errorf("Nextcloud artifact and source folders must be separate, non-nested folders")
	}
	client := config.HTTPClient
	if client == nil {
		client = &http.Client{Timeout: 15 * time.Minute}
		if config.CACertPEM != "" {
			roots, err := x509.SystemCertPool()
			if err != nil || roots == nil {
				roots = x509.NewCertPool()
			}
			if !roots.AppendCertsFromPEM([]byte(config.CACertPEM)) {
				return nil, fmt.Errorf("NEXTCLOUD_CA_CERT must contain a valid PEM certificate")
			}
			defaultTransport, ok := http.DefaultTransport.(*http.Transport)
			if !ok {
				return nil, fmt.Errorf("cannot configure Nextcloud CA certificate with the current HTTP transport")
			}
			transport := defaultTransport.Clone()
			tlsConfig := transport.TLSClientConfig
			if tlsConfig == nil {
				tlsConfig = &tls.Config{}
			} else {
				tlsConfig = tlsConfig.Clone()
			}
			tlsConfig.RootCAs = roots
			transport.TLSClientConfig = tlsConfig
			client.Transport = transport
		}
	}
	return &NextcloudStore{
		client:         client,
		webDAVURL:      webDAVURL,
		username:       strings.TrimSpace(config.Username),
		appPassword:    strings.TrimSpace(config.AppPassword),
		rootPath:       rootPath,
		artifactBucket: config.ArtifactBucket,
		sourceBucket:   config.SourceBucket,
		artifactFolder: artifactFolder,
		sourceFolder:   sourceFolder,
	}, nil
}

func nextcloudFoldersOverlap(first, second string) bool {
	return first == second || strings.HasPrefix(first, second+"/") || strings.HasPrefix(second, first+"/")
}

func (s *NextcloudStore) Configured() bool {
	return s != nil && s.client != nil && s.webDAVURL != nil && s.username != "" && s.appPassword != "" && s.artifactBucket != "" && s.sourceBucket != ""
}

func (s *NextcloudStore) ArtifactBucket() string {
	if s == nil {
		return ""
	}
	return s.artifactBucket
}

func (s *NextcloudStore) SourceBucketName() string {
	if s == nil {
		return ""
	}
	return s.sourceBucket
}

func (*NextcloudStore) PublicURLBaseValue() string { return "" }

func (s *NextcloudStore) DirectObjectURL(_ context.Context, key string, _ time.Duration) (string, error) {
	if !s.Configured() || validateObjectKey(key, false) != nil {
		return "", fmt.Errorf("invalid Nextcloud object identity")
	}
	return storageContentURL(s.artifactBucket, key, ""), nil
}

func (s *NextcloudStore) DirectDownloadURL(_ context.Context, key, filename string, _ time.Duration) (string, error) {
	if !s.Configured() || validateObjectKey(key, false) != nil || filename == "" || strings.ContainsAny(filename, "\r\n") {
		return "", fmt.Errorf("invalid Nextcloud download object identity")
	}
	return storageContentURL(s.artifactBucket, key, filename), nil
}

func DiscoveryMasterURL(port int, bucket, jobID string) string {
	return fmt.Sprintf("http://127.0.0.1:%d%s", port, storageContentURL(bucket, jobID+"/master/source.mp4", ""))
}

func storageContentURL(bucket, key, filename string) string {
	values := url.Values{}
	values.Set("bucket", bucket)
	values.Set("key", key)
	if filename != "" {
		values.Set("download", filename)
	}
	return "/api/storage/content?" + values.Encode()
}

func (s *NextcloudStore) objectURL(bucket, key string) (*url.URL, error) {
	if bucket != s.artifactBucket && bucket != s.sourceBucket {
		return nil, fmt.Errorf("invalid Nextcloud bucket")
	}
	folder := s.artifactFolder
	if bucket == s.sourceBucket {
		folder = s.sourceFolder
	}
	if key != "" {
		if err := validateObjectKey(key, false); err != nil {
			return nil, err
		}
	}
	u := *s.webDAVURL
	parts := []string{u.Path, s.rootPath, folder}
	if key != "" {
		parts = append(parts, key)
	}
	u.Path = path.Join(parts...)
	u.RawPath = ""
	return &u, nil
}

func validateObjectKey(key string, allowEmpty bool) error {
	if key == "" && allowEmpty {
		return nil
	}
	if key == "" || strings.ContainsAny(key, "\\\x00") || strings.HasPrefix(key, "/") || path.Clean(key) != key {
		return fmt.Errorf("invalid object key")
	}
	for _, segment := range strings.Split(key, "/") {
		if segment == "" || segment == "." || segment == ".." {
			return fmt.Errorf("invalid object key")
		}
	}
	return nil
}

func (s *NextcloudStore) request(ctx context.Context, method, bucket, key string, headers http.Header, body io.Reader) (*http.Response, error) {
	u, err := s.objectURL(bucket, key)
	if err != nil {
		return nil, err
	}
	request, err := http.NewRequestWithContext(ctx, method, u.String(), body)
	if err != nil {
		return nil, err
	}
	request.SetBasicAuth(s.username, s.appPassword)
	for name, values := range headers {
		for _, value := range values {
			request.Header.Add(name, value)
		}
	}
	return s.client.Do(request)
}

func (s *NextcloudStore) ensureParentCollections(ctx context.Context, bucket, key string) error {
	u, err := s.objectURL(bucket, "")
	if err != nil {
		return err
	}
	folder := s.artifactFolder
	if bucket == s.sourceBucket {
		folder = s.sourceFolder
	}
	base := strings.TrimRight(u.Path, "/")
	parent := strings.TrimPrefix(path.Dir(path.Join(base, key)), base)
	current := strings.TrimRight(s.webDAVURL.Path, "/")
	segments := append(strings.Split(strings.Trim(s.rootPath, "/"), "/"), folder)
	segments = append(segments, strings.Split(strings.Trim(parent, "/"), "/")...)
	for _, segment := range segments {
		if segment == "" || segment == "." {
			continue
		}
		current = path.Join(current, segment)
		target := *s.webDAVURL
		target.Path = current
		target.RawPath = ""
		request, err := http.NewRequestWithContext(ctx, "MKCOL", target.String(), nil)
		if err != nil {
			return err
		}
		request.SetBasicAuth(s.username, s.appPassword)
		response, err := s.client.Do(request)
		if err != nil {
			return err
		}
		response.Body.Close()
		if response.StatusCode >= 200 && response.StatusCode < 300 || response.StatusCode == http.StatusMethodNotAllowed {
			continue
		}
		return fmt.Errorf("Nextcloud collection creation failed with HTTP %d", response.StatusCode)
	}
	return nil
}

func (s *NextcloudStore) OpenObject(ctx context.Context, bucket, key string) (io.ReadCloser, int64, string, error) {
	content, err := s.OpenObjectWithRange(ctx, bucket, key, "")
	return content.Body, content.Length, content.ContentType, err
}

func (s *NextcloudStore) OpenObjectWithRange(ctx context.Context, bucket, key, rangeHeader string) (ObjectContent, error) {
	return s.openVersion(ctx, bucket, key, rangeHeader, "")
}

var ErrSourceChanged = errors.New("Nextcloud source changed")

// Keep all seeks pinned to the same file version, even if a path is reused.
func (s *NextcloudStore) OpenDiscoveryVideo(ctx context.Context, key, rangeHeader, etag string) (ObjectContent, error) {
	if !VideoKey(key) || etag == "" || etag == "*" || strings.ContainsAny(etag, "\r\n,") {
		return ObjectContent{}, ErrSourceChanged
	}
	return s.openVersion(ctx, s.sourceBucket, key, rangeHeader, etag)
}

func (s *NextcloudStore) openVersion(ctx context.Context, bucket, key, rangeHeader, etag string) (ObjectContent, error) {
	headers := make(http.Header)
	if etag != "" {
		headers.Set("If-Match", etag)
	}
	if rangeHeader != "" {
		headers.Set("Range", rangeHeader)
	}
	response, err := s.request(ctx, http.MethodGet, bucket, key, headers, nil)
	if err != nil {
		return ObjectContent{}, err
	}
	if etag != "" && (response.StatusCode == http.StatusPreconditionFailed || (response.StatusCode == 200 || response.StatusCode == 206) && response.Header.Get("ETag") != etag) {
		response.Body.Close()
		return ObjectContent{}, ErrSourceChanged
	}
	if response.StatusCode == http.StatusNotFound {
		response.Body.Close()
		return ObjectContent{}, fmt.Errorf("%w: %s", ErrObjectNotFound, key)
	}
	if response.StatusCode == http.StatusRequestedRangeNotSatisfiable {
		response.Body.Close()
		return ObjectContent{StatusCode: response.StatusCode, ContentRange: response.Header.Get("Content-Range")}, nil
	}
	if response.StatusCode != http.StatusOK && response.StatusCode != http.StatusPartialContent {
		response.Body.Close()
		return ObjectContent{}, fmt.Errorf("Nextcloud object read failed with HTTP %d", response.StatusCode)
	}
	return ObjectContent{
		Body:         response.Body,
		Length:       response.ContentLength,
		ContentType:  response.Header.Get("Content-Type"),
		ContentRange: response.Header.Get("Content-Range"),
		StatusCode:   response.StatusCode,
	}, nil
}

func (s *NextcloudStore) ReadObject(ctx context.Context, key string) ([]byte, error) {
	body, _, _, err := s.OpenObject(ctx, s.artifactBucket, key)
	if err != nil {
		return nil, err
	}
	defer body.Close()
	return io.ReadAll(body)
}

func (s *NextcloudStore) OpenWrite(ctx context.Context, bucket, key, contentType string, body io.Reader) error {
	if err := s.ensureParentCollections(ctx, bucket, key); err != nil {
		return err
	}
	headers := make(http.Header)
	if contentType != "" {
		headers.Set("Content-Type", contentType)
	}
	response, err := s.request(ctx, http.MethodPut, bucket, key, headers, body)
	if err != nil {
		return err
	}
	defer response.Body.Close()
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return fmt.Errorf("Nextcloud object write failed with HTTP %d", response.StatusCode)
	}
	return nil
}

func (s *NextcloudStore) WriteObject(ctx context.Context, key string, contents []byte, contentType string) error {
	return s.OpenWrite(ctx, s.artifactBucket, key, contentType, strings.NewReader(string(contents)))
}

func (s *NextcloudStore) UploadFile(ctx context.Context, key, sourcePath, contentType string) error {
	file, err := os.Open(sourcePath)
	if err != nil {
		return err
	}
	defer file.Close()
	return s.OpenWrite(ctx, s.artifactBucket, key, contentType, file)
}

func (s *NextcloudStore) UploadSourceFile(ctx context.Context, key, sourcePath, contentType string) error {
	file, err := os.Open(sourcePath)
	if err != nil {
		return err
	}
	defer file.Close()
	return s.OpenWrite(ctx, s.sourceBucket, key, contentType, file)
}

type davMultiStatus struct {
	Responses []davResponse `xml:"response"`
}

type davResponse struct {
	Href     string        `xml:"href"`
	Propstat []davPropstat `xml:"propstat"`
}

type davPropstat struct {
	Status string `xml:"status"`
	Prop   struct {
		ResourceType struct {
			Collection *struct{} `xml:"collection"`
		} `xml:"resourcetype"`
		ContentLength int64  `xml:"getcontentlength"`
		LastModified  string `xml:"getlastmodified"`
		ETag          string `xml:"getetag"`
	} `xml:"prop"`
}

func (s *NextcloudStore) listCollection(ctx context.Context, bucket, key string) ([]davResponse, error) {
	u, err := s.objectURL(bucket, key)
	if err != nil {
		return nil, err
	}
	if !strings.HasSuffix(u.Path, "/") {
		u.Path += "/"
	}
	request, err := http.NewRequestWithContext(ctx, "PROPFIND", u.String(), strings.NewReader(propFindBody))
	if err != nil {
		return nil, err
	}
	request.SetBasicAuth(s.username, s.appPassword)
	request.Header.Set("Depth", "1")
	request.Header.Set("Content-Type", "application/xml; charset=utf-8")
	response, err := s.client.Do(request)
	if err != nil {
		return nil, err
	}
	defer response.Body.Close()
	if response.StatusCode == http.StatusNotFound {
		return nil, nil
	}
	if response.StatusCode != 207 && (response.StatusCode < 200 || response.StatusCode >= 300) {
		return nil, fmt.Errorf("Nextcloud directory listing failed with HTTP %d", response.StatusCode)
	}
	var result davMultiStatus
	if err := xml.NewDecoder(io.LimitReader(response.Body, 4<<20)).Decode(&result); err != nil {
		return nil, fmt.Errorf("decode Nextcloud directory listing: %w", err)
	}
	return result.Responses, nil
}

func (s *NextcloudStore) listObjects(ctx context.Context, bucket string) ([]SourceObject, error) {
	rootURL, err := s.objectURL(bucket, "")
	if err != nil {
		return nil, err
	}
	rootPath, err := url.PathUnescape(rootURL.EscapedPath())
	if err != nil {
		return nil, err
	}
	rootPath = strings.TrimRight(rootPath, "/")
	queue := []string{""}
	seenDirectories := map[string]bool{"": true}
	objects := make([]SourceObject, 0)
	for len(queue) > 0 {
		current := queue[0]
		queue = queue[1:]
		if strings.Count(current, "/") > maxNextcloudFolderDepth {
			return nil, fmt.Errorf("Nextcloud folder nesting exceeds limit")
		}
		responses, err := s.listCollection(ctx, bucket, current)
		if err != nil {
			return nil, err
		}
		for _, item := range responses {
			hrefURL, err := url.Parse(item.Href)
			if err != nil {
				continue
			}
			hrefPath, err := url.PathUnescape(hrefURL.EscapedPath())
			if err != nil {
				continue
			}
			hrefPath = strings.TrimRight(hrefPath, "/")
			if hrefPath == rootPath || !strings.HasPrefix(hrefPath, rootPath+"/") {
				continue
			}
			relative := strings.TrimPrefix(hrefPath, rootPath+"/")
			if relative == "" || path.Clean(relative) != relative || validateObjectKey(relative, false) != nil {
				continue
			}
			var resource davPropstat
			for _, propstat := range item.Propstat {
				if strings.Contains(propstat.Status, " 200 ") {
					resource = propstat
					break
				}
			}
			if resource.Prop.ResourceType.Collection != nil {
				if !seenDirectories[relative] {
					seenDirectories[relative] = true
					queue = append(queue, relative)
				}
				continue
			}
			modified := ""
			if timestamp, parseErr := time.Parse(http.TimeFormat, resource.Prop.LastModified); parseErr == nil {
				modified = timestamp.UTC().Format(time.RFC3339Nano)
			}
			objects = append(objects, SourceObject{Key: relative, Name: path.Base(relative), Size: resource.Prop.ContentLength, LastModified: modified})
			if len(objects) > maxNextcloudListedObjects {
				return nil, fmt.Errorf("Nextcloud source listing exceeds configured item limit")
			}
		}
	}
	sort.Slice(objects, func(i, j int) bool { return objects[i].Key < objects[j].Key })
	return objects, nil
}

func (s *NextcloudStore) ListSourceObjects(ctx context.Context, search string, limit int, continuation string) (SourceObjectPage, error) {
	if !s.Configured() {
		return SourceObjectPage{}, fmt.Errorf("Nextcloud storage is not configured")
	}
	if limit < 1 {
		limit = 50
	}
	if limit > 100 {
		limit = 100
	}
	offset := 0
	if continuation != "" {
		decoded, err := base64.RawURLEncoding.DecodeString(continuation)
		if err != nil {
			return SourceObjectPage{}, fmt.Errorf("invalid continuation token")
		}
		offset, err = strconv.Atoi(string(decoded))
		if err != nil || offset < 0 {
			return SourceObjectPage{}, fmt.Errorf("invalid continuation token")
		}
	}
	objects, err := s.listObjects(ctx, s.sourceBucket)
	if err != nil {
		return SourceObjectPage{}, err
	}
	search = strings.ToLower(strings.TrimSpace(search))
	filtered := make([]SourceObject, 0, len(objects))
	for _, object := range objects {
		if search == "" || strings.Contains(strings.ToLower(object.Key), search) {
			filtered = append(filtered, object)
		}
	}
	if offset > len(filtered) {
		return SourceObjectPage{}, fmt.Errorf("continuation token is outside the current listing")
	}
	end := min(offset+limit, len(filtered))
	page := SourceObjectPage{Bucket: s.sourceBucket, Objects: filtered[offset:end]}
	if end < len(filtered) {
		page.NextContinuationToken = base64.RawURLEncoding.EncodeToString([]byte(strconv.Itoa(end)))
	}
	return page, nil
}

func (s *NextcloudStore) DeletePrefix(ctx context.Context, prefix string) (int, error) {
	trimmed := strings.TrimSuffix(prefix, "/")
	if !s.Configured() || validateObjectKey(trimmed, false) != nil {
		return 0, fmt.Errorf("invalid Nextcloud delete prefix")
	}
	objects, err := s.listObjects(ctx, s.artifactBucket)
	if err != nil {
		return 0, err
	}
	count := 0
	for _, object := range objects {
		if object.Key == trimmed || strings.HasPrefix(object.Key, trimmed+"/") {
			count++
		}
	}
	response, err := s.request(ctx, http.MethodDelete, s.artifactBucket, trimmed, nil, nil)
	if err != nil {
		return 0, err
	}
	defer response.Body.Close()
	if response.StatusCode == http.StatusNotFound {
		return 0, nil
	}
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return 0, fmt.Errorf("Nextcloud delete failed with HTTP %d", response.StatusCode)
	}
	return count, nil
}

func (s *NextcloudStore) DeleteObjects(ctx context.Context, keys ...string) (int, error) {
	if !s.Configured() {
		return 0, fmt.Errorf("Nextcloud storage is not configured")
	}
	deleted := 0
	for _, key := range keys {
		key = strings.TrimSpace(key)
		if err := validateObjectKey(key, false); err != nil {
			return deleted, err
		}
		response, err := s.request(ctx, http.MethodDelete, s.artifactBucket, key, nil, nil)
		if err != nil {
			return deleted, err
		}
		response.Body.Close()
		if response.StatusCode == http.StatusNotFound {
			continue
		}
		if response.StatusCode < 200 || response.StatusCode >= 300 {
			return deleted, fmt.Errorf("Nextcloud object delete failed with HTTP %d", response.StatusCode)
		}
		deleted++
	}
	return deleted, nil
}

func (s *NextcloudStore) DownloadSourceObject(ctx context.Context, bucket, key, destination string, maxBytes int64) error {
	if bucket != s.sourceBucket {
		if view, err := s.Discovery(); err == nil && view.SourceBucketName() == bucket && VideoKey(key) {
			return view.downloadObject(ctx, bucket, key, destination, maxBytes)
		}
		return fmt.Errorf("invalid Nextcloud source bucket")
	}
	return s.downloadObject(ctx, bucket, key, destination, maxBytes)
}

func (s *NextcloudStore) DownloadJobSourceArtifact(ctx context.Context, jobID, destination string, maxBytes int64) error {
	if err := validatePathSegment(jobID); err != nil {
		return fmt.Errorf("invalid job identifier")
	}
	return s.downloadObject(ctx, s.artifactBucket, path.Join(jobID, "master", "source.mp4"), destination, maxBytes)
}

func (s *NextcloudStore) DownloadJobMasterArtifact(ctx context.Context, jobID, filename, destination string, maxBytes int64) error {
	if err := validatePathSegment(jobID); err != nil {
		return fmt.Errorf("invalid job identifier")
	}
	if err := validateObjectKey(filename, false); err != nil || strings.Contains(filename, "/") {
		return fmt.Errorf("invalid master artifact filename")
	}
	return s.downloadObject(ctx, s.artifactBucket, path.Join(jobID, "master", filename), destination, maxBytes)
}

func validatePathSegment(value string) error {
	if value == "" || strings.ContainsAny(value, "/\\\x00") || value == "." || value == ".." {
		return fmt.Errorf("invalid path segment")
	}
	return nil
}

func (s *NextcloudStore) downloadObject(ctx context.Context, bucket, key, destination string, maxBytes int64) error {
	body, contentLength, _, err := s.OpenObject(ctx, bucket, key)
	if err != nil {
		return err
	}
	defer body.Close()
	if maxBytes <= 0 {
		maxBytes = 16 << 30
	}
	if contentLength > maxBytes {
		return fmt.Errorf("source object exceeds configured file size limit")
	}
	if err := os.MkdirAll(filepath.Dir(destination), 0o755); err != nil {
		return err
	}
	temporary, err := os.CreateTemp(filepath.Dir(destination), ".nextcloud-source-*")
	if err != nil {
		return err
	}
	temporaryPath := temporary.Name()
	defer os.Remove(temporaryPath)
	written, err := io.Copy(temporary, io.LimitReader(body, maxBytes+1))
	if err != nil {
		temporary.Close()
		return err
	}
	if written > maxBytes {
		temporary.Close()
		return fmt.Errorf("source object exceeds configured file size limit")
	}
	if err := temporary.Close(); err != nil {
		return err
	}
	return os.Rename(temporaryPath, destination)
}
