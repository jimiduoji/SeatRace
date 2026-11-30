import asyncio
import os

import httpx

from demo.unsafe import race
from seatrace.db import event_state, new_event


async def main():
    unsafe = new_event()
    successes = race(unsafe)
    seats, orders = event_state(unsafe)
    print("case       created  sold_out  unexpected  db_orders  seats  replay_same_id")
    print(f"unsafe     {successes:7}  {0:8}  {0:10}  {orders:9}  {seats:5}  -")
    unsafe_ok = (successes, orders, seats) == (2, 2, 0)

    event = new_event()
    path = f"/events/{event}/orders"
    async with httpx.AsyncClient(
        base_url=os.getenv("API_URL", "http://127.0.0.1:8000"),
        timeout=60,
        trust_env=False,
    ) as client:
        async def post(key):
            return await client.post(path, headers={"Idempotency-Key": key}, json={"attendee": key})

        keys = [f"client-{i}" for i in range(100)]
        results = await asyncio.gather(*(post(key) for key in keys), return_exceptions=True)
        winners = []
        sold_out = 0
        for key, result in zip(keys, results):
            if isinstance(result, httpx.Response):
                if result.status_code == 201:
                    winners.append((key, result.json()["order_id"]))
                elif result.status_code == 409 and result.json() == {"detail": {"code": "sold_out"}}:
                    sold_out += 1
        same = False
        if len(winners) == 1:
            key, order_id = winners[0]
            retry = await post(key)
            same = retry.status_code == 200 and retry.json() == {"order_id": order_id}
    seats, orders = event_state(event)
    created = len(winners)
    errors = len(keys) - created - sold_out
    print(f"api        {created:7}  {sold_out:8}  {errors:10}  {orders:9}  {seats:5}  {same}")
    if not unsafe_ok or (created, sold_out, errors, orders, seats, same) != (1, 99, 0, 1, 0, True):
        raise SystemExit(1)


if __name__ == "__main__":
    asyncio.run(main())
