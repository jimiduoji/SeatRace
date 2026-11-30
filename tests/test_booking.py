from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from time import monotonic, sleep

import pytest
from fastapi.testclient import TestClient

from seatrace.api import app
from seatrace.db import connect, event_state, new_event


@pytest.fixture
def client():
    with TestClient(app) as http:
        yield http


def book(client, event, key, attendee="alice"):
    return client.post(
        f"/events/{event}/orders",
        json={"attendee": attendee},
        headers={"Idempotency-Key": key},
    )


def assert_winner(client, event, response):
    assert client.get(f"/events/{event}").json() == {"remaining": 0}
    assert event_state(event) == (0, 1)
    with connect() as db:
        assert db.execute("SELECT id::text FROM orders WHERE event_id = %s", (event,)).fetchone() == (
            response.json()["order_id"],
        )


def test_last_seat(client):
    event = new_event()
    start = Barrier(8, timeout=15)

    def compete(i):
        start.wait()
        return book(client, event, str(i))

    with ThreadPoolExecutor(8) as pool:
        results = list(pool.map(compete, range(8)))
    winners = [r for r in results if r.status_code == 201]
    assert len(winners) == 1
    assert sum(r.status_code == 409 and r.json()["detail"]["code"] == "sold_out"
               for r in results) == 7
    assert_winner(client, event, winners[0])


def test_concurrent_first_use(client):
    event = new_event()
    with ThreadPoolExecutor(2) as pool, connect() as gate:
        # Hold inventory while the first request owns the uncommitted order key.
        gate.execute("SELECT id FROM events WHERE id = %s FOR NO KEY UPDATE", (event,))
        futures = [pool.submit(book, client, event, "ticket") for _ in range(2)]
        deadline = monotonic() + 15
        while monotonic() < deadline:
            chain = gate.execute("""
                SELECT EXISTS (
                    SELECT FROM pg_stat_activity a, pg_stat_activity b
                    WHERE pg_backend_pid() = ANY(pg_blocking_pids(a.pid))
                      AND a.pid = ANY(pg_blocking_pids(b.pid))
                )
            """).fetchone()[0]
            if chain:
                break
            # Refresh the list of backends if a request connected after our first poll.
            gate.execute("SELECT pg_stat_clear_snapshot()")
            sleep(0.01)
        assert chain, "Expected both requests to be blocked in the same lock chain"
        gate.commit()
        results = [f.result(timeout=15) for f in futures]
    assert sorted(r.status_code for r in results) == [200, 201]
    assert results[0].json() == results[1].json()
    assert_winner(client, event, results[0])


def test_replay_after_sellout(client):
    event = new_event()
    first = book(client, event, "ticket")
    assert first.status_code == 201
    replay = book(client, event, "ticket")
    assert replay.status_code == 200
    assert replay.json() == first.json()
    assert_winner(client, event, first)


def test_changed_request(client):
    event = new_event()
    first = book(client, event, "ticket")
    assert first.status_code == 201
    conflict = book(client, event, "ticket", "bob")
    assert conflict.status_code == 409
    assert conflict.json() == {"detail": {"code": "key_reused"}}
    assert_winner(client, event, first)
    with connect() as db:
        assert db.execute("SELECT attendee FROM orders WHERE event_id = %s", (event,)).fetchone() == ("alice",)
