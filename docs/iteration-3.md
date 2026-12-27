# Iteration 3

An independent review of the uncommitted work, then the weakest remaining areas. No UI, so no visual
work. All items are done; "evidence" is what showed the problem.

| # | Problem | Evidence | Change |
| --- | --- | --- | --- |
| 1 | A broker connection lost while its channel was opening started two reconnect loops and leaked a connection past shutdown | Failing test | Only the `close` handler retries once connected |
| 2 | A client cancelling or timing out was logged as `error` (`INTERNAL` or "Upstream unavailable") | Failing tests | Logged as `warn` with `CANCELLED` or `DEADLINE_EXCEEDED` |
| 3 | Lockout expiry, per-address limit and bound, database health, draining, request size cap, signals and backoff could each break with all tests passing | Deliberate breakages survived | Tests; the same breakages now fail them |
| 4 | Seeding and `--reset` accepted `host.docker.internal`, which the README does not list and which can be a real database | Review, failing test | Removed from the allowlist |
| 5 | An uncaught exception printed a raw stack, outside the JSON log and its secret scrubbing | Failing test | Logged like an unhandled rejection, exit 1 |
| 6 | No CI | - | `.github/workflows/ci.yml`: lint, types, tests with MongoDB, audit, start and smoke test |
| 7 | No TLS option | - | `TLS_CERT_FILE`/`TLS_KEY_FILE`, `docker-compose.tls.yml`, probe and smoke client follow |
| 8 | No way to measure latency or throughput | - | `npm run load` |

Also: the README counts missing tokens toward the lockout (as the code does), the index test names the
index it relies on, and the first round's plan says paging was added later.

## Left alone

- The lockout behaviour, which waits for the owner's decision.
- Dependencies: `npm audit` is clean. Newer major or 0.x releases exist for amqplib, dotenv,
  `@grpc/proto-loader`, TypeScript and the Node types; upgrading them fixes nothing observed.
- Image size (270 to 286 MB), recorded but not examined.
