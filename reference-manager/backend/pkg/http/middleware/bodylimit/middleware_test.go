package bodylimit_test

import (
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/MEPhI-C22-501/arch-info-system-monorepo/reference-manager/pkg/http/middleware/bodylimit"
)

// reader answers 200 with the length it read, or 400 when reading the body failed.
func reader(t *testing.T) http.Handler {
	t.Helper()

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, err := io.ReadAll(r.Body)
		if err != nil {
			var tooLong *http.MaxBytesError
			if !errors.As(err, &tooLong) {
				t.Errorf("expected a MaxBytesError, got %v", err)
			}

			w.WriteHeader(http.StatusBadRequest)

			return
		}

		_, _ = io.WriteString(w, strings.Repeat("x", len(body)))
	})
}

func TestBodyLimit(t *testing.T) {
	t.Parallel()

	handler := bodylimit.NewMiddleware(10)(reader(t))

	cases := map[string]struct {
		request *http.Request
		status  int
	}{
		"a body within the limit is read": {
			request: httptest.NewRequest(http.MethodPost, "/v1/positions/", strings.NewReader("0123456789")),
			status:  http.StatusOK,
		},
		"a declared length above the limit is refused before reading": {
			request: httptest.NewRequest(http.MethodPost, "/v1/positions/", strings.NewReader("0123456789A")),
			status:  http.StatusRequestEntityTooLarge,
		},
		"a streamed body stops at the limit": {
			request: func() *http.Request {
				r := httptest.NewRequest(http.MethodPost, "/v1/positions/", io.NopCloser(strings.NewReader(strings.Repeat("y", 64))))
				r.ContentLength = -1

				return r
			}(),
			status: http.StatusBadRequest,
		},
		"a request without a body passes": {
			request: httptest.NewRequest(http.MethodGet, "/v1/positions/", nil),
			status:  http.StatusOK,
		},
	}

	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			recorder := httptest.NewRecorder()
			handler.ServeHTTP(recorder, tc.request)

			if recorder.Code != tc.status {
				t.Fatalf("expected %d, got %d %q", tc.status, recorder.Code, recorder.Body.String())
			}
		})
	}
}
