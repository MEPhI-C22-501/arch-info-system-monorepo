// Package headers sets the security headers of the API answers: the browser never guesses another content type
// than the declared JSON, and no cache keeps an answer, which can carry salaries and absences (NFR-RM-33).
package headers

import (
	"net/http"
)

// NewMiddleware adds X-Content-Type-Options: nosniff and Cache-Control: no-store to every answer.
func NewMiddleware() func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("X-Content-Type-Options", "nosniff")
			w.Header().Set("Cache-Control", "no-store")

			next.ServeHTTP(w, r)
		})
	}
}
