package storage

import (
	"context"
	"fmt"
	"net/url"
	"os"
	"path"
	"sort"
	"strings"
)

type CloudItem struct {
	Key      string `json:"key"`
	Folder   bool   `json:"folder"`
	Size     int64  `json:"size"`
	Modified string `json:"modified"`
	ETag     string `json:"etag"`
}

func VideoKey(key string) bool {
	if validateObjectKey(key, false) != nil {
		return false
	}
	switch strings.ToLower(path.Ext(key)) {
	case ".mp4", ".m4v", ".webm", ".avi", ".mkv", ".mov", ".mpeg", ".mpg":
		return true
	}
	return false
}

// A separate read view keeps old project keys and the artifact tree unchanged.
func (s *NextcloudStore) Discovery() (*NextcloudStore, error) {
	root := strings.Trim(strings.TrimSpace(os.Getenv("NEXTCLOUD_DISCOVERY_ROOT")), "/")
	if root == "" || root == s.DiscoveryRoot() {
		return s, nil
	}
	if validateObjectKey(root, false) != nil || nextcloudFoldersOverlap(root, path.Join(s.rootPath, s.artifactFolder)) {
		return nil, fmt.Errorf("invalid discovery root or overlap with exports")
	}
	view := *s
	view.rootPath = ""
	view.sourceFolder = root
	view.sourceBucket = "discovery:" + root
	return &view, nil
}

// Include the account in local cache keys even when a server is reconfigured.
func (s *NextcloudStore) DiscoveryScope() []string {
	return []string{s.webDAVURL.String(), s.username, s.DiscoveryRoot()}
}

func (s *NextcloudStore) DiscoveryRoot() string { return path.Join(s.rootPath, s.sourceFolder) }

func (s *NextcloudStore) Browse(ctx context.Context, dir string) ([]CloudItem, error) {
	if validateObjectKey(dir, true) != nil {
		return nil, fmt.Errorf("invalid directory")
	}
	u, err := s.objectURL(s.sourceBucket, dir)
	if err != nil {
		return nil, err
	}
	items, err := s.listCollection(ctx, s.sourceBucket, dir)
	if err != nil {
		return nil, err
	}
	if items == nil {
		return nil, fmt.Errorf("Nextcloud folder unavailable. Check the discovery root and account permissions.")
	}
	parent := strings.TrimRight(u.Path, "/")
	rows := []CloudItem{}
	for _, item := range items {
		link, err := url.Parse(item.Href)
		if err != nil || (link.Host != "" && link.Host != u.Host) {
			continue
		}
		name := strings.TrimSuffix(link.Path, "/")
		if !strings.HasPrefix(name, parent+"/") {
			continue
		}
		leaf := strings.TrimPrefix(name, parent+"/")
		if strings.Contains(leaf, "/") || validateObjectKey(leaf, false) != nil {
			continue
		}
		for _, prop := range item.Propstat {
			if !strings.Contains(prop.Status, " 200 ") {
				continue
			}
			f := prop.Prop
			row := CloudItem{path.Join(dir, leaf), f.ResourceType.Collection != nil, f.ContentLength, f.LastModified, f.ETag}
			if row.Folder || VideoKey(row.Key) {
				rows = append(rows, row)
			}
			break
		}
	}
	sort.Slice(rows, func(i, j int) bool {
		if rows[i].Folder != rows[j].Folder {
			return rows[i].Folder
		}
		return rows[i].Key < rows[j].Key
	})
	return rows, nil
}
