/*
 * Tests for the agent offline queue (agent-queue.js).
 *
 * Run with: node --test server/apps/agent/static/js/agent-queue.test.mjs
 *
 * The browser IIFE exports its pure helpers and queue machinery through
 * module.exports when loaded under Node, so these tests exercise the real
 * code without a DOM or IndexedDB.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const queue = require("./agent-queue.js");

// ---------------------------------------------------------------------
// Response classification: retry vs stop vs sent
// ---------------------------------------------------------------------

test("isRetryableStatus: 5xx, 408 and 429 retry; other 4xx and 2xx do not", () => {
  for (const status of [500, 502, 503, 504, 408, 429]) {
    assert.equal(queue.isRetryableStatus(status), true, `status ${status}`);
  }
  for (const status of [200, 201, 204, 301, 400, 401, 403, 404, 409, 422]) {
    assert.equal(queue.isRetryableStatus(status), false, `status ${status}`);
  }
});

test("classifyResponse: 2xx with ok JSON is sent", () => {
  const data = { ok: true, photosFailed: 0 };
  const result = queue.classifyResponse(200, data, { ok: true, redirected: false });
  assert.deepEqual(result, { outcome: "sent", data });
});

test("classifyResponse: 5xx, 408 and 429 stay queued for retry", () => {
  for (const status of [500, 502, 503, 504, 408, 429]) {
    assert.equal(
      queue.classifyResponse(status, null, { ok: false, redirected: false }).outcome,
      "queued",
      `status ${status}`
    );
  }
  // Even with a JSON error body, non-permanent means retry.
  const body = { ok: false, error: "Database is busy", permanent: false };
  assert.equal(
    queue.classifyResponse(503, body, { ok: false, redirected: false }).outcome,
    "queued"
  );
});

test("classifyResponse: ordinary 4xx is permanent and stops retrying", () => {
  for (const status of [400, 404, 409, 422]) {
    const result = queue.classifyResponse(status, null, { ok: false, redirected: false });
    assert.equal(result.outcome, "failed", `status ${status}`);
    assert.equal(result.error, "The server did not accept this. Go back and check it.");
  }
});

test("classifyResponse: 401 and 403 say the sign-in may have ended", () => {
  for (const status of [401, 403]) {
    const result = queue.classifyResponse(status, null, { ok: false, redirected: false });
    assert.equal(result.outcome, "failed");
    assert.equal(result.error, queue.SIGNED_OUT);
  }
});

test("classifyResponse: JSON body with permanent true stops retrying", () => {
  const result = queue.classifyResponse(
    400,
    { ok: false, error: "Figures were already confirmed.", permanent: true },
    { ok: false, redirected: false }
  );
  assert.deepEqual(result, {
    outcome: "failed",
    error: "Figures were already confirmed."
  });
});

test("classifyResponse: JSON body with permanent false is queued", () => {
  const result = queue.classifyResponse(
    400,
    { ok: false, error: "Try again later", permanent: false },
    { ok: false, redirected: false }
  );
  assert.deepEqual(result, { outcome: "queued", error: "Try again later" });
});

test("classifyResponse: signed-out redirect (200 HTML) is permanent, not sent", () => {
  const result = queue.classifyResponse(200, null, { ok: true, redirected: true });
  assert.equal(result.outcome, "failed");
  assert.equal(result.error, queue.SIGNED_OUT);
});

test("classifyResponse: 2xx without the expected JSON is permanent", () => {
  const result = queue.classifyResponse(200, null, { ok: true, redirected: false });
  assert.equal(result.outcome, "failed");
  assert.equal(result.error, queue.SIGNED_OUT);
});

test("classifyResponse: 200 JSON with ok false follows the permanent flag", () => {
  const permanent = queue.classifyResponse(
    200,
    { ok: false, permanent: true, error: "Not yours to submit." },
    { ok: true, redirected: false }
  );
  assert.deepEqual(permanent, { outcome: "failed", error: "Not yours to submit." });

  const transient = queue.classifyResponse(
    200,
    { ok: false, permanent: false, error: "Busy." },
    { ok: true, redirected: false }
  );
  assert.deepEqual(transient, { outcome: "queued", error: "Busy." });
});

// ---------------------------------------------------------------------
// Payload building
// ---------------------------------------------------------------------

test("entriesFromFormData keeps strings and Blobs, drops untouched empty files", () => {
  const photo = new Blob(["jpeg-bytes"], { type: "image/jpeg" });
  const untouched = { size: 0, name: "" };
  const entries = queue.entriesFromFormData({
    forEach(callback) {
      callback("120", "accredited");
      callback("7", "party_1");
      callback(photo, "photos");
      callback(untouched, "photos");
    }
  });

  assert.equal(entries.length, 3);
  assert.deepEqual(entries[0], ["accredited", "120"]);
  assert.deepEqual(entries[1], ["party_1", "7"]);
  assert.equal(entries[2][0], "photos");
  assert.equal(entries[2][1], photo);
});

test("serializeForm accepts a FormData implementation and filters entries", () => {
  class FakeFormData {
    constructor(form) {
      this.pairs = form.pairs.slice();
    }
    forEach(callback) {
      this.pairs.forEach(([name, value]) => callback(value, name));
    }
  }

  const photo = new Blob(["photo"]);
  const form = {
    pairs: [
      ["title", "Ballot box snatched"],
      ["photos", photo],
      ["photos", { size: 0, name: "" }]
    ]
  };

  const entries = queue.serializeForm(form, FakeFormData);
  assert.equal(entries.length, 2);
  assert.deepEqual(entries[0], ["title", "Ballot box snatched"]);
  assert.equal(entries[1][1], photo);
});

test("formToFormData rebuilds a FormData from stored pairs", async () => {
  const photo = new Blob(["jpeg-bytes"], { type: "image/jpeg" });
  const entries = [
    ["accredited", "120"],
    ["party_1", "7"],
    ["photos", photo]
  ];

  const rebuilt = queue.formToFormData(entries);
  assert.ok(rebuilt instanceof FormData);
  assert.equal(rebuilt.get("accredited"), "120");
  assert.equal(rebuilt.get("party_1"), "7");

  const photos = rebuilt.getAll("photos");
  assert.equal(photos.length, 1);
  assert.ok(photos[0] instanceof Blob);
  assert.equal(await photos[0].text(), "jpeg-bytes");
});

test("sendItem rebuilds the multipart body and sends the CSRF header", async () => {
  let seen = null;
  const fakeFetch = async (url, options) => {
    seen = { url, options };
    return {
      status: 200,
      ok: true,
      redirected: false,
      async json() {
        return { ok: true, photosFailed: 0 };
      }
    };
  };

  const item = {
    id: "item-1",
    url: "/agent/results/1/",
    entries: [
      ["accredited", "120"],
      ["client_ref", "ref-abc"],
      ["photos", new Blob(["p"], { type: "image/jpeg" })]
    ],
    csrf: "token-123"
  };

  const result = await queue.sendItem(item, { fetch: fakeFetch });
  assert.deepEqual(result, { outcome: "sent", data: { ok: true, photosFailed: 0 } });

  assert.equal(seen.url, item.url);
  assert.equal(seen.options.method, "POST");
  assert.equal(seen.options.credentials, "same-origin");
  assert.equal(seen.options.headers["X-Requested-With"], "XMLHttpRequest");
  assert.equal(seen.options.headers["X-CSRFToken"], "token-123");
  assert.ok(seen.options.body instanceof FormData);
  assert.equal(seen.options.body.get("accredited"), "120");
  assert.equal(seen.options.body.get("client_ref"), "ref-abc");
  assert.equal(seen.options.body.getAll("photos").length, 1);
});

test("sendItem rejects on a network error", async () => {
  const fakeFetch = async () => {
    throw new TypeError("Failed to fetch");
  };
  await assert.rejects(
    queue.sendItem({ url: "/x", entries: [], csrf: "" }, { fetch: fakeFetch }),
    /Failed to fetch/
  );
});

// ---------------------------------------------------------------------
// Item building and incident client_ref
// ---------------------------------------------------------------------

function makeIncidentForm(clientRefInput, extra = {}) {
  return {
    dataset: { kind: "incident" },
    querySelector(selector) {
      if (selector === 'input[name="client_ref"]') return clientRefInput;
      return null;
    },
    getAttribute(name) {
      return name === "action" ? "/agent/incidents/7/" : null;
    },
    ...extra
  };
}

test("buildItem mints the incident client_ref once and stores it in the entries", () => {
  const clientRefInput = { value: "" };
  const minted = [
    "11111111-1111-4111-8111-111111111111",
    "22222222-2222-4222-8222-222222222222"
  ];
  let next = 0;
  const form = makeIncidentForm(clientRefInput);

  const built = queue.buildItem(form, {
    uuid: () => minted[next++],
    now: () => 5000,
    location: {
      href: "https://example.test/agent/incidents/7/",
      pathname: "/agent/incidents/7/"
    },
    csrfToken: () => "csrf-1",
    serializeForm: () => [
      ["title", "Box snatched"],
      ["client_ref", clientRefInput.value]
    ]
  });

  assert.equal(clientRefInput.value, minted[0]);
  assert.equal(built.clientRef, clientRefInput);
  assert.equal(built.item.id, minted[1]);
  assert.equal(built.item.kind, "incident");
  assert.equal(built.item.url, "/agent/incidents/7/");
  assert.equal(built.item.csrf, "csrf-1");
  assert.equal(built.item.created_at, 5000);
  assert.equal(built.item.attempts, 0);
  assert.equal(built.item.state, "pending");
  assert.equal(built.item.formUrl, "/agent/incidents/7/");
  assert.deepEqual(built.item.entries, [
    ["title", "Box snatched"],
    ["client_ref", minted[0]]
  ]);
});

test("buildItem keeps an existing client_ref and does not mint a new one", () => {
  const clientRefInput = { value: "existing-ref" };
  const form = makeIncidentForm(clientRefInput);
  let mintCalls = 0;

  const built = queue.buildItem(form, {
    uuid: () => {
      mintCalls += 1;
      return "item-id-1";
    },
    now: () => 1,
    location: { href: "/x", pathname: "/x" },
    csrfToken: () => "",
    serializeForm: () => [["client_ref", clientRefInput.value]]
  });

  assert.equal(clientRefInput.value, "existing-ref");
  assert.equal(mintCalls, 1); // only the item id
  assert.equal(built.item.id, "item-id-1");
  assert.deepEqual(built.item.entries, [["client_ref", "existing-ref"]]);
});

test("buildItem does not mint a client_ref for result forms", () => {
  const clientRefInput = { value: "" };
  const form = {
    dataset: { kind: "result" },
    querySelector(selector) {
      if (selector === 'input[name="client_ref"]') return clientRefInput;
      return null;
    },
    getAttribute(name) {
      return name === "action" ? "/agent/results/1/" : null;
    }
  };
  let mintCalls = 0;

  const built = queue.buildItem(form, {
    uuid: () => {
      mintCalls += 1;
      return "result-item-id";
    },
    now: () => 2,
    location: { href: "/y", pathname: "/y" },
    csrfToken: () => "",
    serializeForm: () => [["accredited", "10"]]
  });

  assert.equal(clientRefInput.value, "");
  assert.equal(mintCalls, 1);
  assert.equal(built.item.kind, "result");
  assert.equal(built.item.url, "/agent/results/1/");
});

// ---------------------------------------------------------------------
// Queue semantics against an in-memory backend
// ---------------------------------------------------------------------

function makeBackend(initialItems = []) {
  const store = new Map(initialItems.map((item) => [item.id, structuredClone(item)]));
  const log = [];
  return {
    store,
    log,
    async getAll() {
      return [...store.values()].map((item) => structuredClone(item));
    },
    async put(item) {
      log.push({ op: "put", id: item.id });
      store.set(item.id, structuredClone(item));
    },
    async delete(id) {
      log.push({ op: "delete", id });
      store.delete(id);
    }
  };
}

function makeItem(overrides = {}) {
  return {
    id: "item-a",
    kind: "result",
    url: "/agent/results/1/",
    entries: [
      ["accredited", "120"],
      ["party_1", "7"]
    ],
    csrf: "csrf-1",
    created_at: 1,
    attempts: 0,
    state: "pending",
    formUrl: "/agent/results/1/",
    ...overrides
  };
}

test("network failure keeps the item pending and a later retry sends and removes it", async () => {
  const backend = makeBackend([makeItem()]);
  let sendCalls = 0;
  const sent = [];
  const send = async () => {
    sendCalls += 1;
    if (sendCalls === 1) throw new TypeError("Failed to fetch");
    return { outcome: "sent", data: { ok: true } };
  };

  await queue.processQueue(await backend.getAll(), backend, {
    send,
    now: () => 1000,
    onSent: (id, data) => sent.push([id, data])
  });

  assert.equal(sendCalls, 1);
  assert.equal(backend.store.has("item-a"), true);
  let stored = backend.store.get("item-a");
  assert.equal(stored.state, "pending");
  assert.equal(stored.attempts, 1);
  assert.equal(stored.lastAttemptAt, 1000);
  assert.equal(stored.error, undefined);
  assert.deepEqual(sent, []);

  // Next round: the network is back.
  await queue.processQueue(await backend.getAll(), backend, {
    send,
    now: () => 2000,
    onSent: (id, data) => sent.push([id, data])
  });

  assert.equal(sendCalls, 2);
  assert.equal(backend.store.has("item-a"), false);
  assert.deepEqual(sent, [["item-a", { ok: true }]]);
  assert.deepEqual(
    backend.log.map((entry) => entry.op),
    ["put", "delete"]
  );
});

test("a permanent failure marks the item failed and stops retrying it", async () => {
  const backend = makeBackend([makeItem()]);
  let sendCalls = 0;
  const send = async () => {
    sendCalls += 1;
    return { outcome: "failed", error: "The server did not accept this. Go back and check it." };
  };

  await queue.processQueue(await backend.getAll(), backend, { send, now: () => 1000 });

  assert.equal(sendCalls, 1);
  let stored = backend.store.get("item-a");
  assert.equal(stored.state, "failed");
  assert.equal(stored.error, "The server did not accept this. Go back and check it.");
  assert.equal(stored.attempts, 1);

  // A later sync round ignores failed items entirely.
  await queue.processQueue(await backend.getAll(), backend, { send, now: () => 2000 });
  assert.equal(sendCalls, 1);
  stored = backend.store.get("item-a");
  assert.equal(stored.state, "failed");
  assert.equal(stored.attempts, 1);
});

test("a successful send removes a pending item", async () => {
  const backend = makeBackend([makeItem()]);
  let sendCalls = 0;
  const send = async () => {
    sendCalls += 1;
    return { outcome: "sent", data: { ok: true } };
  };

  await queue.processQueue(await backend.getAll(), backend, { send, now: () => 1000 });

  assert.equal(sendCalls, 1);
  assert.equal(backend.store.size, 0);
  assert.deepEqual(backend.log, [{ op: "delete", id: "item-a" }]);
});

test("a network failure stops the round so later items wait for the retry", async () => {
  const backend = makeBackend([
    makeItem({ id: "first", created_at: 1 }),
    makeItem({ id: "second", created_at: 2 })
  ]);
  const attempted = [];
  const send = async (item) => {
    attempted.push(item.id);
    throw new TypeError("Failed to fetch");
  };

  await queue.processQueue(await backend.getAll(), backend, { send, now: () => 1000 });

  assert.deepEqual(attempted, ["first"]);
  assert.equal(backend.store.get("first").state, "pending");
  assert.equal(backend.store.get("first").attempts, 1);
  assert.equal(backend.store.get("second").state, "pending");
  assert.equal(backend.store.get("second").attempts, 0);
  assert.equal(backend.log.some((entry) => entry.id === "second"), false);
});

test("items are sent in creation order and failed ones are skipped", async () => {
  const backend = makeBackend([
    makeItem({ id: "newer", created_at: 20 }),
    makeItem({ id: "already-failed", created_at: 5, state: "failed", error: "no" }),
    makeItem({ id: "older", created_at: 10 })
  ]);
  const attempted = [];
  const send = async (item) => {
    attempted.push(item.id);
    return { outcome: "sent", data: { ok: true } };
  };

  await queue.processQueue(await backend.getAll(), backend, { send, now: () => 1000 });

  assert.deepEqual(attempted, ["older", "newer"]);
  assert.equal(backend.store.has("older"), false);
  assert.equal(backend.store.has("newer"), false);
  assert.equal(backend.store.has("already-failed"), true);
});

test("incident retries keep the same client_ref and a sent item is not resent", async () => {
  const clientRefInput = { value: "" };
  const form = makeIncidentForm(clientRefInput);
  const minted = ["client-ref-1", "queue-item-1"];
  let next = 0;

  const built = queue.buildItem(form, {
    uuid: () => minted[next++],
    now: () => 100,
    location: { href: "/agent/incidents/7/", pathname: "/agent/incidents/7/" },
    csrfToken: () => "csrf-1",
    serializeForm: () => [
      ["title", "Box snatched"],
      ["client_ref", clientRefInput.value]
    ]
  });

  const backend = makeBackend([built.item]);
  const sentBodies = [];
  let sendCalls = 0;
  const send = async (item) => {
    sendCalls += 1;
    // Snapshot what the payload actually carries on every attempt.
    sentBodies.push(structuredClone(item.entries));
    if (sendCalls === 1) throw new TypeError("Failed to fetch");
    return { outcome: "sent", data: { ok: true } };
  };

  await queue.processQueue(await backend.getAll(), backend, { send, now: () => 1000 });

  const storedAfterFailure = backend.store.get("queue-item-1");
  assert.equal(storedAfterFailure.state, "pending");
  assert.deepEqual(storedAfterFailure.entries, [
    ["title", "Box snatched"],
    ["client_ref", "client-ref-1"]
  ]);

  await queue.processQueue(await backend.getAll(), backend, { send, now: () => 2000 });

  assert.equal(sendCalls, 2);
  assert.deepEqual(sentBodies, [
    [
      ["title", "Box snatched"],
      ["client_ref", "client-ref-1"]
    ],
    [
      ["title", "Box snatched"],
      ["client_ref", "client-ref-1"]
    ]
  ]);
  assert.equal(clientRefInput.value, "client-ref-1");
  assert.equal(backend.store.size, 0);

  // Sending again is a no-op: the item is gone from the queue.
  await queue.processQueue(await backend.getAll(), backend, { send, now: () => 3000 });
  assert.equal(sendCalls, 2);
});
