package headers_test

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/MEPhI-C22-501/arch-info-system-monorepo/reference-manager/pkg/http/middleware/headers"
)

func TestSecurityHeaders(t *testing.T) {
	t.Parallel()

	handler := headers.NewMiddleware()(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))

	recorder := httptest.NewRecorder()
	handler.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/v1/salaries/", nil))

	if got := recorder.Header().Get("X-Content-Type-Options"); got != "nosniff" {
		t.Fatalf("X-Content-Type-Options = %q", got)
	}

	if got := recorder.Header().Get("Cache-Control"); got != "no-store" {
		t.Fatalf("Cache-Control = %q", got)
	}
}
