package httptr

import (
	"context"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/MEPhI-C22-501/arch-info-system-monorepo/reference-manager/pkg/actor"
)

type readyChecker struct{}

func (readyChecker) CheckReadiness(context.Context) error { return nil }

type noAuthenticator struct{}

func (noAuthenticator) Authenticate(context.Context, string) (*actor.Actor, error) {
	return nil, http.ErrNoCookie
}

func newTestRouter(limits *Limits) http.Handler {
	return NewRouter(slog.New(slog.DiscardHandler), readyChecker{}, noAuthenticator{}, limits, nil)
}

// assertSecurityHeaders checks the headers every answer of the API carries (security check X-6).
func assertSecurityHeaders(t *testing.T, rec *httptest.ResponseRecorder) {
	t.Helper()

	if got := rec.Header().Get("X-Content-Type-Options"); got != "nosniff" {
		t.Errorf("X-Content-Type-Options = %q, want nosniff", got)
	}

	if got := rec.Header().Get("Cache-Control"); got != "no-store" {
		t.Errorf("Cache-Control = %q, want no-store", got)
	}
}

func TestTooLargeBodyIsRefusedWithTheSecurityHeaders(t *testing.T) {
	router := newTestRouter(&Limits{RequestsPerSecond: 100, Burst: 100, RequestTimeout: time.Second, MaxBodyBytes: 8})

	req := httptest.NewRequest(http.MethodPost, "/v1/currencies/", strings.NewReader(`{"code": "a body above the limit"}`))
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)

	if rec.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("status = %d, want 413", rec.Code)
	}

	assertSecurityHeaders(t, rec)
}

func TestRateLimitRefusalCarriesTheSecurityHeaders(t *testing.T) {
	router := newTestRouter(&Limits{RequestsPerSecond: 0.001, Burst: 1, RequestTimeout: time.Second, MaxBodyBytes: 1024})

	for i, want := range []int{http.StatusOK, http.StatusTooManyRequests} {
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/v1/health/livez", nil))

		if rec.Code != want {
			t.Fatalf("request %d: status = %d, want %d", i+1, rec.Code, want)
		}

		assertSecurityHeaders(t, rec)
	}
}
