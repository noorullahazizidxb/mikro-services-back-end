# Modernisation plan, 2026-12

This is the first round's plan as written. Later rounds changed two of its points: order paging was
added (P2-4), with new optional fields in both protos. See `iteration-2.md`.

Scope: the three gRPC services, on the same stack (Node, grpc-js, proto-loader, Mongoose, RabbitMQ,
winston) and the same proto contracts. No UI, and no Google sign-in (not in this project's brief).
This merges the project brief with the work order in `.agent-briefs/prompts/`; the IDs are the work
order's.

## Items

| ID | Work |
| --- | --- |
| P0-1 | GetUser returns the wrong user: one proto loader, one `User` schema, query `userId` |
| P0-2 | JWT with per-user authorisation at the gateway, internal token between services |
| P0-3 | No secrets or connection strings in logs |
| P0-4 | Seeds upsert; deleting needs `--reset` and is refused in production |
| P0-5 | Database errors answer the caller and do not crash the process |
| P0-6 | RabbitMQ optional, non-blocking, reconnecting; publisher uses confirms |
| P1-1 | Upstream deadline (3 s), client deadline and cancellation respected |
| P1-2 | Upstream errors mapped; no internal addresses to clients |
| P1-3 | zod validation of every request |
| P1-4 | zod validation of configuration; ports 4800, 4801, 4802 |
| P1-5 | Bind failures exit non-zero |
| P1-6 | One JSON logger, request ids, one access line per RPC |
| P1-7 | Graceful shutdown |
| P1-8 | `grpc.health.v1.Health`, following MongoDB or upstream state |
| P1-9 | Order index and constraints |
| P1-10 | `node:test` suites, including a real MongoDB |
| P2-1 | Dockerfile per service and `docker-compose.yml` |
| P2-2 | README and `.env.example` |
| P2-3 | npm workspaces, root scripts, ESLint, dead code removed |
| P2-4 | Paging for orders (optional) |

## Structure

`shared/` holds config, logging, errors, validation, auth, the server lifecycle and health. Each
service has `app.js` (handlers, dependencies injected), `repository.js` and `index.js` (wiring).

## Decisions

- **Auth** travels in gRPC metadata, so the protos do not change. There is no unauthenticated mode:
  services refuse to start without their secrets.
- **P2-4 skipped.** `UserResponse` has no paging, so the gateway would have to collect every page and
  send it all anyway. Order lists stay complete, as today; the practical limit is gRPC's 4 MB message
  size.
- **TLS** is not added. Only the gateway and MongoDB are published, on 127.0.0.1.
- **Stored data** is not rewritten.
