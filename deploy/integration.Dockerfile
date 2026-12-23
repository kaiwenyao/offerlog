# Integration test runner: backend source is COPYed in at build time instead of
# bind-mounted, so the test image is self-contained and `compose run --build`
# always tests the exact source sent in the build context regardless of where
# the CI workspace is mounted (same reason e2e passes).
FROM golang:1.25-alpine

WORKDIR /src/backend

# Layer order matches api.Dockerfile's gobuild stage: source edits above do not
# invalidate the module-download layer, and the node's docker layer cache keeps
# it warm across CI builds (each build gets a fresh compose project + volumes).
COPY backend/go.mod backend/go.sum ./
RUN go mod download
COPY backend/ ./
COPY api/openapi.yaml /src/api/openapi.yaml

# TEST_DATABASE_URL is provided by compose.test.yaml. The compose project
# mounts a named go_build volume for in-run compile caching; nothing is
# mounted over /go/pkg/mod on purpose: modules live in this image layer (a
# failed download fails the build, so the layer is always complete), while
# a named volume there is filled by copy-on-create, which a flaky CI node can
# interrupt into a truncated module cache that go then trusts blindly.
CMD ["go", "test", "./...", "-count=1"]