from fastapi.testclient import TestClient

from seatrace.api import app


def test_booking_page_is_served():
    with TestClient(app) as http:
        page = http.get("/app/")
        script = http.get("/app/app.js")
    assert page.status_code == 200
    assert "Claim my seat" in page.text
    assert script.status_code == 200
    # The page must reuse one key across retries; guard the header name.
    assert "Idempotency-Key" in script.text
