// Package bodylimit caps the size of a request body (NFR-RM-15). A body declared longer than the limit is refused
// with 413 before it is read, a streamed body stops at the limit, so its decoding fails instead of filling the memory.
package bodylimit

import (
	"net/http"
)

const tooLarge = `{"message":"request body too large"}`

// NewMiddleware limits every request body to limit bytes, a limit of zero or less turns the check off.
func NewMiddleware(limit int64) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if limit > 0 && r.Body != nil && r.Body != http.NoBody {
				if r.ContentLength > limit {
					w.Header().Set("Content-Type", "application/json")
					w.WriteHeader(http.StatusRequestEntityTooLarge)
					_, _ = w.Write([]byte(tooLarge))

					return
				}

				r.Body = http.MaxBytesReader(w, r.Body, limit)
			}

			next.ServeHTTP(w, r)
		})
	}
}
