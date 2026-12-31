package main

import (
	"context"
	"errors"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/mutonby/openshorts/backend-go/internal/config"
	"github.com/mutonby/openshorts/backend-go/internal/httpapi"
	"github.com/mutonby/openshorts/backend-go/internal/jobs"
	"github.com/mutonby/openshorts/backend-go/internal/storage"
	"github.com/mutonby/openshorts/backend-go/internal/workers"
)

func main() {
	cfg, err := config.Load()
	if err != nil {
		log.Fatal(err)
	}

	var store jobs.Store
	var closeStore func() error
	if cfg.DatabaseURL != "" {
		postgresStore, storeErr := jobs.OpenPostgresStore(context.Background(), cfg.DatabaseURL)
		if storeErr != nil {
			log.Fatalf("open postgres job store: %v", storeErr)
		}
		store = postgresStore
		closeStore = postgresStore.Close
	} else {
		log.Print("DATABASE_URL is not configured; using in-memory job storage")
		memoryStore := jobs.NewMemoryStore()
		store = memoryStore
		closeStore = func() error { return nil }
	}
	defer closeStore()
	var objectStorage storage.Store
	var sourceDownloader workers.SourceDownloader
	var artifactDownloader workers.ArtifactDownloader
	switch cfg.Storage.Provider {
	case "s3":
		var storeErr error
		objectStorage, storeErr = storage.NewS3CompatibleStore(context.Background(), storage.S3CompatibleConfig{
			Endpoint:       cfg.Storage.Endpoint,
			Region:         cfg.Storage.Region,
			AccessKey:      cfg.Storage.AccessKey,
			SecretKey:      cfg.Storage.SecretKey,
			ForcePathStyle: cfg.Storage.ForcePathStyle,
			Bucket:         cfg.Storage.Bucket,
			SourceBucket:   cfg.Storage.SourceBucket,
			PublicEndpoint: cfg.Storage.PublicEndpoint,
			PublicURLBase:  cfg.Storage.PublicURLBase,
		})
		if storeErr != nil {
			log.Fatalf("initialize S3 storage: %v", storeErr)
		}
	case "nextcloud":
		var storeErr error
		objectStorage, storeErr = storage.NewNextcloudStore(storage.NextcloudConfig{
			WebDAVURL:      cfg.Storage.NextcloudURL,
			Username:       cfg.Storage.NextcloudUser,
			AppPassword:    cfg.Storage.NextcloudPass,
			CACertPEM:      cfg.Storage.NextcloudCACert,
			RootPath:       cfg.Storage.NextcloudRoot,
			ArtifactBucket: cfg.Storage.Bucket,
			SourceBucket:   cfg.Storage.SourceBucket,
			ArtifactFolder: cfg.Storage.ArtifactFolder,
			SourceFolder:   cfg.Storage.SourceFolder,
		})
		if storeErr != nil {
			log.Fatalf("initialize Nextcloud storage: %v", storeErr)
		}
	default:
		log.Fatalf("unsupported storage provider %q", cfg.Storage.Provider)
	}
	sourceDownloader = objectStorage
	artifactDownloader = objectStorage
	runner := &jobs.Runner{
		Store: store,
		Worker: workers.PythonWorkerAdapter{
			DiscoveryMasterURL: func(id string) string {
				return storage.DiscoveryMasterURL(cfg.Port, objectStorage.ArtifactBucket(), id)
			},
			PythonBinary:           os.Getenv("PYTHON_BINARY"),
			WorkerScript:           os.Getenv("PYTHON_WORKER_SCRIPT"),
			SourceDownloader:       sourceDownloader,
			ArtifactDownloader:     artifactDownloader,
			AuditSink:              store,
			AuditBodyHostAllowlist: cfg.AuditBodyHostAllowlist,
		},
	}
	runtimeContext, cancelRuntime := context.WithCancel(context.Background())
	defer cancelRuntime()
	scheduler := jobs.NewScheduler(store, runner, cfg.MaxConcurrentJobs)
	if err := scheduler.Start(runtimeContext); err != nil {
		log.Fatalf("start job scheduler: %v", err)
	}
	translationClient := workers.PythonOperationClient{
		PythonBinary: os.Getenv("PYTHON_BINARY"),
		WorkerScript: os.Getenv("PYTHON_WORKER_SCRIPT"),
	}
	server := &http.Server{
		Addr:              cfg.Address(),
		Handler:           httpapi.NewServerWithDependenciesAndSchedulerAndStorage(cfg, store, runner, translationClient, scheduler, objectStorage).Handler(),
		ReadHeaderTimeout: 10 * time.Second,
	}
	if os.Getenv("OPENSHORTS_DESKTOP") == "1" {
		server.Addr = "127.0.0.1" + server.Addr
		server.Handler = desktopHandler(server.Handler, os.Getenv("OPENSHORTS_WEB_DIR"), cfg.RenderServiceURL, cfg.Port)
	}

	serverErrors := make(chan error, 1)
	go func() {
		log.Printf("control plane listening on %s", server.Addr)
		serverErrors <- server.ListenAndServe()
	}()

	stop := make(chan os.Signal, 1)
	signal.Notify(stop, syscall.SIGINT, syscall.SIGTERM)
	if os.Getenv("OPENSHORTS_DESKTOP") == "1" {
		go func() {
			// The launcher owns this pipe. EOF also covers an unexpected exit.
			_, _ = os.Stdin.Read(make([]byte, 1))
			stop <- syscall.SIGTERM
		}()
	}
	select {
	case err := <-serverErrors:
		if !errors.Is(err, http.ErrServerClosed) {
			_ = scheduler.Stop(context.Background())
			log.Fatal(err)
		}
	case <-stop:
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if err := server.Shutdown(ctx); err != nil {
			log.Fatal(err)
		}
		if err := scheduler.Stop(ctx); err != nil {
			log.Printf("stop job scheduler: %v", err)
		}
	}
}
