import os
from uuid import uuid4

import psycopg


def connect():
    return psycopg.connect(os.environ["DATABASE_URL"], connect_timeout=10)


def new_event(seats=1):
    event_id = uuid4()
    with connect() as db:
        db.execute("INSERT INTO events VALUES (%s, %s)", (event_id, seats))
    return event_id


def event_state(event_id):
    with connect() as db:
        return db.execute(
            """SELECT remaining, (SELECT count(*) FROM orders WHERE event_id = e.id)
               FROM events e WHERE id = %s""",
            (event_id,),
        ).fetchone()
