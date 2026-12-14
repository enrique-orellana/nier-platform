package storage

import (
	"context"
	"errors"
	"io"
	"path"
	"strings"
	"time"
)

var ErrObjectNotFound = errors.New("storage object not found")

type ObjectContent struct {
	Body         io.ReadCloser
	Length       int64
	ContentType  string
	ContentRange string
	StatusCode   int
}

type RangeObjectStore interface {
	OpenObjectWithRange(context.Context, string, string, string) (ObjectContent, error)
}

func ValidateObjectKey(key string) error {
	if key == "" || strings.ContainsAny(key, "\\\x00") || strings.HasPrefix(key, "/") || path.Clean(key) != key {
		return errors.New("invalid object key")
	}
	for _, segment := range strings.Split(key, "/") {
		if segment == "" || segment == "." || segment == ".." {
			return errors.New("invalid object key")
		}
	}
	return nil
}

// Store is the common contract implemented by the S3-compatible and Nextcloud providers.
type Store interface {
	Configured() bool
	ArtifactBucket() string
	SourceBucketName() string
	PublicURLBaseValue() string
	DirectObjectURL(context.Context, string, time.Duration) (string, error)
	DirectDownloadURL(context.Context, string, string, time.Duration) (string, error)
	OpenObject(context.Context, string, string) (io.ReadCloser, int64, string, error)
	ReadObject(context.Context, string) ([]byte, error)
	WriteObject(context.Context, string, []byte, string) error
	UploadFile(context.Context, string, string, string) error
	UploadSourceFile(context.Context, string, string, string) error
	ListSourceObjects(context.Context, string, int, string) (SourceObjectPage, error)
	DeleteObjects(context.Context, ...string) (int, error)
	DeletePrefix(context.Context, string) (int, error)
	DownloadSourceObject(context.Context, string, string, string, int64) error
	DownloadJobSourceArtifact(context.Context, string, string, int64) error
	DownloadJobMasterArtifact(context.Context, string, string, string, int64) error
}
