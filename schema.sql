CREATE TABLE IF NOT EXISTS events (
    id uuid PRIMARY KEY,
    remaining integer NOT NULL CHECK (remaining >= 0)
);

CREATE TABLE IF NOT EXISTS orders (
    id uuid PRIMARY KEY,
    event_id uuid NOT NULL REFERENCES events(id),
    request_key text NOT NULL,
    attendee text NOT NULL,
    UNIQUE (event_id, request_key)
);
