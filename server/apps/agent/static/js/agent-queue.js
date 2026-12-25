/*
 * Offline queue and live totals for the polling-unit agent pages.
 *
 * Framework-free and build-free on purpose: this has to run in the browser of
 * a low-end Android phone, and the first time it runs may be the day the
 * network does not.
 *
 * What it does
 * ------------
 * 1. Intercepts a form marked `data-agent-form`, builds its multipart payload
 *    (photos included, as Blobs), and writes it to IndexedDB before trying the
 *    network. Closing the tab therefore does not lose an agent's figures.
 * 2. Tries to send immediately. A network error, a 5xx, a 408 or a 429 leaves
 *    the item queued and says so. A 2xx removes it and says "Sent". A 4xx, or a
 *    JSON answer with `permanent: true`, marks it failed and stops retrying it.
 * 3. Retries everything pending every 30 seconds while the page is open, and
 *    as soon as the browser reports that it is back online.
 *
 * Why retrying is safe
 * --------------------
 * `submit_result` upserts on (election, polling unit), result photo paths are
 * content-addressed, and an incident carries a browser-minted `client_ref`
 * whose unique index makes a duplicate insert a no-op. Sending the same item
 * twice cannot make a second result or a second report.
 */
(function () {
  "use strict";

  var DB_NAME = "collation-agent-queue";
  var STORE = "items";
  var DB_VERSION = 1;
  var RETRY_MS = 30000;

  // A FormData object is not reliably structured-cloneable in every browser,
  // so the queue stores its entries as `[name, value]` pairs. Strings and
  // Blobs/Files are both cloneable; the readers below rebuild a FormData from
  // the pairs at send time.
  var idbUsable = true;

  // ---------------------------------------------------------------------
  // IndexedDB, wrapped so a browser without it still gets a working form.
  // ---------------------------------------------------------------------

  function openDb() {
    return new Promise(function (resolve, reject) {
      if (!window.indexedDB) {
        reject(new Error("IndexedDB is not available"));
        return;
      }
      var request = window.indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = function () {
        var db = request.result;
        if (!db.objectStoreNames.contains(STORE)) {
          db.createObjectStore(STORE, { keyPath: "id" });
        }
      };
      request.onsuccess = function () { resolve(request.result); };
      request.onerror = function () { reject(request.error); };
    });
  }

  function idbGetAll() {
    return openDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var transaction = db.transaction(STORE, "readonly");
        var request = transaction.objectStore(STORE).getAll();
        request.onsuccess = function () { resolve(request.result || []); };
        request.onerror = function () { reject(request.error); };
      });
    });
  }

  function idbGet(id) {
    return openDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var transaction = db.transaction(STORE, "readonly");
        var request = transaction.objectStore(STORE).get(id);
        request.onsuccess = function () { resolve(request.result || null); };
        request.onerror = function () { reject(request.error); };
      });
    });
  }

  function idbPut(item) {
    return openDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var transaction = db.transaction(STORE, "readwrite");
        transaction.objectStore(STORE).put(item);
        transaction.oncomplete = function () { resolve(); };
        transaction.onerror = function () { reject(transaction.error); };
        transaction.onabort = function () { reject(transaction.error || new Error("queue write aborted")); };
      });
    });
  }

  function idbDelete(id) {
    return openDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var transaction = db.transaction(STORE, "readwrite");
        transaction.objectStore(STORE).delete(id);
        transaction.oncomplete = function () { resolve(); };
        transaction.onerror = function () { reject(transaction.error); };
      });
    });
  }

  // ---------------------------------------------------------------------
  // Small utilities
  // ---------------------------------------------------------------------

  function uuid() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      return window.crypto.randomUUID();
    }
    var bytes = new Uint8Array(16);
    if (window.crypto && window.crypto.getRandomValues) {
      window.crypto.getRandomValues(bytes);
    } else {
      for (var i = 0; i < 16; i += 1) bytes[i] = Math.floor(Math.random() * 256);
    }
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    var hex = Array.prototype.map.call(bytes, function (b) {
      return b.toString(16).padStart(2, "0");
    }).join("");
    return hex.slice(0, 8) + "-" + hex.slice(8, 12) + "-" + hex.slice(12, 16) +
      "-" + hex.slice(16, 20) + "-" + hex.slice(20);
  }

  function csrfToken(form) {
    var input = form.querySelector('input[name="csrfmiddlewaretoken"]');
    if (input && input.value) return input.value;
    var match = document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/);
    return match ? decodeURIComponent(match[1]) : "";
  }

  function entriesFromFormData(data) {
    var entries = [];
    data.forEach(function (value, name) {
      // An untouched file input produces an empty File. Sending it would give
      // the server a file with no name; leave it out instead.
      if (typeof value !== "string" && value.size === 0 && value.name === "") return;
      entries.push([name, value]);
    });
    return entries;
  }

  function serializeForm(form, FormDataImpl) {
    var Ctor = FormDataImpl || FormData;
    return entriesFromFormData(new Ctor(form));
  }

  function formToFormData(entries, FormDataImpl) {
    var Ctor = FormDataImpl || FormData;
    var data = new Ctor();
    entries.forEach(function (pair) {
      data.append(pair[0], pair[1]);
    });
    return data;
  }

  function kindLabel(item) {
    return item.kind === "incident" ? "Incident report" : "Result figures";
  }

  function relativeTime(timestamp) {
    var seconds = Math.max(1, Math.round((Date.now() - timestamp) / 1000));
    if (seconds < 60) return "just now";
    var minutes = Math.round(seconds / 60);
    if (minutes < 60) return minutes + " min ago";
    var hours = Math.round(minutes / 60);
    return hours + " h ago";
  }

  // ---------------------------------------------------------------------
  // Sending one item
  // ---------------------------------------------------------------------

  var SIGNED_OUT = "Your sign-in may have ended. Reload the page, sign in again, and resend.";

  // 5xx, 408 and 429 are the "try again later" family.
  function isRetryableStatus(status) {
    return status >= 500 || status === 408 || status === 429;
  }

  // Turn one HTTP response into the queue's verdict: "sent", "queued"
  // (retry later) or "failed" (stop retrying and tell the agent).
  function classifyResponse(status, data, meta) {
    meta = meta || {};
    var ok = typeof meta.ok === "boolean" ? meta.ok : (status >= 200 && status < 300);
    var redirected = Boolean(meta.redirected);

    if (ok && data && data.ok) {
      return { outcome: "sent", data: data };
    }

    if (data && data.ok === false) {
      return {
        outcome: data.permanent ? "failed" : "queued",
        error: data.error || "The server did not accept this."
      };
    }

    // login_required answers a signed-out POST with a redirect to the login
    // page. The fetch follows it and gets a 200 HTML page; that is not a
    // confirmation, and retrying it would loop forever.
    if (redirected) {
      return { outcome: "failed", error: SIGNED_OUT };
    }

    if (isRetryableStatus(status)) {
      return { outcome: "queued" };
    }

    if (status >= 400 && status < 500) {
      return {
        outcome: "failed",
        error: status === 401 || status === 403
          ? SIGNED_OUT
          : "The server did not accept this. Go back and check it."
      };
    }

    // A 2xx without the JSON this endpoint always sends is not a
    // confirmation we can trust.
    return { outcome: "failed", error: SIGNED_OUT };
  }

  function sendItem(item, deps) {
    deps = deps || {};
    var fetchImpl = deps.fetch || fetch;
    var makeBody = deps.makeBody || formToFormData;
    return fetchImpl(item.url, {
      method: "POST",
      body: makeBody(item.entries),
      credentials: "same-origin",
      headers: {
        // The server uses this to answer with JSON rather than a page.
        "X-Requested-With": "XMLHttpRequest",
        "X-CSRFToken": item.csrf || ""
      }
    }).then(function (response) {
      return response.json().catch(function () { return null; }).then(function (data) {
        return classifyResponse(response.status, data, {
          ok: response.ok,
          redirected: response.redirected
        });
      });
    });
  }

  // ---------------------------------------------------------------------
  // The result form's live arithmetic
  // ---------------------------------------------------------------------

  function wireTotals(form) {
    var validOut = form.querySelector("[data-valid-output]");
    var totalOut = form.querySelector("[data-total-output]");
    if (!validOut || !totalOut) return;

    var accredited = form.querySelector('input[name="accredited"]');
    var rejected = form.querySelector('input[name="rejected"]');
    var partyInputs = Array.prototype.slice.call(
      form.querySelectorAll("[data-party-vote]")
    );
    var warning = form.querySelector("[data-overvote-warning]");

    function wholeNumber(input) {
      if (!input) return 0;
      var value = parseInt(String(input.value || "0").trim(), 10);
      return Number.isFinite(value) && value >= 0 ? value : 0;
    }

    function update() {
      var valid = partyInputs.reduce(function (sum, input) {
        return sum + wholeNumber(input);
      }, 0);
      var total = valid + wholeNumber(rejected);

      validOut.textContent = String(valid);
      totalOut.textContent = String(total);

      if (warning) {
        var accreditedValue = accredited && String(accredited.value).trim() !== ""
          ? parseInt(accredited.value, 10)
          : NaN;
        warning.hidden = !(Number.isFinite(accreditedValue) && total > accreditedValue);
      }
    }

    partyInputs.concat([accredited, rejected]).forEach(function (input) {
      if (input) input.addEventListener("input", update);
    });
    update();
  }

  // ---------------------------------------------------------------------
  // The outcome banner on an entry form
  // ---------------------------------------------------------------------

  var outcomeTimer = null;

  function showOutcome(text, state, options) {
    var banner = document.querySelector("[data-agent-outcome]");
    if (!banner) return;

    options = options || {};
    if (outcomeTimer) clearTimeout(outcomeTimer);

    banner.textContent = text;
    banner.className = "agent-outcome is-" + state;
    banner.hidden = false;

    if (options.discardId) {
      var discard = document.createElement("button");
      discard.type = "button";
      discard.className = "outcome-action";
      discard.textContent = "Discard";
      discard.addEventListener("click", function () {
        idbDelete(options.discardId).then(refreshQueue).then(function () {
          if (options.onDiscard) options.onDiscard();
          banner.hidden = true;
        });
      });
      banner.appendChild(discard);
    }

    // A failure must stay on screen until the agent does something about it.
    if (state !== "failed") {
      outcomeTimer = setTimeout(function () { banner.hidden = true; }, 10000);
    }
  }

  // ---------------------------------------------------------------------
  // Queue sync
  // ---------------------------------------------------------------------

  var syncPromise = null;

  // The server's answer for items it accepted this page-session. Kept only
  // long enough for the form that enqueued one to read the photo count; a 2xx
  // means the item itself is gone from the queue.
  var sentOutcomes = {};

  function photoNote(data) {
    if (!data || !data.photosFailed) return "";
    return " " + data.photosFailed + " photo" + (data.photosFailed === 1 ? "" : "s") +
      " could not be uploaded — send the form again to retry " +
      (data.photosFailed === 1 ? "it" : "them") + ".";
  }

  function syncQueue() {
    if (syncPromise) return syncPromise;
    syncPromise = doSync().catch(function () {
      return undefined;
    }).then(function (result) {
      syncPromise = null;
      return result;
    });
    return syncPromise;
  }

  // The incident's id is minted once, here, and travels with the queued
  // item. A retry then lands on the same row instead of filing the report
  // twice.
  function ensureClientRef(form, mint) {
    var clientRef = form.querySelector('input[name="client_ref"]');
    if (form.dataset.kind === "incident" && clientRef && !clientRef.value) {
      clientRef.value = (mint || uuid)();
    }
    return clientRef;
  }

  function buildItem(form, deps) {
    deps = deps || {};
    var mint = deps.uuid || uuid;
    var now = deps.now || Date.now;
    var location = deps.location ||
      (typeof window !== "undefined" && window.location) || {};
    var clientRef = ensureClientRef(form, mint);
    var item = {
      id: mint(),
      kind: form.dataset.kind || "result",
      url: form.getAttribute("action") || location.href,
      entries: (deps.serializeForm || serializeForm)(form),
      csrf: (deps.csrfToken || csrfToken)(form),
      created_at: now(),
      attempts: 0,
      state: "pending",
      formUrl: location.pathname
    };
    return { item: item, clientRef: clientRef };
  }

  // Send the pending items in creation order. The first item that cannot
  // reach the network stops the round: the next items would fail the same way
  // and only delay the retry. Accepts an injectable backend and sender so the
  // queue semantics can be tested without a browser.
  function processQueue(items, backend, deps) {
    deps = deps || {};
    var send = deps.send || sendItem;
    var now = deps.now || Date.now;
    var onSent = deps.onSent || function () {};

    var pending = items
      .filter(function (item) { return item.state !== "failed"; })
      .sort(function (a, b) { return a.created_at - b.created_at; });

    var chain = Promise.resolve();
    var sent = 0;

    pending.forEach(function (item) {
      chain = chain.then(function () {
        if (sent === -1) return;
        return send(item).catch(function () {
          return { outcome: "queued" };
        }).then(function (result) {
          item.attempts = (item.attempts || 0) + 1;
          item.lastAttemptAt = now();

          if (result.outcome === "sent") {
            sent += 1;
            onSent(item.id, result.data || {});
            return backend.delete(item.id);
          }

          if (result.outcome === "failed") {
            item.state = "failed";
            item.error = result.error || "The server did not accept this.";
            return backend.put(item);
          }

          item.state = "pending";
          sent = -1;
          return backend.put(item);
        });
      });
    });

    return chain;
  }

  function doSync() {
    return idbGetAll().then(function (items) {
      return processQueue(items, { put: idbPut, delete: idbDelete }, {
        onSent: function (id, data) { sentOutcomes[id] = data; }
      });
    }).then(function () {
      return refreshQueue();
    });
  }

  // ---------------------------------------------------------------------
  // Queue panel rendering
  // ---------------------------------------------------------------------

  function refreshQueue() {
    return idbGetAll().then(function (items) {
      items.sort(function (a, b) { return a.created_at - b.created_at; });
      var panels = document.querySelectorAll("[data-agent-queue]");

      Array.prototype.forEach.call(panels, function (panel) {
        panel.hidden = false;

        var count = panel.querySelector("[data-queue-count]");
        if (count) {
          count.textContent = items.length === 0
            ? "Nothing waiting to send"
            : items.length + " item" + (items.length === 1 ? "" : "s") + " on this phone";
        }

        var list = panel.querySelector("[data-queue-list]");
        if (!list) return;
        list.textContent = "";

        items.forEach(function (item) {
          var row = document.createElement("li");
          row.className = "queue-item" + (item.state === "failed" ? " failed" : "");

          var state = document.createElement("p");
          state.className = "queue-state";
          if (item.state === "failed") {
            state.textContent = kindLabel(item) + " was not accepted";
          } else if (item.attempts) {
            state.textContent = kindLabel(item) + " — still waiting to send (tried " +
              item.attempts + " time" + (item.attempts === 1 ? "" : "s") + ")";
          } else {
            state.textContent = kindLabel(item) + " — waiting to send";
          }
          row.appendChild(state);

          if (item.state === "failed" && item.error) {
            var error = document.createElement("p");
            error.className = "queue-error";
            error.textContent = item.error;
            row.appendChild(error);
          }

          var when = document.createElement("p");
          when.className = "small muted";
          when.textContent = "Saved " + relativeTime(item.created_at);
          row.appendChild(when);

          var actions = document.createElement("div");
          actions.className = "queue-actions";

          if (item.state === "failed") {
            if (item.formUrl) {
              var open = document.createElement("a");
              open.className = "button secondary";
              open.href = item.formUrl;
              open.textContent = "Open the form";
              actions.appendChild(open);
            }
            var discard = document.createElement("button");
            discard.type = "button";
            discard.className = "button danger";
            discard.textContent = "Discard";
            discard.addEventListener("click", function () {
              idbDelete(item.id).then(refreshQueue);
            });
            actions.appendChild(discard);
          } else {
            var now = document.createElement("button");
            now.type = "button";
            now.className = "button secondary";
            now.textContent = syncPromise ? "Sending…" : "Try now";
            now.disabled = Boolean(syncPromise);
            now.addEventListener("click", function () {
              syncQueue().then(refreshQueue);
            });
            actions.appendChild(now);
          }

          row.appendChild(actions);
          list.appendChild(row);
        });
      });
    }).catch(function () {
      // No IndexedDB: leave the panel hidden rather than promise a queue that
      // does not exist. The form itself still works and sends directly.
      idbUsable = false;
    });
  }

  // ---------------------------------------------------------------------
  // Form interception
  // ---------------------------------------------------------------------

  function handleSubmit(event) {
    var form = event.currentTarget;

    if (form.dataset.busy === "1") {
      event.preventDefault();
      return;
    }
    if (typeof form.checkValidity === "function" && !form.checkValidity()) {
      // Let the browser show its own message on the required field.
      form.reportValidity();
      event.preventDefault();
      return;
    }

    event.preventDefault();

    // The incident's client_ref is minted inside buildItem and travels with
    // the queued item, so retries land on the same row.
    var built = buildItem(form);
    var clientRef = built.clientRef;
    var item = built.item;

    var button = form.querySelector("[data-submit-button]");
    form.dataset.busy = "1";
    if (button) {
      button.disabled = true;
      button.dataset.originalText = button.textContent;
      button.textContent = "Saving on this phone…";
    }
    showOutcome("Saving on this phone…", "pending");

    idbPut(item).then(function () {
      return refreshQueue()
        .then(syncQueue)
        .then(function () { return idbGet(item.id); })
        .then(function (remaining) {
          // If a retry round was already running when this item was queued, it
          // was not in that round. One more round sends it now rather than
          // leaving the agent to wait for the 30-second timer.
          if (remaining && remaining.state !== "failed") {
            return syncQueue().then(function () { return idbGet(item.id); });
          }
          return remaining;
        });
    }, function () {
      // The phone cannot keep a queue (private mode, storage full). Do not lose
      // the figures: send directly and say what happened. The server is
      // idempotent, so tapping twice is safe.
      idbUsable = false;
      return sendItem(item).then(function (result) {
        if (result.outcome === "sent") return { direct: "sent", data: result.data };
        if (result.outcome === "failed") return { direct: "failed", error: result.error };
        return { direct: "queued" };
      }).catch(function () {
        return { direct: "queued" };
      });
    }).then(function (outcome) {
      if (outcome && outcome.direct === "sent") {
        showOutcome("Sent." + photoNote(outcome.data), "sent");
        if (clientRef) clientRef.value = "";
      } else if (outcome && outcome.direct === "failed") {
        showOutcome(outcome.error || "The server did not accept this.", "failed");
      } else if (outcome && outcome.direct === "queued") {
        showOutcome("Saved on this phone — waiting for signal", "queued");
      } else if (!outcome) {
        var sentData = sentOutcomes[item.id];
        delete sentOutcomes[item.id];
        showOutcome("Sent." + photoNote(sentData), "sent");
        if (clientRef) clientRef.value = "";
      } else if (outcome.state === "failed") {
        showOutcome(outcome.error || "The server did not accept this.", "failed", {
          discardId: item.id
        });
      } else {
        showOutcome("Saved on this phone — waiting for signal", "queued");
      }
    }).catch(function () {
      showOutcome("Saved on this phone — waiting for signal", "queued");
    }).then(function () {
      form.dataset.busy = "0";
      if (button) {
        button.disabled = false;
        if (button.dataset.originalText) button.textContent = button.dataset.originalText;
      }
      refreshQueue();
    });
  }

  // ---------------------------------------------------------------------
  // Start
  // ---------------------------------------------------------------------

  function init() {
    Array.prototype.forEach.call(
      document.querySelectorAll("[data-agent-form]"),
      function (form) {
        form.addEventListener("submit", handleSubmit);
        wireTotals(form);
      }
    );

    refreshQueue();
    syncQueue();

    window.setInterval(syncQueue, RETRY_MS);
    window.addEventListener("online", syncQueue);
    document.addEventListener("visibilitychange", function () {
      if (document.visibilityState === "visible") syncQueue();
    });
  }

  // Under Node's test runner expose the pure helpers and the queue machinery
  // without touching the DOM. In a browser this block does nothing and the
  // script starts exactly as before.
  if (typeof module !== "undefined" && module.exports) {
    module.exports = {
      RETRY_MS: RETRY_MS,
      SIGNED_OUT: SIGNED_OUT,
      isRetryableStatus: isRetryableStatus,
      classifyResponse: classifyResponse,
      sendItem: sendItem,
      entriesFromFormData: entriesFromFormData,
      serializeForm: serializeForm,
      formToFormData: formToFormData,
      ensureClientRef: ensureClientRef,
      buildItem: buildItem,
      processQueue: processQueue,
      kindLabel: kindLabel,
      relativeTime: relativeTime
    };
    return;
  }

  if (typeof document === "undefined") return;

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
