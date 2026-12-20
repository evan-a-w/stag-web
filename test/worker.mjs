import { test } from "node:test";
import assert from "node:assert/strict";
import { createWorker } from "../http/node.mjs";

// A controllable framing peer. The browser suite exercises the Stag peer.
const fixture = `
  const lines = require("node:readline").createInterface({ input: process.stdin });
  lines.on("line", line => {
    const [id, mode, path, hex] = line.split(" ");
    if (path === "/api/end") process.exit(1);
    if (path === "/api/wait") return;
    if (mode === "P") console.log(id + " 200 " + hex);
    if (mode === "S") console.log(id + " 206 ff");
  });
`;

function setup(t, overrides) {
  const worker = createWorker({command:[process.execPath, "-e", fixture], ...overrides});
  t.after(() => worker.close());
  return worker;
}

const request = (worker, path, data = Buffer.alloc(0)) =>
  new Promise(resolve => worker.request(false, path, data, (status, bytes) => resolve({status, bytes})));

test("independent IDs, binary round trip, unsubscribe and queue bounds", async t => {
  const worker = setup(t, {maxPending: 2});
  let cancel;
  const initial = await new Promise(resolve => {
    cancel = worker.request(true, "/api/events", Buffer.alloc(0), (code, bytes) => resolve([code, ...bytes]));
  });
  assert.deepEqual(initial, [206, 255]);
  const data = Buffer.from([0, 13, 10, 255]);
  const first = request(worker, "/api/one", data);
  assert.equal((await request(worker, "/api/full")).status, 503);
  assert.deepEqual(await first, {status:200, bytes:data});
  cancel();
  cancel();
  assert.equal(worker.active, 0);
});

test("timeout releases the slot", async t => {
  const worker = setup(t, {timeout:100});
  assert.equal((await request(worker, "/api/wait")).status, 504);
  assert.equal(worker.active, 0);
});

test("worker failure settles every caller without replay", async t => {
  const worker = setup(t);
  const replies = await Promise.all([request(worker, "/api/wait"), request(worker, "/api/end")]);
  assert.deepEqual(replies.map(r => r.status), [503, 503]);
  assert.equal(worker.active, 0);
  assert.equal((await request(worker, "/api/healthy")).status, 200);
});
