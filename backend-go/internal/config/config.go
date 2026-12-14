package config

import (
	"fmt"
	"net/url"
	"os"
	"strconv"
	"strings"
)

const (
	defaultPort              = 8000
	defaultMaxConcurrentJobs = 5
	defaultStorageRegion     = "eu-west-3"
	defaultRenderServiceURL  = "http://localhost:3100"
	defaultOutputDir         = "output"
	defaultUploadPostUserURL = "https://api.upload-post.com/api/uploadposts/users"
)

var defaultAuditBodyHostAllowlist = []string{
	"chatgpt.com",
	"openrouter.ai",
	"generativelanguage.googleapis.com",
}

type Config struct {
	Port                   int
	MaxConcurrentJobs      int
	RenderServiceURL       string
	OutputDir              string
	DisableYouTubeURL      bool
	UploadPostUserURL      string
	UploadPostURL          string
	CodexAuthFile          string
	Storage                StorageConfig
	ElevenLabsURL          string
	DatabaseURL            string
	AuditBodyHostAllowlist []string
}

// StorageConfig describes the application's single S3-compatible object store.
// Nextcloud and other providers are selected by their S3 endpoint and credentials.
type StorageConfig struct {
	Endpoint       string
	Region         string
	AccessKey      string
	SecretKey      string
	Bucket         string
	SourceBucket   string
	PublicEndpoint string
	PublicURLBase  string
	ForcePathStyle bool
}

func (c StorageConfig) Configured() bool {
	return c.Endpoint != "" || c.Bucket != ""
}

func Load() (Config, error) {
	cfg := Config{
		Port:              defaultPort,
		MaxConcurrentJobs: defaultMaxConcurrentJobs,
		RenderServiceURL:  defaultRenderServiceURL,
		OutputDir:         defaultOutputDir,
		UploadPostUserURL: defaultUploadPostUserURL,
		UploadPostURL:     "https://api.upload-post.com/api/upload",
	}

	if value := os.Getenv("PORT"); value != "" {
		port, err := strconv.Atoi(value)
		if err != nil || port < 1 || port > 65535 {
			return Config{}, fmt.Errorf("PORT must be an integer between 1 and 65535")
		}
		cfg.Port = port
	}
	if value := os.Getenv("MAX_CONCURRENT_JOBS"); value != "" {
		jobs, err := strconv.Atoi(value)
		if err != nil || jobs < 1 {
			return Config{}, fmt.Errorf("MAX_CONCURRENT_JOBS must be a positive integer")
		}
		cfg.MaxConcurrentJobs = jobs
	}
	if value := os.Getenv("RENDER_SERVICE_URL"); value != "" {
		cfg.RenderServiceURL = value
	}
	if value := os.Getenv("OUTPUT_DIR"); value != "" {
		cfg.OutputDir = value
	}
	if value := os.Getenv("DISABLE_YOUTUBE_URL"); value != "" {
		cfg.DisableYouTubeURL = strings.EqualFold(value, "1") || strings.EqualFold(value, "true") || strings.EqualFold(value, "yes")
	}
	if value := os.Getenv("UPLOAD_POST_USER_URL"); value != "" {
		cfg.UploadPostUserURL = value
	}
	if value := os.Getenv("UPLOAD_POST_URL"); value != "" {
		cfg.UploadPostURL = value
	}
	if value := os.Getenv("OPENSHORTS_CODEX_AUTH_FILE"); value != "" {
		cfg.CodexAuthFile = value
	} else {
		cfg.CodexAuthFile = fmt.Sprintf("%s/.openshorts/codex-auth.json", strings.TrimRight(cfg.OutputDir, `/\\`))
	}
	cfg.Storage.Endpoint = os.Getenv("AWS_S3_ENDPOINT_URL")
	cfg.AuditBodyHostAllowlist = normalizeAuditBodyHostAllowlist(os.Getenv("AUDIT_BODY_HOST_ALLOWLIST"), cfg.Storage.Endpoint)
	cfg.DatabaseURL = os.Getenv("DATABASE_URL")
	cfg.ElevenLabsURL = os.Getenv("ELEVENLABS_API_BASE_URL")
	if cfg.ElevenLabsURL == "" {
		cfg.ElevenLabsURL = "https://api.elevenlabs.io/v1"
	}
	cfg.Storage.Region = os.Getenv("AWS_REGION")
	if cfg.Storage.Region == "" {
		cfg.Storage.Region = defaultStorageRegion
	}
	cfg.Storage.AccessKey = os.Getenv("AWS_ACCESS_KEY_ID")
	cfg.Storage.SecretKey = os.Getenv("AWS_SECRET_ACCESS_KEY")
	cfg.Storage.Bucket = os.Getenv("AWS_S3_BUCKET")
	cfg.Storage.SourceBucket = os.Getenv("AWS_S3_SOURCE_BUCKET")
	cfg.Storage.PublicEndpoint = os.Getenv("AWS_S3_PUBLIC_ENDPOINT_URL")
	cfg.Storage.PublicURLBase = os.Getenv("AWS_S3_PUBLIC_URL_BASE")
	cfg.Storage.ForcePathStyle = true
	if cfg.Storage.SourceBucket == "" {
		cfg.Storage.SourceBucket = "youtube-downloads"
	}
	if value, ok := os.LookupEnv("AWS_S3_FORCE_PATH_STYLE"); ok {
		cfg.Storage.ForcePathStyle = strings.EqualFold(value, "1") || strings.EqualFold(value, "true") || strings.EqualFold(value, "yes")
	}

	return cfg, nil
}

func normalizeAuditBodyHostAllowlist(raw, s3Endpoint string) []string {
	values := defaultAuditBodyHostAllowlist
	if strings.TrimSpace(raw) != "" {
		values = strings.Split(raw, ",")
	}
	result := make([]string, 0, len(values)+1)
	seen := make(map[string]struct{})
	for _, value := range append(values, s3Endpoint) {
		host := normalizeHost(value)
		if host == "" {
			continue
		}
		if _, ok := seen[host]; ok {
			continue
		}
		seen[host] = struct{}{}
		result = append(result, host)
	}
	return result
}

func normalizeHost(value string) string {
	value = strings.TrimSpace(strings.ToLower(value))
	if value == "" {
		return ""
	}
	if !strings.Contains(value, "://") {
		value = "http://" + value
	}
	parsed, err := url.Parse(value)
	if err != nil {
		return ""
	}
	return strings.TrimSuffix(strings.ToLower(parsed.Hostname()), ".")
}

func (c Config) Address() string {
	return fmt.Sprintf(":%d", c.Port)
}
