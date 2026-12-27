# Iteration 2

There is no UI, so this ranks correctness, security, reliability, observability and developer
experience.

| # | Problem | Change | Check |
| --- | --- | --- | --- |
| 1 | RabbitMQ names its data directory after the random container id, so a recreated broker starts empty and durable queues are lost | Fixed `hostname` | Declare a queue, recreate, list queues |
| 2 | An image build restarts the whole npm download after one dropped connection | npm cache mount and more fetch retries in the three Dockerfiles | `docker compose build` |
| 3 | The broker was never run for real | Run it, restart it, stop it | user-service keeps answering and reconnects |
| 4 | Enabling the broker means copying a password into a URI, and `--wait` does not wait for it | Compose interpolation in `.env.example`, broker healthcheck | Uncomment two lines, `npm start` |
| 5 | The 3 s deadline was only unit-tested | Pause order-service | `UNAVAILABLE` after about 3 s, recovery after unpause |
| 6 | README steps never run from a clean copy; the `grpcurl` example does not set `$TOKEN` | Run them and correct them | Each command from a copy of the repository |
| 7 | A user with many orders gets one unbounded answer, and past 4 MB none | Optional page size and token, additive proto fields, keyset query on the existing index | Tests, real MongoDB, `grpcurl` |
| 8 | A caller cannot quote the request id of a failed call | Return `x-request-id` in headers and trailers | Test, `grpcurl -v` |
| 9 | The access log does not say who read whose data | `caller` field with the token subject | Test, container logs |
| 10 | Ten expired tokens lock out every caller behind the same address | Expired (correctly signed) tokens are refused but not counted | Test |

## Not done, on purpose

- The lockout still blocks valid tokens once ten forged or malformed ones came from one address. Behind
  a proxy that is every client. Changing it weakens a security control, so it is the owner's decision.
- Server reflection (new dependency), TLS, and a CI workflow are suggestions only.

## Paging rules

- `orders_page_size` 0 or unset returns every order, so existing clients see no change.
- Sizes above 500 are cut to 500; negative sizes are `INVALID_ARGUMENT`.
- The token is the last order id of the page. It only narrows a list the caller may already read.
