from pathlib import Path
from typing import Annotated
from uuid import UUID, uuid4

from fastapi import FastAPI, Header, HTTPException, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict, Field

from seatrace.db import connect

app = FastAPI(title="SeatRace")


class Booking(BaseModel):
    model_config = ConfigDict(extra="forbid")
    attendee: str = Field(min_length=1, max_length=128)


@app.get("/events/{event_id}")
def availability(event_id: UUID):
    with connect() as db:
        row = db.execute("SELECT remaining FROM events WHERE id = %s", (event_id,)).fetchone()
    if row is None:
        raise HTTPException(404, detail={"code": "event_not_found"})
    return {"remaining": row[0]}


@app.post("/events/{event_id}/orders", status_code=201, responses={200: {"description": "Replay"}})
def book(
    event_id: UUID,
    booking: Booking,
    response: Response,
    idempotency_key: Annotated[str, Header(min_length=1, max_length=128)],
):
    with connect() as db:
        # At READ COMMITTED the unique index waits for a competing insert.
        # If it commits, DO NOTHING returns no row; the next SELECT sees its order.
        created = db.execute(
            """INSERT INTO orders (id, event_id, request_key, attendee)
               SELECT %s, id, %s, %s FROM events WHERE id = %s
               ON CONFLICT (event_id, request_key) DO NOTHING RETURNING id""",
            (uuid4(), idempotency_key, booking.attendee, event_id),
        ).fetchone()
        if created is None:
            existing = db.execute(
                "SELECT id, attendee FROM orders WHERE event_id = %s AND request_key = %s",
                (event_id, idempotency_key),
            ).fetchone()
            if existing is None:
                raise HTTPException(404, detail={"code": "event_not_found"})
            if existing[1] != booking.attendee:
                raise HTTPException(409, detail={"code": "key_reused"})
            response.status_code = 200
            return {"order_id": existing[0]}

        updated = db.execute(
            "UPDATE events SET remaining = remaining - 1 WHERE id = %s AND remaining > 0",
            (event_id,),
        )
        if updated.rowcount == 0:
            # Raising inside the connection context also rolls back the insert.
            raise HTTPException(409, detail={"code": "sold_out"})
        return {"order_id": created[0]}


# The booking page in web/ is plain HTML, CSS and JS. Serving it from the API's
# origin means the page can call /events/... without any CORS setup.
app.mount("/app", StaticFiles(directory=Path(__file__).resolve().parent.parent / "web", html=True), name="web")
