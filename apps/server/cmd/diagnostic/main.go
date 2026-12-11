package main

import (
	"context"
	"encoding/json"
	"flag"
	"github.com/shivang991/DashDevil2D/apps/server/accounts"
	"github.com/shivang991/DashDevil2D/apps/server/operations"
	"github.com/shivang991/DashDevil2D/apps/server/server"
	"log/slog"
	"os"
	"os/signal"
	"syscall"
	"time"
)

func main() {
	var c server.Config
	var roundConfig, roadRageConfig, frontends string
	var operatorAddress, publicBackend string
	var database string
	var drainTimeout, stopGrace time.Duration
	var checkReady, requestDrain, checkPublic, checkConfig bool
	flag.BoolVar(&c.AdmissionProxy, "private-admission-proxy", false, "trust the private nginx client IP header for admission rate limiting")
	flag.IntVar(&c.RoomLimit, "room-limit", 50, "maximum existing rooms, including reservations (1-10000)")
	flag.StringVar(&c.Address, "address", "127.0.0.1:8443", "TCP and UDP listen address")
	flag.StringVar(&c.Origin, "origin", "https://127.0.0.1:4173", "exact permitted website origin when --frontends is unset, or frontend to probe")
	flag.StringVar(&frontends, "frontends", os.Getenv("DASHDEVIL_FRONTENDS"), "JSON object mapping exact HTTPS frontend origins to callback URLs")
	flag.DurationVar(&c.AccessTokenLifetime, "access-token-lifetime", 0, "bearer access token lifetime (defaults to five minutes)")
	flag.StringVar(&c.Certificate, "cert", "", "trusted HTTPS certificate PEM")
	flag.StringVar(&c.Key, "key", "", "HTTPS private key PEM")
	flag.StringVar(&c.QUICCertificate, "quic-cert", "", "optional separate development WebTransport certificate PEM")
	flag.StringVar(&c.QUICKey, "quic-key", "", "WebTransport private key PEM")
	flag.StringVar(&c.StaticDirectory, "static", "", "built client directory (production)")
	flag.BoolVar(&c.Diagnostic, "diagnostic", false, "stationary Stage 4 diagnostic instead of product rooms")
	flag.StringVar(&roundConfig, "drag-race-config", "", "explicit validated Drag Race configuration overrides JSON")
	flag.StringVar(&roadRageConfig, "road-rage-config", "", "explicit validated Road Rage configuration overrides JSON")
	flag.StringVar(&c.BotTuningPath, "bot-tuning", os.Getenv("DASHDEVIL_BOT_TUNING"), "shared bot tuning JSON reloaded for each new practice round")
	flag.StringVar(&operatorAddress, "admin-address", "", "private loopback operator listener (disabled unless set)")
	flag.DurationVar(&drainTimeout, "drain-timeout", 3*time.Minute, "maximum planned-maintenance wait for active rounds")
	flag.BoolVar(&checkReady, "check-ready", false, "probe the private operator readiness endpoint and exit")
	flag.BoolVar(&requestDrain, "request-drain", false, "request private maintenance, wait for complete drain and exit")
	flag.StringVar(&publicBackend, "public-backend", "", "backend HTTPS origin for the public probe (defaults to --origin)")
	flag.BoolVar(&checkPublic, "check-public", false, "verify public client, admission and HTTP/3 UDP and exit")
	flag.DurationVar(&stopGrace, "stop-grace-period", 200*time.Second, "supervisor stop grace; must exceed drain timeout by at least 15 seconds")
	flag.BoolVar(&checkConfig, "check-config", false, "validate maintenance durations without starting listeners")
	flag.StringVar(&database, "database", ".local/accounts.sqlite", "persistent SQLite accounts and sessions")
	flag.Parse()
	if frontends != "" {
		if err := json.Unmarshal([]byte(frontends), &c.Frontends); err != nil || len(c.Frontends) == 0 {
			slog.Error("frontends must be a nonempty JSON object mapping HTTPS origins to callbacks")
			os.Exit(1)
		}
	}
	if drainTimeout < time.Millisecond || drainTimeout%time.Microsecond != 0 {
		slog.Error("drain timeout must be at least 1ms with whole microsecond precision")
		os.Exit(1)
	}
	if checkReady || requestDrain || checkPublic {
		if operatorAddress == "" {
			operatorAddress = "127.0.0.1:8082"
		}
		timeout := 30 * time.Second
		if requestDrain {
			timeout = drainTimeout + 15*time.Second
		}
		ctx, cancel := context.WithTimeout(context.Background(), timeout)
		defer cancel()
		var err error
		if requestDrain {
			err = operations.Drain(ctx, operatorAddress)
		} else if checkPublic {
			if publicBackend == "" {
				publicBackend = c.Origin
			}
			err = operations.Public(ctx, publicBackend, c.Origin, nil)
		} else {
			err = operations.Ready(ctx, operatorAddress)
		}
		if err != nil {
			slog.Error("operator check failed", "error", err)
			os.Exit(1)
		}
		return
	}
	if stopGrace < drainTimeout+15*time.Second {
		slog.Error("stop grace must exceed drain timeout by at least 15 seconds")
		os.Exit(1)
	}
	if checkConfig {
		return
	}
	if roundConfig != "" {
		var err error
		c.DragRaceOverrides, err = os.ReadFile(roundConfig)
		if err != nil {
			slog.Error("round configuration", "error", err)
			os.Exit(1)
		}
	}
	if roadRageConfig != "" {
		var err error
		c.RoadRageOverrides, err = os.ReadFile(roadRageConfig)
		if err != nil {
			slog.Error("round configuration", "error", err)
			os.Exit(1)
		}
	}
	slog.SetDefault(slog.New(slog.NewJSONHandler(os.Stdout, nil)))
	if !c.Diagnostic {
		store, err := accounts.Open(database)
		if err != nil {
			slog.Error("account database unavailable")
			os.Exit(1)
		}
		defer store.Close()
		if err := store.BootstrapEnvironment(); err != nil {
			slog.Error("admin bootstrap failed", "error", err)
			os.Exit(1)
		}
		c.Accounts = store
	}
	server, err := server.New(c)
	if err != nil {
		slog.Error("configuration", "error", err)
		os.Exit(1)
	}
	if err = server.Start(); err != nil {
		slog.Error("listeners", "error", err)
		os.Exit(1)
	}
	if operatorAddress != "" {
		operator, listener, err := server.StartOperator(operatorAddress, drainTimeout)
		if err != nil {
			server.Close()
			slog.Error("operator listener", "error", err)
			os.Exit(1)
		}
		defer operator.Close()
		slog.Info("operator_listener_ready", "address", listener.Addr().String())
	}
	slog.Info("listeners_ready", "address", server.URL(), "origin", c.Origin)
	signals := make(chan os.Signal, 1)
	signal.Notify(signals, os.Interrupt, syscall.SIGTERM)
	select {
	case <-signals:
		if err = server.BeginDrain(drainTimeout); err == nil {
			ticker := time.NewTicker(50 * time.Millisecond)
			for !server.Maintenance().Complete && err == nil {
				select {
				case err = <-server.Errors():
				case <-ticker.C:
				}
			}
			ticker.Stop()
		}
	case err = <-server.Errors():
		slog.Error("listener failed", "error", err)
	}
	server.Close()
	if err != nil {
		os.Exit(1)
	}
}
