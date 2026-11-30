# SeatRace

SeatRace sends 100 booking requests for the last seat at a campus event, then retries the winning request as if its response had been lost.

With the API running and `DATABASE_URL` pointing to its database, run:

```sh
python -m demo.run
```

```text
case       created  sold_out  unexpected  db_orders  seats  replay_same_id
unsafe           2         0           0          2      0  -
api              1        99           0          1      0  True
```

This output came from a local Uvicorn server and PostgreSQL 16.2. Each row uses a fresh one-seat event. The runner queries the database after the requests finish and exits with a nonzero status if either row differs from the expected result. It leaves the rows in place. Three consecutive runs added six events to the same database. Docker was unavailable on the verification host, so the Compose path still needs a run.

## Run with Docker Compose

From the repository root, run the entire experiment with one command:

```sh
docker compose run --build --rm demo
```

Compose starts PostgreSQL and the API, waits for their health checks, then runs the demo. To start just the service, run `docker compose up --build -d api`. Open <http://127.0.0.1:8000/docs> to inspect the two endpoints. For the integration tests, run `docker compose run --rm api python -m pytest -q`. Use `docker compose down` to stop the stack and keep its database volume.

## Run with a local PostgreSQL server

Use a Python 3.13 virtual environment and a writable development database on PostgreSQL 16 with the default READ COMMITTED isolation level. Set `DATABASE_URL` in both terminals to the same connection URI. From the repository root in the first terminal:

```sh
python -m pip install -r requirements.txt
psql -v ON_ERROR_STOP=1 -f schema.sql -d "$DATABASE_URL"
python -m uvicorn seatrace.api:app --no-access-log
```

In PowerShell, use `"$env:DATABASE_URL"` for the URI in the `psql` command. In the second terminal, run `python -m pytest -q` and the demo command above. Tests call the FastAPI app in process and open real PostgreSQL connections. The demo sends HTTP over loopback by default. Set `API_URL` to use a different server address.

## Booking contract

`GET /events/{event_id}` returns the current count, for example `{"remaining":1}`. To create a one-seat event for manual requests in the Compose stack, run `docker compose exec api python -c "from seatrace.db import new_event; print(new_event())"`.

`POST /events/{event_id}/orders` requires an `Idempotency-Key` header and a JSON body such as `{"attendee":"alice"}`. The key is scoped to one event and shared by all callers booking that event. A successful order retains its key for the lifetime of the row. Clients should generate a fresh random key for each new booking and keep it across retries.

| Request | HTTP | Response |
| --- | --- | --- |
| New key, seat available | 201 | `{"order_id":"<uuid>"}` |
| Same event, key and attendee | 200 | Original order ID, including after sellout |
| Same event and successful key, different attendee | 409 | `{"detail":{"code":"key_reused"}}` |
| New key, no seat available | 409 | `{"detail":{"code":"sold_out"}}` |
| Unknown event | 404 | `{"detail":{"code":"event_not_found"}}` |

## What the two races exercise

In `demo/unsafe.py`, two transactions both read one seat. A barrier holds each reader until both have the value in memory. Each then writes its computed value of zero and inserts an order. The inventory check constraint holds throughout, yet the two order rows show the oversell.

In `seatrace/api.py`, the transaction first inserts a provisional order. For distinct keys, each insert can proceed. The conditional `UPDATE` serializes writers on the event row. PostgreSQL rechecks `remaining > 0` after a competing writer commits. Only one update matches the last seat. Every unsuccessful update raises inside the transaction and rolls back its provisional order.

For identical keys, the unique constraint on `(event_id, request_key)` arbitrates the insert. The second insert waits for the first transaction. A commit sends the waiter through the replay check, where a fresh statement can see the winner. A rollback lets the waiter try its own insert. Looking up the order before attempting the inventory update lets a client recover a lost success response even when the event has sold out.

`test_concurrent_first_use` holds the inventory row and checks PostgreSQL's blocking chain before releasing it. This establishes that both requests were in flight while the winning order was still uncommitted.
