package main

import (
	"context"
	"flag"
	"os/signal"
	"syscall"

	app "github.com/MEPhI-C22-501/arch-info-system-monorepo/reference-manager/internal/app/reference-manager"
	"github.com/MEPhI-C22-501/arch-info-system-monorepo/reference-manager/pkg/config"
	"github.com/MEPhI-C22-501/arch-info-system-monorepo/reference-manager/pkg/errors"
)

// version is the version of the build, the image sets it with -ldflags -X main.version (NFR-RM-24).
var version string

func main() {
	var configs string

	flag.StringVar(&configs, "configs", "", `path to the directory with configuration files. If not provided, configuration will be read from environment variables`)
	flag.Parse()

	cfg := errors.Must(config.Read[app.Config](configs))
	if version != "" {
		cfg.Telemetry.Resource.ServiceVersion = version
	}

	app := errors.Must(app.NewApp(cfg))

	startupCtx, startupCancel := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	if err := app.Startup(startupCtx); err != nil {
		startupCancel()
		panic(err)
	}

	<-startupCtx.Done()
	startupCancel()

	shutdownCtx, shutdownCancel := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer shutdownCancel()

	if err := app.Shutdown(shutdownCtx); err != nil {
		panic(err)
	}
}
