from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from uuid import uuid4

from seatrace.db import connect


def race(event_id):
    both_read = Barrier(2, timeout=15)

    def book(attendee):
        with connect() as db:
            remaining, = db.execute(
                "SELECT remaining FROM events WHERE id = %s", (event_id,)
            ).fetchone()
            both_read.wait()
            if remaining != 1:
                raise RuntimeError(f"Expected the last seat, read {remaining}")
            db.execute("UPDATE events SET remaining = %s WHERE id = %s", (remaining - 1, event_id))
            db.execute(
                "INSERT INTO orders (id, event_id, request_key, attendee) VALUES (%s, %s, %s, %s)",
                (uuid4(), event_id, attendee, attendee),
            )
        return True

    with ThreadPoolExecutor(2) as pool:
        return sum(pool.map(book, ["alice", "bob"]))
