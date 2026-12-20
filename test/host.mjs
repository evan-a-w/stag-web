import { test } from "node:test";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { stagWebSchedule, stagWebFetch, stagWebRead, stagWebAbort } from "../web/host.mjs";

test("schedule yields to the host", async () => {
  const order = [];
  const done = new Promise(resolve => stagWebSchedule(() => {
    order.push("queued");
    resolve();
  }));
  order.push("now");
  await done;
  assert.deepEqual(order, ["now", "queued"]);
});

test("Fetch preserves bytes and status", async t => {
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, "/example");
    assert.equal(options.method, "POST");
    assert.deepEqual(options.body, Uint8Array.of(0, 255));
    return new Response(options.body, { status: 422 });
  });
  const reply = await new Promise(resolve =>
    stagWebFetch("POST", "/example", "[]", "\x00\xff", (handle, status) =>
      stagWebRead(handle, (code, chunk) => resolve([status, code, chunk]))));
  assert.deepEqual(reply, [422n, 1n, "\x00\xff"]);
});

test("abort suppresses even a response already queued", async t => {
  t.mock.method(globalThis, "fetch", async () => new Response("late"));
  let calls = 0;
  const handle = stagWebFetch("POST", "/example", "[]", "", () => calls++);
  stagWebAbort(handle);
  await setImmediate();
  assert(handle.signal.aborted);
  assert.equal(calls, 0);
});
