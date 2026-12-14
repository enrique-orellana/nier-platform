package config

import "testing"

func setS3StorageEnv(t *testing.T) {
	t.Helper()
	t.Setenv("STORAGE_PROVIDER", "s3")
	t.Setenv("AWS_ACCESS_KEY_ID", "test-access")
	t.Setenv("AWS_SECRET_ACCESS_KEY", "test-secret")
	t.Setenv("AWS_S3_BUCKET", "openshorts-media")
	t.Setenv("AWS_S3_SOURCE_BUCKET", "youtube-downloads")
}

func TestLoadUsesDefaults(t *testing.T) {
	setS3StorageEnv(t)
	t.Setenv("PORT", "")
	t.Setenv("MAX_CONCURRENT_JOBS", "")
	t.Setenv("RENDER_SERVICE_URL", "")

	cfg, err := Load()
	if err != nil {
		t.Fatalf("load defaults: %v", err)
	}
	if cfg.Port != 8000 || cfg.MaxConcurrentJobs != 5 || cfg.RenderServiceURL != "http://localhost:3100" {
		t.Fatalf("unexpected defaults: %#v", cfg)
	}
}

func TestLoadReadsEnvironment(t *testing.T) {
	setS3StorageEnv(t)
	t.Setenv("PORT", "8123")
	t.Setenv("MAX_CONCURRENT_JOBS", "7")
	t.Setenv("RENDER_SERVICE_URL", "http://renderer:3100")
	t.Setenv("DATABASE_URL", "postgres://openshorts:secret@db:5432/openshorts")
	t.Setenv("AWS_S3_PUBLIC_ENDPOINT_URL", "https://storage.example")
	t.Setenv("AWS_S3_PUBLIC_URL_BASE", "https://storage.example")

	cfg, err := Load()
	if err != nil {
		t.Fatalf("load environment: %v", err)
	}
	if cfg.Port != 8123 || cfg.MaxConcurrentJobs != 7 || cfg.RenderServiceURL != "http://renderer:3100" || cfg.DatabaseURL == "" || cfg.Storage.PublicEndpoint != "https://storage.example" || cfg.Storage.PublicURLBase != "https://storage.example" {
		t.Fatalf("unexpected environment config: %#v", cfg)
	}
}

func TestLoadRejectsInvalidPort(t *testing.T) {
	setS3StorageEnv(t)
	t.Setenv("PORT", "not-a-port")

	if _, err := Load(); err == nil {
		t.Fatal("expected invalid PORT to fail")
	}
}

func TestLoadRequiresStorageProvider(t *testing.T) {
	t.Setenv("STORAGE_PROVIDER", "")
	if _, err := Load(); err == nil {
		t.Fatal("expected missing STORAGE_PROVIDER to fail")
	}
}

func TestLoadLoadsNextcloudStorage(t *testing.T) {
	t.Setenv("STORAGE_PROVIDER", "nextcloud")
	t.Setenv("NEXTCLOUD_WEBDAV_URL", "https://cloud.example/remote.php/dav/files/user")
	t.Setenv("NEXTCLOUD_USERNAME", "user")
	t.Setenv("NEXTCLOUD_APP_PASSWORD", "app-password")
	t.Setenv("NEXTCLOUD_CA_CERT", `-----BEGIN CERTIFICATE-----\ntest-ca\n-----END CERTIFICATE-----`)
	t.Setenv("NEXTCLOUD_ROOT_PATH", "Apps")
	t.Setenv("NEXTCLOUD_ARTIFACT_FOLDER", "openshorts-media")
	t.Setenv("NEXTCLOUD_SOURCE_FOLDER", "youtube-downloads")

	cfg, err := Load()
	if err != nil {
		t.Fatalf("load Nextcloud environment: %v", err)
	}
	if cfg.Storage.Provider != "nextcloud" || cfg.Storage.Bucket != "openshorts-media" || cfg.Storage.SourceBucket != "youtube-downloads" || cfg.Storage.NextcloudCACert != "-----BEGIN CERTIFICATE-----\ntest-ca\n-----END CERTIFICATE-----" || !cfg.Storage.Configured() {
		t.Fatalf("unexpected Nextcloud storage config: %#v", cfg.Storage)
	}
}

func TestLoadRejectsInsecureNextcloudWebDAVURL(t *testing.T) {
	t.Setenv("STORAGE_PROVIDER", "nextcloud")
	t.Setenv("NEXTCLOUD_WEBDAV_URL", "http://cloud.example/remote.php/dav/files/user")

	if _, err := Load(); err == nil {
		t.Fatal("expected insecure Nextcloud WebDAV URL to fail")
	}
}

func TestLoadRejectsNestedNextcloudStorageFolders(t *testing.T) {
	t.Setenv("STORAGE_PROVIDER", "nextcloud")
	t.Setenv("NEXTCLOUD_WEBDAV_URL", "https://cloud.example/remote.php/dav/files/user")
	t.Setenv("NEXTCLOUD_USERNAME", "user")
	t.Setenv("NEXTCLOUD_APP_PASSWORD", "app-password")
	t.Setenv("NEXTCLOUD_ROOT_PATH", "Apps")
	t.Setenv("NEXTCLOUD_ARTIFACT_FOLDER", "Apps/media")
	t.Setenv("NEXTCLOUD_SOURCE_FOLDER", "Apps/media/source")

	if _, err := Load(); err == nil {
		t.Fatal("expected overlapping Nextcloud folders to fail")
	}
}
