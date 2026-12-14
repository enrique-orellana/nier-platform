package storage

import (
	"context"
	"crypto/md5"
	"encoding/base64"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/s3"
	"github.com/aws/aws-sdk-go-v2/service/s3/types"
)

type fakeS3 struct {
	objects       []types.Object
	listResponses []*s3.ListObjectsV2Output
	listCalls     int
	deleted       []string
	getBucket     string
	getKey        string
}

func (f *fakeS3) GetObject(_ context.Context, input *s3.GetObjectInput, _ ...func(*s3.Options)) (*s3.GetObjectOutput, error) {
	f.getBucket = aws.ToString(input.Bucket)
	f.getKey = aws.ToString(input.Key)
	return &s3.GetObjectOutput{Body: io.NopCloser(strings.NewReader("source"))}, nil
}

func (f *fakeS3) ListObjectsV2(_ context.Context, input *s3.ListObjectsV2Input, _ ...func(*s3.Options)) (*s3.ListObjectsV2Output, error) {
	if input.Bucket == nil || *input.Bucket == "" {
		return nil, context.Canceled
	}
	if f.listCalls < len(f.listResponses) {
		response := f.listResponses[f.listCalls]
		f.listCalls++
		return response, nil
	}
	count := int32(len(f.objects))
	return &s3.ListObjectsV2Output{Contents: f.objects, KeyCount: &count}, nil
}

func (f *fakeS3) DeleteObjects(_ context.Context, input *s3.DeleteObjectsInput, _ ...func(*s3.Options)) (*s3.DeleteObjectsOutput, error) {
	for _, item := range input.Delete.Objects {
		f.deleted = append(f.deleted, aws.ToString(item.Key))
	}
	if aws.ToBool(input.Delete.Quiet) {
		return &s3.DeleteObjectsOutput{}, nil
	}
	return &s3.DeleteObjectsOutput{Deleted: make([]types.DeletedObject, len(input.Delete.Objects))}, nil
}

func (f *fakeS3) PutObject(_ context.Context, _ *s3.PutObjectInput, _ ...func(*s3.Options)) (*s3.PutObjectOutput, error) {
	return &s3.PutObjectOutput{}, nil
}

func TestListSourceObjectsFiltersAndNormalizesMetadata(t *testing.T) {
	when := time.Date(2026, 8, 13, 12, 0, 0, 0, time.UTC)
	store := &S3CompatibleStore{Client: &fakeS3{objects: []types.Object{{Key: aws.String("clips/one.mp4"), Size: aws.Int64(12), LastModified: &when}, {Key: aws.String("other.txt")}}}, SourceBucket: "youtube-downloads"}
	result, err := store.ListSourceObjects(context.Background(), "ONE", 50, "")
	if err != nil {
		t.Fatal(err)
	}
	if len(result.Objects) != 1 || result.Objects[0].Name != "one.mp4" || result.Objects[0].Size != 12 {
		t.Fatalf("unexpected objects: %#v", result.Objects)
	}
}

func TestListSourceObjectsDoesNotReturnStaleTokenOnFinalPage(t *testing.T) {
	client := &fakeS3{listResponses: []*s3.ListObjectsV2Output{{
		Contents:    []types.Object{{Key: aws.String("clips/final.mp4")}},
		IsTruncated: aws.Bool(false),
	}}}
	store := &S3CompatibleStore{Client: client, SourceBucket: "youtube-downloads"}

	result, err := store.ListSourceObjects(context.Background(), "", 50, "previous-page-token")
	if err != nil {
		t.Fatal(err)
	}
	if result.NextContinuationToken != "" {
		t.Fatalf("expected no next token for the final page, got %q", result.NextContinuationToken)
	}
}

func TestDeletePrefixDeletesAllMatchingKeys(t *testing.T) {
	client := &fakeS3{objects: []types.Object{{Key: aws.String("jobs/job-1/one.mp4")}, {Key: aws.String("jobs/job-1/two.mp4")}}}
	store := &S3CompatibleStore{Client: client, Bucket: "openshorts-media"}
	count, err := store.DeletePrefix(context.Background(), "jobs/job-1/")
	if err != nil {
		t.Fatal(err)
	}
	if count != 2 || len(client.deleted) != 2 {
		t.Fatalf("unexpected delete result: %d %#v", count, client.deleted)
	}
}

func TestDeletePrefixSendsContentMD5ForS3CompatibleStores(t *testing.T) {
	var receivedContentMD5 string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Has("list-type") {
			w.Header().Set("Content-Type", "application/xml")
			_, _ = io.WriteString(w, `<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Name>openshorts-media</Name><Prefix>jobs/job-1/</Prefix><KeyCount>1</KeyCount><MaxKeys>1000</MaxKeys><IsTruncated>false</IsTruncated><Contents><Key>jobs/job-1/one.mp4</Key></Contents></ListBucketResult>`)
			return
		}
		if r.URL.Query().Has("delete") {
			receivedContentMD5 = r.Header.Get("Content-MD5")
			payload, _ := io.ReadAll(r.Body)
			digest := md5.Sum(payload)
			expectedContentMD5 := base64.StdEncoding.EncodeToString(digest[:])
			if receivedContentMD5 == "" || receivedContentMD5 != expectedContentMD5 {
				w.WriteHeader(http.StatusBadRequest)
				_, _ = io.WriteString(w, `<Error><Code>InvalidDigest</Code><Message>Content-Md5 does not match request body.</Message></Error>`)
				return
			}
			w.Header().Set("Content-Type", "application/xml")
			_, _ = io.WriteString(w, `<DeleteResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Deleted><Key>jobs/job-1/one.mp4</Key></Deleted></DeleteResult>`)
			return
		}
		w.WriteHeader(http.StatusNotFound)
	}))
	defer server.Close()

	store, err := NewS3CompatibleStore(context.Background(), S3CompatibleConfig{
		Endpoint:       server.URL,
		Region:         "us-east-1",
		AccessKey:      "test-access",
		SecretKey:      "test-secret",
		ForcePathStyle: true,
		Bucket:         "openshorts-media",
	})
	if err != nil {
		t.Fatal(err)
	}
	count, err := store.DeletePrefix(context.Background(), "jobs/job-1/")
	if err != nil {
		t.Fatal(err)
	}
	if count != 1 {
		t.Fatalf("expected one deleted object, got %d", count)
	}

	if receivedContentMD5 == "" {
		t.Fatal("expected Content-MD5 header on DeleteObjects request")
	}
	if _, err := base64.StdEncoding.DecodeString(receivedContentMD5); err != nil {
		t.Fatalf("expected Content-MD5 to be base64 encoded: %v", err)
	}
}

func TestDirectObjectURLUsesConfiguredPublicBaseWithoutClient(t *testing.T) {
	store := &S3CompatibleStore{Bucket: "openshorts-media", PublicURLBase: "https://storage.example"}
	url, err := store.DirectObjectURL(context.Background(), "job-1/source.mp4", time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	if url != "https://storage.example/openshorts-media/job-1/source.mp4" {
		t.Fatalf("unexpected direct object URL: %s", url)
	}
}

func TestDownloadJobSourceArtifactUsesParentMasterObject(t *testing.T) {
	client := &fakeS3{}
	store := &S3CompatibleStore{Client: client, Bucket: "openshorts-media"}
	destination := filepath.Join(t.TempDir(), "source.mp4")

	if err := store.DownloadJobSourceArtifact(context.Background(), "parent-job", destination, 1024); err != nil {
		t.Fatal(err)
	}
	if client.getBucket != "openshorts-media" || client.getKey != "parent-job/master/source.mp4" {
		t.Fatalf("unexpected artifact request: bucket=%q key=%q", client.getBucket, client.getKey)
	}
	contents, err := os.ReadFile(destination)
	if err != nil {
		t.Fatal(err)
	}
	if string(contents) != "source" {
		t.Fatalf("unexpected downloaded contents: %q", contents)
	}
}
