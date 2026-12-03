/*
 * SeatRace booking UI.
 *
 * Design rules this file enforces (see docs/ux-case-study.md):
 *  1. One booking = one Idempotency-Key. The key is saved before the first
 *     request and reused on every retry, so a lost response or a refresh can
 *     never become a second seat.
 *  2. The name is locked while a key is unresolved, because changing it would
 *     turn a harmless retry into a key_reused conflict.
 *  3. Every server outcome maps to one screen with a next step.
 */
(function () {
  "use strict";

  var UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  var RETRY_DELAYS = [1000, 2000, 4000]; // three quiet retries, then ask the user
  var POLL_MS = 4000;
  var EVENT_INFO = {
    title: "Analog Synth Night",
    place: "Campus Center, Room 120",
    start: "20270212T190000",
    end: "20270212T210000",
  };

  var $ = function (id) { return document.getElementById(id); };
  var ui = {
    pill: $("mode-pill"),
    onboarding: $("onboarding"),
    kicker: $("event-kicker"),
    remaining: $("remaining"),
    remainingLabel: $("remaining-label"),
    stockFlag: $("stock-flag"),
    stockText: $("stock-flag-text"),
    strip: $("seat-strip"),
    since: $("since-arrival"),
    form: $("booking-form"),
    input: $("attendee"),
    inputError: $("attendee-error"),
    lockNote: $("attendee-lock"),
    submit: $("submit"),
    status: $("status"),
    result: $("result"),
    timeline: $("timeline"),
    replay: $("replay-details"),
    lab: $("lab"),
    analytics: $("analytics"),
  };

  /* ---------- environment ---------- */

  var params = new URLSearchParams(location.search);
  var liveEvent = params.get("event");
  var isLive = liveEvent !== null;
  var demo = null;
  var api;
  var EVENT;

  if (isLive) {
    EVENT = liveEvent;
    api = liveClient(params.get("api") || "");
  } else {
    EVENT = "demo";
    demo = new window.SeatRaceDemo.DemoServer();
    api = demo.client();
  }
  var uuid = window.SeatRaceDemo.uuid;

  /* ---------- small helpers ---------- */

  // Live mode keeps the pending key and ticket across reloads. The demo server
  // lives in memory and resets on reload, so demo bookings do too.
  var memory = {};
  var persistent = {
    get: function (k) {
      try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; }
    },
    set: function (k, v) {
      try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* private mode */ }
    },
    del: function (k) {
      try { localStorage.removeItem(k); } catch (e) { /* ignore */ }
    },
  };
  var store = isLive ? persistent : {
    get: function (k) { return k in memory ? memory[k] : null; },
    set: function (k, v) { memory[k] = v; },
    del: function (k) { delete memory[k]; },
  };
  var K_PENDING = "seatrace:pending:" + EVENT;
  var K_TICKET = "seatrace:ticket:" + EVENT;
  var K_ONBOARDED = "seatrace:onboarded";

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === "text") node.textContent = attrs[k];
      else if (k === "class") node.className = attrs[k];
      else if (k.indexOf("on") === 0) node.addEventListener(k.slice(2), attrs[k]);
      else node.setAttribute(k, attrs[k]);
    });
    (children || []).forEach(function (c) {
      if (c == null) return;
      node.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
    });
    return node;
  }

  function shortKey(key) { return key.slice(0, 8); }
  function ticketCode(orderId) { return String(orderId).replace(/-/g, "").slice(0, 8).toUpperCase(); }
  function clock() {
    var d = new Date();
    return [d.getHours(), d.getMinutes(), d.getSeconds()]
      .map(function (n) { return String(n).padStart(2, "0"); }).join(":");
  }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function reducedMotion() {
    return window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  /* ---------- analytics hooks ---------- */

  var tracked = [];
  function track(name, props) {
    var entry = { name: name, props: props || {}, at: clock() };
    tracked.push(entry);
    window.seatraceEvents = tracked; // a real build would forward these to an analytics SDK
    if (!ui.analytics || ui.lab.hidden) return;
    var detail = Object.keys(entry.props).map(function (k) { return k + "=" + entry.props[k]; }).join(" ");
    ui.analytics.prepend(el("li", {}, [entry.at + " ", el("b", { text: name }), detail ? " " + detail : ""]));
    while (ui.analytics.children.length > 12) ui.analytics.lastChild.remove();
  }

  /* ---------- live API client ---------- */

  function liveClient(base) {
    function call(method, path, headers, body) {
      var ctrl = "AbortController" in window ? new AbortController() : null;
      var timer = ctrl && setTimeout(function () { ctrl.abort(); }, 10000);
      return fetch(base + path, {
        method: method,
        headers: headers,
        body: body,
        signal: ctrl ? ctrl.signal : undefined,
      }).then(function (res) {
        clearTimeout(timer);
        return res.json().catch(function () { return null; }).then(function (json) {
          return { status: res.status, body: json };
        });
      }, function (err) {
        clearTimeout(timer);
        err.network = true;
        throw err;
      });
    }
    return {
      mode: "live",
      getEvent: function (id) {
        return call("GET", "/events/" + encodeURIComponent(id));
      },
      book: function (id, key, attendee) {
        return call("POST", "/events/" + encodeURIComponent(id) + "/orders",
          { "Content-Type": "application/json", "Idempotency-Key": key },
          JSON.stringify({ attendee: attendee }));
      },
    };
  }

  /* ---------- seat counter ---------- */

  var baseline = null;   // seats left when this page opened
  var lastRemaining = null;
  var mine = false;
  var announced = {};
  var announcer = el("div", { class: "visually-hidden", "aria-live": "polite" });
  document.body.appendChild(announcer);

  function announce(msg) {
    announcer.textContent = "";
    setTimeout(function () { announcer.textContent = msg; }, 60);
  }

  function renderRemaining(n) {
    if (baseline === null || n > baseline) baseline = n;
    if (n !== lastRemaining) {
      ui.remaining.textContent = String(n);
      if (lastRemaining !== null && !reducedMotion()) {
        ui.remaining.classList.remove("tick");
        void ui.remaining.offsetWidth;
        ui.remaining.classList.add("tick");
      }
    }
    ui.remainingLabel.textContent = n === 1 ? "seat left" : "seats left";

    var level = n === 0 ? "out" : n === 1 ? "last" : n <= 5 ? "low" : null;
    ui.stockFlag.hidden = !level;
    if (level) {
      ui.stockFlag.dataset.level = level;
      ui.stockText.textContent = level === "out" ? "Sold out" : level === "last" ? "Last seat" : "Only " + n + " left";
      if (!announced[level] && lastRemaining !== null) {
        announced[level] = true;
        announce(level === "out" ? "The event just sold out." :
          level === "last" ? "One seat left." : "Only " + n + " seats left.");
      }
    }

    var claimed = baseline - n;
    ui.since.textContent = claimed > 0
      ? claimed + (claimed === 1 ? " seat" : " seats") + " claimed since you opened this page" + (mine ? ", including yours." : ".")
      : "";

    renderStrip(n);
    lastRemaining = n;
  }

  function renderStrip(n) {
    var total = Math.max(1, Math.min(baseline, 20));
    var open = baseline === 0 ? 0 : Math.round((n / baseline) * total);
    if (n > 0 && open === 0) open = 1;
    if (ui.strip.children.length !== total) {
      ui.strip.style.setProperty("--seats", total);
      ui.strip.textContent = "";
      for (var i = 0; i < total; i++) ui.strip.appendChild(el("span", { class: "seat" }));
    }
    Array.prototype.forEach.call(ui.strip.children, function (cell, i) {
      cell.classList.toggle("taken", i >= open);
      cell.classList.toggle("mine", mine && i === open);
    });
  }

  var polling = null;
  function refresh() {
    return api.getEvent(EVENT).then(function (res) {
      if (res.status === 200 && res.body) renderRemaining(res.body.remaining);
      else if (res.status === 404 || res.status === 422) showNotFound();
    }, function () { /* keep the last known count; booking handles its own errors */ });
  }
  function startPolling() {
    stopPolling();
    polling = setInterval(function () {
      if (document.visibilityState === "visible") refresh();
    }, POLL_MS);
  }
  function stopPolling() { clearInterval(polling); }

  /* ---------- form state ---------- */

  var busy = false;

  function setBusy(on, label) {
    busy = on;
    ui.submit.setAttribute("aria-busy", on ? "true" : "false");
    ui.submit.setAttribute("aria-disabled", on ? "true" : "false");
    ui.submit.querySelector(".btn-label").textContent = label || (on ? "Claiming your seat…" : "Claim my seat");
  }

  function lockName(on) {
    ui.input.readOnly = on;
    ui.lockNote.hidden = !on;
  }

  function setStatus(text, tone) {
    ui.status.textContent = text || "";
    if (tone) ui.status.dataset.tone = tone; else delete ui.status.dataset.tone;
  }

  function fieldError(msg) {
    ui.inputError.hidden = !msg;
    ui.inputError.textContent = msg || "";
    ui.input.setAttribute("aria-invalid", msg ? "true" : "false");
    if (msg) ui.input.focus();
  }

  /* ---------- race replay timeline ---------- */

  function log(who, text, tone, code) {
    var empty = ui.timeline.querySelector(".timeline-empty");
    if (empty) empty.remove();
    var body = el("div", {}, [el("span", { class: "who", text: who }), " ", text]);
    if (code) body.appendChild(el("span", {}, [" ", el("span", { class: "code", text: code })]));
    ui.timeline.appendChild(el("li", { "data-tone": tone || "" }, [el("time", { text: clock() }), body]));
  }

  /* ---------- booking ---------- */

  function onSubmit(e) {
    e.preventDefault();
    if (busy) return; // double taps are swallowed here; the key covers everything else
    var name = ui.input.value.trim();
    if (!name) {
      fieldError("Enter the name to print on your ticket.");
      track("validation_error", { field: "attendee" });
      return;
    }
    fieldError(null);

    var pending = store.get(K_PENDING);
    if (!pending || pending.attendee !== name) {
      pending = { key: uuid(), attendee: name };
      store.set(K_PENDING, pending); // saved before sending, so a refresh can't lose it
    }
    lockName(true);
    run(pending);
  }

  function run(pending) {
    hideResult();
    setBusy(true);
    track("booking_submitted", { key: shortKey(pending.key) });

    var attempt = 0;
    function tryOnce() {
      log(attempt === 0 ? "You" : "You (retry " + attempt + ")",
        "asked for a seat with booking key", attempt ? "warn" : "", shortKey(pending.key));
      return api.book(EVENT, pending.key, pending.attendee).then(function (res) {
        if (res.status >= 500) throw Object.assign(new Error("server " + res.status), { network: true, status: res.status });
        return finish(res, pending, attempt);
      }, function (err) { throw err; }).catch(function (err) {
        if (!err || !err.network) throw err;
        log("Network", err.status ? "server error " + err.status : "no response reached your phone", "bad");
        track("request_failed", { attempt: attempt + 1 });
        if (attempt >= RETRY_DELAYS.length) return gaveUp(pending);
        var delay = RETRY_DELAYS[attempt];
        attempt += 1;
        return countdown(delay).then(tryOnce);
      });
    }
    return tryOnce().catch(function (err) {
      setBusy(false);
      showError("Something unexpected happened", String(err && err.message || err), [retryButton(pending)]);
    }).then(syncLab);
  }

  function countdown(ms) {
    track("retry_scheduled", { in_ms: ms });
    var steps = Math.ceil(ms / 1000);
    var chain = Promise.resolve();
    for (var s = steps; s > 0; s--) {
      (function (left) {
        chain = chain.then(function () {
          setBusy(true, "Reconnecting…");
          setStatus("Connection dropped. Sending the same request again in " + left + "s. You won't be booked twice.", "warn");
          return sleep(1000);
        });
      })(s);
    }
    return chain.then(function () { setStatus(""); });
  }

  function finish(res, pending, attempt) {
    setBusy(false);
    setStatus("");
    var code = res.body && res.body.detail && res.body.detail.code;

    if (res.status === 201 || res.status === 200) {
      var replayed = res.status === 200;
      log("Server", replayed ? "already had this key, so it returned your original ticket" : "booked a new seat",
        "good", replayed ? "200 replay" : "201 created");
      store.del(K_PENDING);
      var ticket = { orderId: res.body.order_id, attendee: pending.attendee, replayed: replayed, retried: attempt > 0 };
      store.set(K_TICKET, ticket);
      mine = true;
      track("booking_succeeded", { status: res.status, attempts: attempt + 1 });
      showTicket(ticket, true);
      return refresh();
    }

    if (res.status === 409 && code === "sold_out") {
      log("Server", "every seat was taken before your request arrived", "bad", "409 sold_out");
      store.del(K_PENDING);
      lockName(false);
      track("booking_sold_out", { attempts: attempt + 1 });
      showSoldOut();
      return refresh();
    }

    if (res.status === 409 && code === "key_reused") {
      log("Server", "this booking key already belongs to a different name", "bad", "409 key_reused");
      store.del(K_PENDING);
      lockName(false);
      track("booking_key_reused");
      showError("This booking was already made under another name",
        "Someone used the same booking link in another tab or on another device. Your name was not added to it. Start a fresh booking to try for your own seat.",
        [el("button", { type: "button", class: "btn btn-primary", text: "Start a fresh booking", onclick: startOver })]);
      return;
    }

    if (res.status === 404) {
      log("Server", "doesn't know this event", "bad", "404");
      store.del(K_PENDING);
      return showNotFound();
    }

    if (res.status === 422) {
      log("Server", "rejected the form", "bad", "422");
      lockName(false);
      store.del(K_PENDING);
      fieldError("That name can't be used. Use 1 to 128 characters.");
      return;
    }

    log("Server", "answered with an unexpected status", "bad", String(res.status));
    showError("Something went wrong on our side", "Status " + res.status + ". Your request was saved on this device; trying again is safe.", [retryButton(pending)]);
  }

  function gaveUp(pending) {
    setBusy(false);
    setStatus("");
    track("booking_gave_up");
    showError("We couldn't reach the server",
      "Your request may or may not have arrived. Try again sends the exact same request, so if it did go through you'll get that seat back, not a second one.",
      [
        retryButton(pending),
        el("button", {
          type: "button", class: "btn btn-quiet",
          text: "Use a different name instead",
          onclick: function () { track("gave_up_new_name"); startOver(); },
        }),
        el("p", { class: "hint", text: "If your first request did arrive, that seat stays held under “" + pending.attendee + "”." }),
      ]);
  }

  function retryButton(pending) {
    return el("button", {
      type: "button", class: "btn btn-primary", text: "Try again",
      onclick: function () { track("manual_retry"); run(pending); },
    });
  }

  function startOver() {
    store.del(K_PENDING);
    store.del(K_TICKET);
    mine = false;
    lockName(false);
    hideResult();
    $("booking-title").textContent = "Claim your seat";
    ui.form.hidden = false;
    ui.input.value = "";
    ui.input.focus();
    if (lastRemaining !== null) renderRemaining(lastRemaining);
  }

  /* ---------- results ---------- */

  function hideResult() {
    ui.result.hidden = true;
    ui.result.textContent = "";
  }

  function showResult(kind, children) {
    ui.result.textContent = "";
    ui.result.dataset.kind = kind;
    children.forEach(function (c) { if (c) ui.result.appendChild(c); });
    ui.result.hidden = false;
    var heading = ui.result.querySelector("h3");
    if (heading) {
      heading.setAttribute("tabindex", "-1");
      heading.focus({ preventScroll: false });
    }
  }

  function showTicket(t, fresh) {
    ui.form.hidden = true;
    $("booking-title").textContent = "Your seat";
    var code = ticketCode(t.orderId);
    var note = null;
    if (t.replayed && t.retried) {
      note = el("p", { class: "recovered-note", text: "Your connection dropped after the server saved your seat. We asked again with the same booking key and got your original ticket back. You're booked once, not twice." });
    } else if (t.replayed) {
      note = el("p", { class: "recovered-note", text: "You'd already claimed this seat, so here's the same ticket again. No second seat was taken." });
    }
    var copyBtn = el("button", {
      type: "button", class: "btn btn-secondary", text: "Copy ticket code",
      onclick: function () {
        var done = function () { copyBtn.textContent = "Copied"; announce("Ticket code copied."); track("ticket_code_copied"); };
        if (navigator.clipboard) navigator.clipboard.writeText(code).then(done, function () { copyBtn.textContent = code; });
        else copyBtn.textContent = code;
      },
    });
    showResult("ticket", [
      el("div", { class: "ticket" }, [
        el("div", { class: "ticket-head" }, [
          el("h3", { text: fresh ? "You're in." : "Your ticket" }),
          el("span", { class: "ticket-badge", text: "Admit one" }),
        ]),
        el("p", { class: "ticket-name", text: t.attendee }),
        el("p", { class: "ticket-meta", text: EVENT_INFO.title + " · Fri, Feb 12 · 7:00 PM · " + EVENT_INFO.place }),
        el("p", { class: "ticket-code" }, [el("small", { text: "Show this code at the door" }), code]),
      ]),
      note,
      el("div", { class: "result-actions" }, [
        copyBtn,
        el("button", { type: "button", class: "btn btn-secondary", text: "Add to calendar", onclick: function () { downloadIcs(t, code); } }),
        el("button", { type: "button", class: "btn btn-quiet", text: "Book for someone else", onclick: function () { track("book_another"); startOver(); } }),
      ]),
    ]);
  }

  function showSoldOut() {
    showResult("soldout", [
      el("h3", { text: "Sold out. Someone got the last seat first." }),
      el("p", { text: "No seat is being held under your name, and there's nothing you need to cancel." }),
      el("div", { class: "result-actions" }, [
        el("button", { type: "button", class: "btn btn-secondary", text: "Check the count again", onclick: function () { track("soldout_recheck"); refresh(); } }),
        demo ? el("button", { type: "button", class: "btn btn-quiet", text: "Reset the demo", onclick: resetDemo }) : null,
      ]),
    ]);
  }

  function showNotFound() {
    stopPolling();
    ui.form.hidden = true;
    ui.remaining.textContent = "–";
    showResult("error", [
      el("h3", { text: "We can't find this event" }),
      el("p", { text: "The link may be mistyped or the event was removed. Check the link you were sent." }),
    ]);
  }

  function showError(title, text, actions) {
    showResult("error", [
      el("h3", { text: title }),
      el("p", { text: text }),
      el("div", { class: "result-actions" }, actions || []),
    ]);
  }

  function downloadIcs(t, code) {
    var esc = function (s) { return String(s).replace(/([,;\\])/g, "\\$1"); };
    var stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
    var ics = [
      "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//SeatRace//EN", "BEGIN:VEVENT",
      "UID:" + t.orderId + "@seatrace", "DTSTAMP:" + stamp,
      "DTSTART:" + EVENT_INFO.start, "DTEND:" + EVENT_INFO.end,
      "SUMMARY:" + esc(EVENT_INFO.title), "LOCATION:" + esc(EVENT_INFO.place),
      "DESCRIPTION:" + esc("Ticket " + code + " for " + t.attendee),
      "END:VEVENT", "END:VCALENDAR", "",
    ].join("\r\n");
    var url = URL.createObjectURL(new Blob([ics], { type: "text/calendar" }));
    var a = el("a", { href: url, download: "seatrace-ticket.ics" });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    track("calendar_added");
  }

  /* ---------- demo lab ---------- */

  function syncLab() {
    if (!demo) return;
    $("lab-lose").setAttribute("aria-pressed", String(demo.loseNext));
    $("lab-offline").setAttribute("aria-pressed", String(demo.offline));
  }

  function resetDemo() {
    demo.reset();
    store.del(K_PENDING);
    store.del(K_TICKET);
    baseline = null;
    lastRemaining = null;
    announced = {};
    mine = false;
    ui.timeline.textContent = "";
    ui.timeline.appendChild(el("li", { class: "timeline-empty", text: "Nothing yet. Claim a seat and every request shows up here." }));
    startOver();
    syncLab();
    track("lab_reset");
    refresh();
  }

  function setupLab() {
    ui.lab.hidden = false;
    $("lab-lose").addEventListener("click", function () {
      demo.loseNext = !demo.loseNext;
      if (demo.loseNext) ui.replay.open = true;
      syncLab();
      track("lab_toggle", { lose_next_response: demo.loseNext });
    });
    $("lab-offline").addEventListener("click", function () {
      demo.offline = !demo.offline;
      syncLab();
      track("lab_toggle", { offline: demo.offline });
    });
    $("lab-rush").addEventListener("click", function () { demo.rush(30); track("lab_rush", { rivals: 30 }); });
    $("lab-last").addEventListener("click", function () { demo.leaveOne(); refresh(); track("lab_last_seat"); });
    $("lab-steal").addEventListener("click", function () {
      demo.stealNext = true;
      ui.replay.open = true;
      track("lab_key_stolen");
    });
    $("lab-reset").addEventListener("click", resetDemo);
  }

  /* ---------- boot ---------- */

  function boot() {
    ui.pill.textContent = isLive ? "Live" : "Demo";
    ui.pill.appendChild(el("span", { class: "pill-long", text: isLive ? " · API connected" : " · simulated server" }));
    ui.pill.dataset.mode = isLive ? "live" : "demo";
    ui.pill.title = isLive
      ? "Talking to the SeatRace API on this server."
      : "No server needed. Add ?event=<uuid> to the URL to book against a running API.";
    if (isLive) ui.kicker.textContent = "Live event · " + EVENT.slice(0, 8);
    if (demo) setupLab();

    if (!persistent.get(K_ONBOARDED)) ui.onboarding.hidden = false;
    $("onboarding-dismiss").addEventListener("click", function () {
      ui.onboarding.hidden = true;
      persistent.set(K_ONBOARDED, true);
      track("onboarding_dismissed");
      ui.input.focus();
    });

    ui.form.addEventListener("submit", onSubmit);
    ui.input.addEventListener("input", function () { if (ui.input.getAttribute("aria-invalid") === "true") fieldError(null); });

    track("page_viewed", { mode: isLive ? "live" : "demo" });

    if (isLive && !UUID_RE.test(EVENT)) { showNotFound(); return; }

    var ticket = store.get(K_TICKET);
    var pending = store.get(K_PENDING);
    if (ticket) {
      mine = true;
      showTicket(ticket, false);
    } else if (pending) {
      // The page closed mid-request. Offer to finish with the same key.
      ui.input.value = pending.attendee;
      lockName(true);
      showResult("pending", [
        el("h3", { text: "You have a booking we haven't confirmed yet" }),
        el("p", { text: "Your last request for “" + pending.attendee + "” didn't get an answer before the page closed. Finishing it is safe: it uses the same booking key." }),
        el("div", { class: "result-actions" }, [
          el("button", { type: "button", class: "btn btn-primary", text: "Finish my booking", onclick: function () { track("pending_resumed"); run(pending); } }),
          el("button", { type: "button", class: "btn btn-quiet", text: "Start over", onclick: startOver }),
        ]),
      ]);
    }

    refresh().then(startPolling);
  }

  boot();
})();
