/*
 * In-browser stand-in for the SeatRace API, so the UI can be clicked through
 * on GitHub Pages without Docker. It follows the same contract as
 * seatrace/api.py (see the README's "Booking contract" table):
 *   GET  /events/{id}         -> 200 {remaining} | 404 event_not_found
 *   POST /events/{id}/orders  -> 201 new | 200 replay | 409 sold_out | 409 key_reused
 * The lab switches add the failures a real phone sees: lost responses,
 * no connection, and rivals booking at the same time.
 */
(function () {
  "use strict";

  function uuid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, function (c) {
      var r = (Math.random() * 16) | 0;
      return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
    });
  }

  function wait(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  function NetworkError(message) {
    var err = new TypeError(message || "Failed to fetch");
    err.network = true;
    return err;
  }

  var START_SEATS = 17;

  function DemoServer() {
    this.timers = [];
    this.reset();
  }

  DemoServer.prototype.reset = function () {
    this.timers.forEach(clearTimeout);
    this.timers = [];
    this.remaining = START_SEATS;
    this.orders = new Map();
    this.loseNext = false;
    this.offline = false;
    this.stealNext = false;
    this.scheduleAmbient();
  };

  DemoServer.prototype.latency = function () {
    return 350 + Math.random() * 450;
  };

  // Mirrors the order of checks in seatrace/api.py.
  DemoServer.prototype.handleOrder = function (key, attendee) {
    if (this.stealNext && !this.orders.has(key)) {
      this.stealNext = false;
      this.orders.set(key, { id: uuid(), attendee: "\u0000someone-else" });
    }
    var existing = this.orders.get(key);
    if (existing) {
      if (existing.attendee !== attendee) {
        return { status: 409, body: { detail: { code: "key_reused" } } };
      }
      return { status: 200, body: { order_id: existing.id } };
    }
    if (this.remaining <= 0) {
      return { status: 409, body: { detail: { code: "sold_out" } } };
    }
    this.remaining -= 1;
    var id = uuid();
    this.orders.set(key, { id: id, attendee: attendee });
    return { status: 201, body: { order_id: id } };
  };

  DemoServer.prototype.rivalBooks = function () {
    if (this.remaining > 0) this.handleOrder("rival-" + uuid(), "rival");
  };

  // Background traffic: someone books every few seconds, but never the last
  // three seats on their own, so a visitor always gets a chance to try.
  DemoServer.prototype.scheduleAmbient = function () {
    var self = this;
    var t = setTimeout(function () {
      if (self.remaining > 3 && Math.random() < 0.45) self.rivalBooks();
      self.scheduleAmbient();
    }, 5000 + Math.random() * 4000);
    this.timers.push(t);
  };

  DemoServer.prototype.rush = function (count) {
    var self = this;
    for (var i = 0; i < count; i++) {
      this.timers.push(setTimeout(function () { self.rivalBooks(); }, 300 + Math.random() * 9000));
    }
  };

  DemoServer.prototype.leaveOne = function () {
    this.remaining = Math.min(this.remaining, 1);
  };

  // Client-facing API, same shape as the live fetch client in app.js.
  DemoServer.prototype.client = function () {
    var self = this;
    return {
      mode: "demo",
      getEvent: function () {
        return wait(self.latency() / 2).then(function () {
          if (self.offline) throw NetworkError();
          return { status: 200, body: { remaining: self.remaining } };
        });
      },
      book: function (_eventId, key, attendee) {
        return wait(self.latency()).then(function () {
          if (self.offline) throw NetworkError();
          var result = self.handleOrder(key, attendee);
          if (self.loseNext) {
            // The server committed. The phone never hears about it.
            self.loseNext = false;
            throw NetworkError("Response lost");
          }
          return result;
        });
      },
    };
  };

  window.SeatRaceDemo = { DemoServer: DemoServer, uuid: uuid };
})();
