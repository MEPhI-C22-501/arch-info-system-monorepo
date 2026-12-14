# syntax=docker/dockerfile:1

# the stable branch and not a version: a tag of a version stops getting security fixes when the next one comes out,
# 1.28-alpine did in February. The slim variant has no curl, image or XML libraries, the panel needs none of them
FROM nginxinc/nginx-unprivileged:stable-alpine-slim

# the version of the build (NFR-RM-24): the release workflow passes the commit SHA or the version tag, task build
# passes the short commit, a build without it is "dev"
ARG VERSION=dev
LABEL org.opencontainers.image.version=$VERSION

# the nginx configuration is not baked in, it is mounted to /etc/nginx/conf.d/default.conf at runtime
# the files are copied as root and made world-readable, so the host file modes do not matter
USER 0
# the fixes of the packages released after the base image was built; the image pins the version of nginx, so the upgrade
# leaves it alone and the package of the Alpine repository replaces it
# it stands after ARG VERSION on purpose: a new version invalidates the build cache, so a release never ships old fixes
# hadolint ignore=DL3018
RUN apk upgrade --no-cache && apk add --no-cache --upgrade nginx
COPY admin/ /usr/share/nginx/html/
# the running panel tells which build it is at /admin/version.json
RUN printf '{"version": "%s"}\n' "$VERSION" > /usr/share/nginx/html/version.json \
  && chmod -R a+rX /usr/share/nginx/html
USER 101

EXPOSE 8080
