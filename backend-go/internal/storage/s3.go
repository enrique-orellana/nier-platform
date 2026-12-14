package storage

import (
	"bytes"
	"context"
	"crypto/md5"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"os"
	"path"
	"path/filepath"
	"strings"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	awsconfig "github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/credentials"
	"github.com/aws/aws-sdk-go-v2/service/s3"
	"github.com/aws/aws-sdk-go-v2/service/s3/types"
	"github.com/aws/smithy-go"
	"github.com/aws/smithy-go/middleware"
	smithyhttp "github.com/aws/smithy-go/transport/http"
)

type S3API interface {
	ListObjectsV2(context.Context, *s3.ListObjectsV2Input, ...func(*s3.Options)) (*s3.ListObjectsV2Output, error)
	DeleteObjects(context.Context, *s3.DeleteObjectsInput, ...func(*s3.Options)) (*s3.DeleteObjectsOutput, error)
	GetObject(context.Context, *s3.GetObjectInput, ...func(*s3.Options)) (*s3.GetObjectOutput, error)
	PutObject(context.Context, *s3.PutObjectInput, ...func(*s3.Options)) (*s3.PutObjectOutput, error)
}

type S3CompatibleConfig struct {
	Endpoint       string
	Region         string
	AccessKey      string
	SecretKey      string
	ForcePathStyle bool
	Bucket         string
	SourceBucket   string
	PublicEndpoint string
	PublicURLBase  string
}

type SourceObject struct {
	Key          string `json:"key"`
	Name         string `json:"name"`
	Size         int64  `json:"size"`
	LastModified string `json:"last_modified"`
}

type SourceObjectPage struct {
	Bucket                string         `json:"bucket"`
	Objects               []SourceObject `json:"objects"`
	NextContinuationToken string         `json:"next_continuation_token,omitempty"`
}

type S3CompatibleStore struct {
	Client        S3API
	Bucket        string
	SourceBucket  string
	Presigner     *s3.PresignClient
	PublicURLBase string
}

func (s *S3CompatibleStore) Configured() bool {
	return s != nil && s.Client != nil && (s.Bucket != "" || s.SourceBucket != "")
}

func (s *S3CompatibleStore) ArtifactBucket() string {
	if s == nil {
		return ""
	}
	return s.Bucket
}

func (s *S3CompatibleStore) SourceBucketName() string {
	if s == nil {
		return ""
	}
	return s.SourceBucket
}

func (s *S3CompatibleStore) PublicURLBaseValue() string {
	if s == nil {
		return ""
	}
	return s.PublicURLBase
}

type contentMD5Middleware struct{}

func (*contentMD5Middleware) ID() string {
	return "openshorts:ContentMD5"
}

func (*contentMD5Middleware) HandleFinalize(ctx context.Context, in middleware.FinalizeInput, next middleware.FinalizeHandler) (middleware.FinalizeOutput, middleware.Metadata, error) {
	request, ok := in.Request.(*smithyhttp.Request)
	if !ok {
		return middleware.FinalizeOutput{}, middleware.Metadata{}, fmt.Errorf("expected Smithy HTTP request, got %T", in.Request)
	}

	payload, err := io.ReadAll(request.GetStream())
	if err != nil {
		return middleware.FinalizeOutput{}, middleware.Metadata{}, fmt.Errorf("read DeleteObjects payload: %w", err)
	}
	request, err = request.SetStream(bytes.NewReader(payload))
	if err != nil {
		return middleware.FinalizeOutput{}, middleware.Metadata{}, fmt.Errorf("reset DeleteObjects payload: %w", err)
	}
	digest := md5.Sum(payload)
	request.Header.Set("Content-MD5", base64.StdEncoding.EncodeToString(digest[:]))

	in.Request = request
	return next.HandleFinalize(ctx, in)
}

func addContentMD5Middleware(stack *middleware.Stack) error {
	return stack.Finalize.Insert(&contentMD5Middleware{}, "Signing", middleware.Before)
}

func NewS3CompatibleStore(ctx context.Context, config S3CompatibleConfig) (*S3CompatibleStore, error) {
	if config.Region == "" {
		config.Region = "eu-west-3"
	}
	options := []func(*awsconfig.LoadOptions) error{awsconfig.WithRegion(config.Region)}
	if config.AccessKey != "" || config.SecretKey != "" {
		options = append(options, awsconfig.WithCredentialsProvider(credentials.NewStaticCredentialsProvider(config.AccessKey, config.SecretKey, "")))
	}
	loaded, err := awsconfig.LoadDefaultConfig(ctx, options...)
	if err != nil {
		return nil, err
	}
	client := s3.NewFromConfig(loaded, func(options *s3.Options) {
		options.UsePathStyle = config.ForcePathStyle
		if config.Endpoint != "" {
			options.BaseEndpoint = aws.String(config.Endpoint)
		}
	})
	publicEndpoint := config.PublicEndpoint
	if publicEndpoint == "" {
		publicEndpoint = config.Endpoint
	}
	publicClient := s3.NewFromConfig(loaded, func(options *s3.Options) {
		options.UsePathStyle = config.ForcePathStyle
		if publicEndpoint != "" {
			options.BaseEndpoint = aws.String(publicEndpoint)
		}
	})
	return &S3CompatibleStore{
		Client:        client,
		Bucket:        config.Bucket,
		SourceBucket:  config.SourceBucket,
		Presigner:     s3.NewPresignClient(publicClient),
		PublicURLBase: config.PublicURLBase,
	}, nil
}

func (s *S3CompatibleStore) DirectObjectURL(ctx context.Context, key string, expiration time.Duration) (string, error) {
	if s.Bucket == "" || key == "" {
		return "", fmt.Errorf("S3 object identity is required")
	}
	if s.Presigner != nil {
		if expiration <= 0 {
			expiration = 2 * time.Hour
		}
		request, err := s.Presigner.PresignGetObject(ctx, &s3.GetObjectInput{
			Bucket: aws.String(s.Bucket),
			Key:    aws.String(key),
		}, func(options *s3.PresignOptions) {
			options.Expires = expiration
		})
		if err != nil {
			return "", err
		}
		return request.URL, nil
	}
	if s.PublicURLBase != "" {
		return strings.TrimRight(s.PublicURLBase, "/") + "/" + s.Bucket + "/" + strings.TrimLeft(key, "/"), nil
	}
	return "", fmt.Errorf("S3 public endpoint is not configured")
}

func (s *S3CompatibleStore) DirectDownloadURL(ctx context.Context, key, filename string, expiration time.Duration) (string, error) {
	if s.Bucket == "" || key == "" || filename == "" {
		return "", fmt.Errorf("S3 download object identity is required")
	}
	if s.Presigner != nil {
		if expiration <= 0 {
			expiration = 2 * time.Hour
		}
		contentDisposition := fmt.Sprintf(`attachment; filename="%s"`, strings.ReplaceAll(filename, `"`, ""))
		request, err := s.Presigner.PresignGetObject(ctx, &s3.GetObjectInput{
			Bucket:                     aws.String(s.Bucket),
			Key:                        aws.String(key),
			ResponseContentDisposition: aws.String(contentDisposition),
		}, func(options *s3.PresignOptions) {
			options.Expires = expiration
		})
		if err != nil {
			return "", err
		}
		return request.URL, nil
	}
	return s.DirectObjectURL(ctx, key, expiration)
}

func (s *S3CompatibleStore) ReadObject(ctx context.Context, key string) ([]byte, error) {
	if s.Client == nil || s.Bucket == "" || key == "" {
		return nil, fmt.Errorf("S3 object store is not configured")
	}
	object, err := s.Client.GetObject(ctx, &s3.GetObjectInput{
		Bucket: aws.String(s.Bucket),
		Key:    aws.String(key),
	})
	if err != nil {
		return nil, err
	}
	defer object.Body.Close()
	return io.ReadAll(object.Body)
}

func (s *S3CompatibleStore) OpenObject(ctx context.Context, bucket, key string) (io.ReadCloser, int64, string, error) {
	content, err := s.OpenObjectWithRange(ctx, bucket, key, "")
	return content.Body, content.Length, content.ContentType, err
}

func (s *S3CompatibleStore) OpenObjectWithRange(ctx context.Context, bucket, key, rangeHeader string) (ObjectContent, error) {
	if s.Client == nil || key == "" {
		return ObjectContent{}, fmt.Errorf("S3 object store is not configured")
	}
	if bucket != s.Bucket && bucket != s.SourceBucket {
		return ObjectContent{}, fmt.Errorf("invalid S3 bucket")
	}
	if err := ValidateObjectKey(key); err != nil {
		return ObjectContent{}, err
	}
	input := &s3.GetObjectInput{Bucket: aws.String(bucket), Key: aws.String(key)}
	if rangeHeader != "" {
		input.Range = aws.String(rangeHeader)
	}
	object, err := s.Client.GetObject(ctx, input)
	if err != nil {
		var apiError smithy.APIError
		if errors.As(err, &apiError) {
			code := strings.ToLower(apiError.ErrorCode())
			if code == "nosuchkey" || code == "notfound" || code == "no such key" {
				return ObjectContent{}, fmt.Errorf("%w: %s", ErrObjectNotFound, key)
			}
		}
		return ObjectContent{}, err
	}
	length := int64(-1)
	if object.ContentLength != nil {
		length = *object.ContentLength
	}
	status := 200
	if aws.ToString(object.ContentRange) != "" {
		status = 206
	}
	return ObjectContent{Body: object.Body, Length: length, ContentType: aws.ToString(object.ContentType), ContentRange: aws.ToString(object.ContentRange), StatusCode: status}, nil
}

func (s *S3CompatibleStore) WriteObject(ctx context.Context, key string, contents []byte, contentType string) error {
	if s.Client == nil || s.Bucket == "" || key == "" {
		return fmt.Errorf("S3 object store is not configured")
	}
	_, err := s.Client.PutObject(ctx, &s3.PutObjectInput{
		Bucket:      aws.String(s.Bucket),
		Key:         aws.String(key),
		Body:        bytes.NewReader(contents),
		ContentType: aws.String(contentType),
	})
	return err
}

func (s *S3CompatibleStore) UploadFile(ctx context.Context, key, sourcePath, contentType string) error {
	return s.uploadFile(ctx, s.Bucket, key, sourcePath, contentType)
}

func (s *S3CompatibleStore) UploadSourceFile(ctx context.Context, key, sourcePath, contentType string) error {
	return s.uploadFile(ctx, s.SourceBucket, key, sourcePath, contentType)
}

func (s *S3CompatibleStore) uploadFile(ctx context.Context, bucket, key, sourcePath, contentType string) error {
	if s.Client == nil || bucket == "" || key == "" || sourcePath == "" {
		return fmt.Errorf("S3-compatible file upload is not configured")
	}
	file, err := os.Open(sourcePath)
	if err != nil {
		return err
	}
	defer file.Close()
	_, err = s.Client.PutObject(ctx, &s3.PutObjectInput{
		Bucket:      aws.String(bucket),
		Key:         aws.String(key),
		Body:        file,
		ContentType: aws.String(contentType),
	})
	return err
}

func (s *S3CompatibleStore) ListSourceObjects(ctx context.Context, search string, limit int, continuation string) (SourceObjectPage, error) {
	if s.Client == nil || s.SourceBucket == "" {
		return SourceObjectPage{}, fmt.Errorf("S3 source store is not configured")
	}
	if limit < 1 {
		limit = 50
	}
	if limit > 100 {
		limit = 100
	}
	search = strings.ToLower(strings.TrimSpace(search))
	page := SourceObjectPage{Bucket: s.SourceBucket, Objects: make([]SourceObject, 0, limit)}
	token := continuation
	for len(page.Objects) < limit {
		input := &s3.ListObjectsV2Input{Bucket: aws.String(s.SourceBucket), MaxKeys: int32Ptr(int32(limit))}
		if token != "" {
			input.ContinuationToken = aws.String(token)
		}
		output, err := s.Client.ListObjectsV2(ctx, input)
		if err != nil {
			return SourceObjectPage{}, err
		}
		for _, object := range output.Contents {
			key := aws.ToString(object.Key)
			if search != "" && !strings.Contains(strings.ToLower(key), search) {
				continue
			}
			lastModified := ""
			if object.LastModified != nil {
				lastModified = object.LastModified.UTC().Format(time.RFC3339Nano)
			}
			page.Objects = append(page.Objects, SourceObject{Key: key, Name: path.Base(key), Size: aws.ToInt64(object.Size), LastModified: lastModified})
			if len(page.Objects) == limit {
				break
			}
		}
		if !aws.ToBool(output.IsTruncated) || output.NextContinuationToken == nil {
			token = ""
			break
		}
		token = aws.ToString(output.NextContinuationToken)
		if token == "" {
			break
		}
	}
	if token != "" {
		page.NextContinuationToken = token
	}
	return page, nil
}

func (s *S3CompatibleStore) DeletePrefix(ctx context.Context, prefix string) (int, error) {
	if s.Client == nil || s.Bucket == "" {
		return 0, fmt.Errorf("S3 store is not configured")
	}
	if prefix == "" {
		return 0, fmt.Errorf("S3 delete prefix is required")
	}
	deleted := 0
	var token *string
	for {
		input := &s3.ListObjectsV2Input{Bucket: aws.String(s.Bucket), Prefix: aws.String(prefix), MaxKeys: int32Ptr(1000), ContinuationToken: token}
		output, err := s.Client.ListObjectsV2(ctx, input)
		if err != nil {
			return deleted, err
		}
		if len(output.Contents) > 0 {
			identifiers := make([]types.ObjectIdentifier, 0, len(output.Contents))
			for _, object := range output.Contents {
				identifiers = append(identifiers, types.ObjectIdentifier{Key: object.Key})
			}
			response, err := s.Client.DeleteObjects(ctx, &s3.DeleteObjectsInput{Bucket: aws.String(s.Bucket), Delete: &types.Delete{Objects: identifiers, Quiet: aws.Bool(false)}}, func(options *s3.Options) {
				options.APIOptions = append(options.APIOptions, addContentMD5Middleware)
			})
			if err != nil {
				return deleted, err
			}
			deleted += len(response.Deleted)
		}
		if !aws.ToBool(output.IsTruncated) || output.NextContinuationToken == nil {
			break
		}
		token = output.NextContinuationToken
	}
	return deleted, nil
}

func (s *S3CompatibleStore) DeleteObjects(ctx context.Context, keys ...string) (int, error) {
	if s.Client == nil || s.Bucket == "" {
		return 0, fmt.Errorf("S3-compatible storage is not configured")
	}
	identifiers := make([]types.ObjectIdentifier, 0, len(keys))
	for _, key := range keys {
		key = strings.TrimSpace(key)
		if key == "" {
			continue
		}
		identifiers = append(identifiers, types.ObjectIdentifier{Key: aws.String(key)})
	}
	deleted := 0
	for len(identifiers) > 0 {
		batchSize := min(len(identifiers), 1000)
		response, err := s.Client.DeleteObjects(ctx, &s3.DeleteObjectsInput{
			Bucket: aws.String(s.Bucket),
			Delete: &types.Delete{Objects: identifiers[:batchSize], Quiet: aws.Bool(false)},
		}, func(options *s3.Options) {
			options.APIOptions = append(options.APIOptions, addContentMD5Middleware)
		})
		if err != nil {
			return deleted, err
		}
		if len(response.Errors) > 0 {
			first := response.Errors[0]
			return deleted, fmt.Errorf("S3-compatible delete failed for %q: %s", aws.ToString(first.Key), aws.ToString(first.Message))
		}
		deleted += len(response.Deleted)
		identifiers = identifiers[batchSize:]
	}
	return deleted, nil
}

func (s *S3CompatibleStore) DownloadSourceObject(ctx context.Context, bucket, key, destination string, maxBytes int64) error {
	if s.Client == nil || s.SourceBucket == "" {
		return fmt.Errorf("S3 source store is not configured")
	}
	if bucket != s.SourceBucket || key == "" || strings.Contains(key, "\\") || strings.Contains(key, "..") {
		return fmt.Errorf("invalid source object")
	}
	return s.downloadObject(ctx, s.SourceBucket, key, destination, maxBytes)
}

func (s *S3CompatibleStore) DownloadJobSourceArtifact(ctx context.Context, jobID, destination string, maxBytes int64) error {
	return s.DownloadJobMasterArtifact(ctx, jobID, "source.mp4", destination, maxBytes)
}

func (s *S3CompatibleStore) DownloadJobMasterArtifact(ctx context.Context, jobID, filename, destination string, maxBytes int64) error {
	if s.Client == nil || s.Bucket == "" || jobID == "" || strings.Contains(jobID, "/") || strings.Contains(jobID, "\\") || strings.Contains(jobID, "..") {
		return fmt.Errorf("invalid job source artifact")
	}
	cleanFilename := path.Clean(filename)
	if cleanFilename == "." || cleanFilename != filename || strings.HasPrefix(cleanFilename, "/") || cleanFilename == ".." || strings.HasPrefix(cleanFilename, "../") || strings.Contains(cleanFilename, "\\") {
		return fmt.Errorf("invalid master artifact filename")
	}
	return s.downloadObject(ctx, s.Bucket, path.Join(jobID, "master", cleanFilename), destination, maxBytes)
}

func (s *S3CompatibleStore) downloadObject(ctx context.Context, bucket, key, destination string, maxBytes int64) error {
	output, err := s.Client.GetObject(ctx, &s3.GetObjectInput{Bucket: aws.String(bucket), Key: aws.String(key)})
	if err != nil {
		return err
	}
	defer output.Body.Close()
	if maxBytes <= 0 {
		maxBytes = 16 * 1024 * 1024 * 1024
	}
	if output.ContentLength != nil && *output.ContentLength > maxBytes {
		return fmt.Errorf("source object exceeds configured file size limit")
	}
	if err := os.MkdirAll(filepath.Dir(destination), 0o755); err != nil {
		return err
	}
	temporary, err := os.CreateTemp(filepath.Dir(destination), ".source-*")
	if err != nil {
		return err
	}
	temporaryName := temporary.Name()
	defer os.Remove(temporaryName)
	limited := io.LimitReader(output.Body, maxBytes+1)
	written, err := io.Copy(temporary, limited)
	if err != nil {
		_ = temporary.Close()
		return err
	}
	if written > maxBytes {
		_ = temporary.Close()
		return fmt.Errorf("source object exceeds configured file size limit")
	}
	if err := temporary.Close(); err != nil {
		return err
	}
	return os.Rename(temporaryName, destination)
}

func int32Ptr(value int32) *int32 { return &value }
