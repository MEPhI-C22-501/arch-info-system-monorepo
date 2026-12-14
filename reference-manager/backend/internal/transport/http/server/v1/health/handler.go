package health

import (
	"context"
	"errors"
	"net/http"

	"github.com/go-chi/render"

	healthv1 "github.com/MEPhI-C22-501/arch-info-system-monorepo/reference-manager/pkg/api/v1/health"
	"github.com/MEPhI-C22-501/arch-info-system-monorepo/reference-manager/pkg/ready"
)

// unavailableText replaces the error of a failed dependency in the readiness answer.
const unavailableText = "unavailable"

type ReadinessChecker interface {
	CheckReadiness(ctx context.Context) error
}

type Handler struct {
	readinessChecker ReadinessChecker
}

func NewHandler(readinessChecker ReadinessChecker) *Handler {
	return &Handler{
		readinessChecker: readinessChecker,
	}
}

func (h *Handler) GetLiveness(w http.ResponseWriter, _ *http.Request) {
	w.WriteHeader(http.StatusOK)
}

func (h *Handler) GetReadiness(w http.ResponseWriter, r *http.Request) {
	var err error
	if err = h.readinessChecker.CheckReadiness(r.Context()); err == nil {
		render.Status(r, http.StatusOK)
		render.JSON(w, r, healthv1.Readiness{Ready: true})
		return
	}

	// the answer names the failed checks only: the error text can carry addresses and driver details, the readiness
	// manager already writes it to the log (NFR-RM-33, security check S-4)
	// the manager joins the errors of the failed checks, every one of them is named
	failures := []error{err}
	var joined interface{ Unwrap() []error }
	if errors.As(err, &joined) {
		failures = joined.Unwrap()
	}

	failedDependencies := make([]healthv1.FailedDependency, 0, len(failures))
	for _, err := range failures {
		failure := healthv1.FailedDependency{Name: "unknown", Error: unavailableText}

		if customErr, ok := errors.AsType[*ready.Error](err); ok {
			failure.Name = customErr.CheckName
		}

		failedDependencies = append(failedDependencies, failure)
	}

	render.Status(r, http.StatusServiceUnavailable)
	render.JSON(w, r, healthv1.Readiness{
		Ready:              false,
		FailedDependencies: failedDependencies,
	})
}
