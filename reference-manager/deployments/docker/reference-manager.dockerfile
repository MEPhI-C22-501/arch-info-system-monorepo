# syntax=docker/dockerfile:1

FROM golang:1.27-alpine AS builder

WORKDIR /build

COPY go.mod go.sum ./
RUN go mod download

COPY . .
# the version of the build (NFR-RM-24): service.version of the telemetry and of every log line, empty keeps the value
# of telemetry.yaml
ARG VERSION=""
# extra flags of the service binary, the integration tests build it with coverage
ARG SERVICE_GOFLAGS=""
RUN CGO_ENABLED=0 GOOS=linux GOFLAGS="${SERVICE_GOFLAGS}" go build -trimpath -ldflags="-s -w -X main.version=${VERSION}" \
  -o /reference-manager ./cmd/reference-manager \
  && CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" \
  -o /healthcheck ./cmd/healthcheck

# the one-shot job of the local stand that creates the Keycloak accounts of the demonstration employees,
# built only with --target demo-accounts, the runtime image below stays the default target
FROM builder AS demo-accounts-builder

RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /demoaccounts ./tools/demoaccounts

FROM gcr.io/distroless/static-debian12:nonroot AS demo-accounts

COPY --from=demo-accounts-builder --chmod=0555 /demoaccounts /app/demoaccounts
USER 65532:65532

ENTRYPOINT [ "/app/demoaccounts" ]

FROM gcr.io/distroless/static-debian12:nonroot

ARG VERSION=""
LABEL org.opencontainers.image.version=$VERSION

WORKDIR /app

COPY --from=builder --chmod=0555 /reference-manager /app/reference-manager
# the runtime image has no shell or curl, the probe binary is used by the healthcheck of the container
COPY --from=builder --chmod=0555 /healthcheck /app/healthcheck
USER 65532:65532

ENTRYPOINT [ "/app/reference-manager" ]