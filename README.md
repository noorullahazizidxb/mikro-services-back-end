# mikro-services-back-end

Three gRPC services in Node.js with MongoDB, and an optional RabbitMQ.

```
client ──JWT──► gateway-service ──internal token──► user-service  ──► MongoDB (users)
                   GetUser      └────────────────► order-service ──► MongoDB (orders)
```

| Path | Contents |
| --- | --- |
| `proto/` | The contracts: `UserService.GetUser`, `OrderService.GetOrdersByUser` |
| `shared/` | Config, logging, errors, validation, auth, server lifecycle, health |
| `*-service/src/` | `app.js` (handlers), `repository.js` (database), `index.js` (wiring) |

## Start

Needs Node 22 or later and Docker.

```sh
npm install
npm start          # creates .env with new secrets, builds, waits until healthy
npm run seed       # adds users u1, u2 and orders o1 to o3; deletes nothing
npm run smoke -- u1
```

| Container | Host address | |
| --- | --- | --- |
| `devminds-mikro-gateway` | `127.0.0.1:4800` | the only API entry point |
| `devminds-mikro-mongo` | `127.0.0.1:27019` | for tests and tools |
| `devminds-mikro-user` | not published | port 4801 inside the network |
| `devminds-mikro-order` | not published | port 4802 inside the network |
| `devminds-mikro-rabbitmq` | not published | only with the `broker` profile |

`npm run dev` does the same as `npm start` in the foreground. `npm run stop` stops the containers.

The first build downloads the npm packages. If the connection drops, run `npm start` again: what was
already downloaded is kept.

### RabbitMQ

Optional, and off by default. In `.env`, uncomment `COMPOSE_PROFILES` and `RABBITMQ_URI`, then run
`npm start`. The user service connects in the background and keeps serving lookups while the broker is
down. No call publishes a message yet.

### Without Docker

To run the Node processes on this machine (stop the service containers first; they use the same
gateway port):

1. `npm install`, then `npm run setup` to create the root `.env` with secrets.
2. `docker compose up -d --wait mongo`, or run your own MongoDB and change `MONGO_URI` below.
3. Copy `.env.example` to `.env` inside each service folder. Copy `INTERNAL_API_TOKEN` from the root
   `.env` into all three, and `JWT_SECRET` into the gateway's.
4. Run `npm run dev` in each of the three service folders, each in its own terminal.
5. Run `npm run seed` in `user-service` and `order-service` to add the mock data.
6. From the root, `npm run smoke -- u1`.

`npm run seed -- --reset` deletes the service's collection before seeding. It is refused when
`NODE_ENV=production` (which includes the containers). Seeding and reset are also refused unless every
host in `MONGO_URI` is `localhost`, `127.x.x.x`, `::1` or the Compose service `mongo`; there is no
override.

## Calling the API

Send `authorization: Bearer <JWT>` as call metadata. The token is HS256, signed with `JWT_SECRET`,
with `sub` and `exp`. A caller may read the user whose id equals `sub`; `role: "admin"` may read
anyone.

`npm run --silent token -- u1` prints a one-hour development token (`-- ops --admin` for an admin).
With [grpcurl](https://github.com/fullstorydev/grpcurl), from the repository root:

```sh
TOKEN=$(npm run --silent token -- u1)
grpcurl -plaintext -import-path proto -proto user.proto \
  -H "authorization: Bearer $TOKEN" \
  -d '{"user_id":"u1"}' localhost:4800 user.UserService/GetUser
```

In PowerShell, pass the JSON on standard input, because Windows PowerShell drops the quotes in an
argument:

```powershell
$TOKEN = npm run --silent token -- u1
'{"user_id":"u1"}' | grpcurl -plaintext -import-path proto -proto user.proto -H "authorization: Bearer $TOKEN" -d '@' localhost:4800 user.UserService/GetUser
```

### Paging orders

Every order comes back unless you ask for pages. Send `orders_page_size` (at most 500), then pass the
returned `next_orders_page_token` as `orders_page_token` until it comes back empty. A long order list
that would exceed gRPC's 4 MB message limit has to be paged.

```json
{ "user_id": "u1", "orders_page_size": 50, "orders_page_token": "" }
```

`grpcurl` accepts these names and prints the answer's fields in camelCase (`nextOrdersPageToken`).

| Status | Meaning |
| --- | --- |
| `INVALID_ARGUMENT` | The user id is not 1 to 64 letters, digits, `_` or `-` |
| `UNAUTHENTICATED` | The token is missing, invalid or expired |
| `PERMISSION_DENIED` | The token does not allow reading this user |
| `RESOURCE_EXHAUSTED` | 10 bad or missing tokens from this address within a minute (expired ones do not count) |
| `NOT_FOUND` | No such user |
| `UNAVAILABLE` | A service or database is down or did not answer in time |
| `DEADLINE_EXCEEDED` | Your own deadline passed |
| `INTERNAL` | Anything else. Details are in the logs only |

## Operating

- **Logs** are JSON, one access line per call with the caller's id. Every answer carries
  `x-request-id` (yours, if you send one); search the logs of all services for it.
- **Health**: each service implements `grpc.health.v1.Health` without authentication. The user and
  order services follow their MongoDB connection; the gateway follows both of them.
- **Timeouts**: the gateway gives a request `UPSTREAM_TIMEOUT_MS` (3000) in total, or less if the
  caller's deadline is shorter.
- **Encryption**: traffic is plain unless you turn on [TLS](#tls) or put a proxy in front. Behind a
  proxy every client has the proxy's address, so the limit on bad tokens then applies to all of them
  together. Traffic between the services is never encrypted; keep it on a private network.
- **Load**: `npm run load -- 10 20` calls `GetUser` for 10 s with 20 callers and prints requests per
  second, latency percentiles and failures. It needs `JWT_SECRET` in the root `.env`.

### TLS

Set `TLS_CERT_FILE` and `TLS_KEY_FILE` on the gateway (both or neither). With Compose, put `cert.pem`
and `key.pem` in `certs/` and add the override file. For a local try, a self-signed pair:

```sh
mkdir certs
openssl req -x509 -newkey rsa:2048 -nodes -days 30 -subj /CN=localhost \
  -addext "subjectAltName=DNS:localhost,IP:127.0.0.1" -keyout certs/key.pem -out certs/cert.pem
docker compose -f docker-compose.yml -f docker-compose.tls.yml up -d --build --wait
GATEWAY_CA_FILE=certs/cert.pem npm run smoke -- u1
```

The key must be readable by the container's user (uid 1000). `npm start` leaves the override out, so
it starts without TLS. In Git Bash on Windows, prefix the `openssl` command with `MSYS_NO_PATHCONV=1`.

## Development

```sh
npm run check      # lint, type-check, tests
npm run test:db    # also the MongoDB tests; uses and drops throwaway databases
```
