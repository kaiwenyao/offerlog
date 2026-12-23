package bootstrap

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"offerlog/backend/db"
	"offerlog/backend/internal/activities"
	"offerlog/backend/internal/analytics"
	"offerlog/backend/internal/applications"
	"offerlog/backend/internal/calendar"
	"offerlog/backend/internal/files"
	"offerlog/backend/internal/home"
	"offerlog/backend/internal/identity"
	"offerlog/backend/internal/jdparse"
	"offerlog/backend/internal/notifications"
	"offerlog/backend/internal/platform/httpx"
	"offerlog/backend/internal/prefs"
	"offerlog/backend/internal/reminders"
	"offerlog/backend/internal/search"
	"offerlog/backend/internal/snippets"
	"offerlog/backend/internal/transfers"
	"offerlog/backend/internal/views"
	"offerlog/backend/internal/worker"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Config struct {
	DatabaseURL         string
	HTTPAddr            string
	PublicBase          string
	AppTimezone         string
	CSRFSecret          string
	RegistrationOpen    bool
	SessionTTL          time.Duration
	SecureCookies       bool
	AllowedOrigins      []string
	ObjectStoreProvider string
	ObjectStoreLocalDir string
	S3                  files.S3Config
	MaxFileBytes        int64
	FileQuotaBytes      int64
	WorkerInterval      time.Duration
	StaticDir           string
}

func envOr(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}

func boolEnv(key string, fallback bool) (bool, error) {
	raw := strings.TrimSpace(os.Getenv(key))
	if raw == "" {
		return fallback, nil
	}
	return strconv.ParseBool(raw)
}

func int64Env(key string, fallback int64) (int64, error) {
	raw := strings.TrimSpace(os.Getenv(key))
	if raw == "" {
		return fallback, nil
	}
	return strconv.ParseInt(raw, 10, 64)
}

func LoadConfig() (Config, error) {
	publicBase := envOr("PUBLIC_BASE", "http://localhost:8080")
	registrationOpen, err := boolEnv("REGISTRATION_OPEN", true)
	if err != nil {
		return Config{}, errors.New("REGISTRATION_OPEN must be true or false")
	}
	sessionHours, err := int64Env("SESSION_HOURS", 336)
	if err != nil || sessionHours <= 0 || sessionHours > 8760 {
		return Config{}, errors.New("SESSION_HOURS must be a positive integer up to 8760")
	}
	maxFileBytes, err := int64Env("MAX_FILE_BYTES", 20<<20)
	if err != nil || maxFileBytes <= 0 {
		return Config{}, errors.New("MAX_FILE_BYTES must be positive")
	}
	quotaBytes, err := int64Env("FILE_QUOTA_BYTES", 2<<30)
	if err != nil || quotaBytes <= 0 {
		return Config{}, errors.New("FILE_QUOTA_BYTES must be positive")
	}
	workerSeconds, err := int64Env("WORKER_INTERVAL_SECONDS", 30)
	if err != nil || workerSeconds <= 0 {
		return Config{}, errors.New("WORKER_INTERVAL_SECONDS must be positive")
	}
	dataDir := envOr("DATA_DIR", "./data")
	localDir := envOr("OBJECTSTORE_LOCAL_DIR", filepath.Join(dataDir, "objects"))
	provider := strings.ToLower(envOr("OBJECTSTORE_PROVIDER", "local"))
	if provider != "local" && provider != "s3" {
		return Config{}, errors.New("OBJECTSTORE_PROVIDER must be local or s3")
	}
	var origins []string
	for _, o := range strings.Split(os.Getenv("DEV_ALLOWED_ORIGINS"), ",") {
		if o = strings.TrimSpace(o); o != "" {
			origins = append(origins, o)
		}
	}

	cfg := Config{
		DatabaseURL: strings.TrimSpace(os.Getenv("DATABASE_URL")), HTTPAddr: envOr("HTTP_ADDR", ":8080"),
		PublicBase: publicBase, AppTimezone: envOr("APP_TIMEZONE", "UTC"), CSRFSecret: os.Getenv("CSRF_SECRET"),
		RegistrationOpen: registrationOpen, SessionTTL: time.Duration(sessionHours) * time.Hour,
		SecureCookies: strings.HasPrefix(strings.ToLower(publicBase), "https://"), AllowedOrigins: origins,
		ObjectStoreProvider: provider, ObjectStoreLocalDir: localDir,
		S3: files.S3Config{
			Endpoint: os.Getenv("S3_ENDPOINT"), Region: envOr("S3_REGION", "us-east-1"),
			Bucket: os.Getenv("S3_BUCKET"), AccessKey: os.Getenv("S3_ACCESS_KEY"), SecretKey: os.Getenv("S3_SECRET_KEY"),
		},
		MaxFileBytes: maxFileBytes, FileQuotaBytes: quotaBytes,
		WorkerInterval: time.Duration(workerSeconds) * time.Second, StaticDir: os.Getenv("STATIC_DIR"),
	}
	if cfg.DatabaseURL == "" {
		return Config{}, errors.New("DATABASE_URL is required")
	}
	if strings.TrimSpace(cfg.CSRFSecret) == "" {
		return Config{}, errors.New("CSRF_SECRET is required")
	}
	if _, err := time.LoadLocation(cfg.AppTimezone); err != nil {
		return Config{}, errors.New("APP_TIMEZONE must be a valid IANA timezone")
	}
	return cfg, nil
}

type App struct {
	Router       *gin.Engine
	Pool         *pgxpool.Pool
	Store        files.ObjectStore
	Applications *applications.Service
	Worker       *worker.Worker
}

func (a *App) Close() {
	if a.Pool != nil {
		a.Pool.Close()
	}
}

func New(ctx context.Context, cfg Config, logger *slog.Logger) (*App, error) {
	if logger == nil {
		logger = slog.Default()
	}
	pool, err := pgxpool.New(ctx, cfg.DatabaseURL)
	if err != nil {
		return nil, err
	}
	pingCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
	err = pool.Ping(pingCtx)
	cancel()
	if err != nil {
		pool.Close()
		return nil, err
	}
	if err := db.Migrate(ctx, pool); err != nil {
		pool.Close()
		return nil, err
	}

	var store files.ObjectStore
	if cfg.ObjectStoreProvider == "s3" {
		store, err = files.NewS3Store(ctx, cfg.S3)
	} else {
		store, err = files.NewLocalStore(cfg.ObjectStoreLocalDir)
	}
	if err != nil {
		pool.Close()
		return nil, err
	}

	idSvc, err := identity.NewService(pool, identity.Config{
		CSRFSecret: cfg.CSRFSecret, SessionTTL: cfg.SessionTTL,
		SecureCookies: cfg.SecureCookies, RegistrationOpen: cfg.RegistrationOpen,
	})
	if err != nil {
		pool.Close()
		return nil, err
	}
	idHTTP, err := identity.NewHTTPHandler(idSvc, cfg.PublicBase, cfg.AllowedOrigins)
	if err != nil {
		pool.Close()
		return nil, err
	}

	appSvc := applications.NewService(applications.NewRepository(pool))
	fileSvc := files.NewService(pool, store, cfg.MaxFileBytes, cfg.FileQuotaBytes)
	appSvc.SetObjectCleanup(func(ctx context.Context, keys []string) { fileSvc.CleanupKeys(ctx, keys) })

	calendarSvc := calendar.NewService(pool)
	reminderSvc := reminders.NewService(pool)
	notifSvc := notifications.NewService(pool)
	prefSvc := prefs.NewService(pool, cfg.AppTimezone)
	snippetSvc := snippets.NewService(pool)
	viewSvc := views.NewService(pool, appSvc)
	wk := worker.New(pool, cfg.WorkerInterval, logger)

	r := gin.New()
	r.Use(httpx.Recovery(), requestLogMiddleware(logger))
	r.GET("/health/live", func(c *gin.Context) { c.JSON(http.StatusOK, gin.H{"status": "ok"}) })
	r.GET("/health/ready", func(c *gin.Context) {
		pingCtx, cancel := context.WithTimeout(c.Request.Context(), 2*time.Second)
		defer cancel()
		if err := pool.Ping(pingCtx); err != nil {
			c.JSON(http.StatusServiceUnavailable, gin.H{"status": "unavailable"})
			return
		}
		c.JSON(http.StatusOK, gin.H{"status": "ready"})
	})

	api := r.Group("/api", idHTTP.OriginCheck())
	idHTTP.RegisterPublic(api)
	protected := api.Group("", idHTTP.RequireAuth())
	idHTTP.RegisterProtected(protected)

	appsHTTP := applications.NewHTTPHandler(appSvc)
	filesHTTP := files.NewHTTPHandler(fileSvc)
	appsHTTP.Register(protected)
	filesHTTP.RegisterApplication(protected)
	filesHTTP.Register(protected)
	calendar.NewHTTPHandler(calendarSvc).Register(protected)
	reminders.NewHTTPHandler(reminderSvc).Register(protected)
	notifications.NewHTTPHandler(notifSvc).Register(protected)
	activities.NewHTTPHandler(pool).Register(protected)
	home.NewHTTPHandler(pool).Register(protected)
	analytics.NewHTTPHandler(pool, cfg.AppTimezone).Register(protected)
	prefs.NewHTTPHandler(prefSvc).Register(protected)
	snippets.NewHTTPHandler(snippetSvc).Register(protected)
	views.NewHTTPHandler(viewSvc).Register(protected)
	search.NewHTTPHandler(pool).Register(protected)
	transfers.NewHTTPHandler(pool, appSvc).Register(protected)
	jdparse.NewHTTPHandler(nil).Register(protected)

	r.NoRoute(spaHandler(cfg.StaticDir))
	return &App{Router: r, Pool: pool, Store: store, Applications: appSvc, Worker: wk}, nil
}

func requestLogMiddleware(logger *slog.Logger) gin.HandlerFunc {
	return func(c *gin.Context) {
		start := time.Now()
		c.Next()
		if len(c.Errors) > 0 {
			logger.Error("http request failed", "method", c.Request.Method, "path", c.Request.URL.Path, "status", c.Writer.Status(), "errors", c.Errors.String())
		} else {
			logger.Debug("http request", "method", c.Request.Method, "path", c.Request.URL.Path, "status", c.Writer.Status(), "duration_ms", time.Since(start).Milliseconds())
		}
	}
}

func spaHandler(configuredDir string) gin.HandlerFunc {
	candidates := []string{}
	if configuredDir != "" {
		candidates = append(candidates, configuredDir)
	}
	candidates = append(candidates, "/srv", "./dist", "../frontend/dist", "frontend/dist")
	var root, indexFile string
	for _, dir := range candidates {
		abs, err := filepath.Abs(dir)
		if err != nil {
			continue
		}
		candidateIndex := filepath.Join(abs, "index.html")
		if st, err := os.Stat(candidateIndex); err == nil && !st.IsDir() {
			root, indexFile = abs, candidateIndex
			break
		}
	}

	return func(c *gin.Context) {
		p := c.Request.URL.Path
		if strings.HasPrefix(p, "/api") || strings.HasPrefix(p, "/health/") {
			c.JSON(http.StatusNotFound, gin.H{"error": gin.H{"code": "not_found", "message": "route not found"}})
			return
		}
		if indexFile == "" {
			if p == "/" || p == "" {
				c.JSON(http.StatusOK, gin.H{"service": "offerlog-api", "status": "ok"})
				return
			}
			c.Status(http.StatusNotFound)
			return
		}
		if c.Request.Method != http.MethodGet && c.Request.Method != http.MethodHead {
			c.Status(http.StatusMethodNotAllowed)
			return
		}
		rel := strings.TrimPrefix(filepath.Clean("/"+p), string(filepath.Separator))
		full := filepath.Join(root, rel)
		relCheck, err := filepath.Rel(root, full)
		if err == nil && relCheck != ".." && !strings.HasPrefix(relCheck, ".."+string(filepath.Separator)) {
			if st, err := os.Stat(full); err == nil && !st.IsDir() {
				http.ServeFile(c.Writer, c.Request, full)
				return
			}
		}
		http.ServeFile(c.Writer, c.Request, indexFile)
	}
}
