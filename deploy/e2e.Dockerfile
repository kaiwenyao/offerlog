# Backend contract E2E runner: pure Node fetch smoke/E2E against the new /api.
FROM node:22-alpine

WORKDIR /work
COPY scripts/e2e.cjs scripts/smoke.cjs ./
CMD ["node", "e2e.cjs"]
