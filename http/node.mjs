import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

const validPath = path => typeof path === "string" && /^\/api\/[A-Za-z0-9_./-]{1,240}$/.test(path);
const empty = Buffer.alloc(0);

// The worker owns all application state. Never retry a mutation after a
// disconnect, since it may already have committed.
export function createWorker({ command, cwd, timeout = 30000, maxPending = 512 }) {
  const pending = new Map();
  let next = 0;
  let child;
  let closed = false;

  function start() {
    const [file, ...args] = command;
    const proc = spawn(file, args, {cwd, stdio: ["pipe", "pipe", "inherit"]});
    child = proc;
    const lines = createInterface({input: proc.stdout});
    function fail() {
      if (child !== proc) return;
      child = undefined;
      lines.close();
      proc.kill();
      const active = [...pending.values()];
      pending.clear();
      for (const entry of active) {
        clearTimeout(entry.timer);
        entry.reply(503, empty);
      }
    }
    proc.on("error", fail);
    proc.stdin.on("error", fail);
    proc.stdout.on("error", fail);
    proc.once("close", fail);
    lines.on("line", line => {
      if (child !== proc) return;
      const fields = /^(\d+) ([1-5]\d\d) ((?:[0-9a-f]{2})*)$/.exec(line);
      if (!fields) return fail();
      const [, id, code, data] = fields;
      const entry = pending.get(id);
      if (!entry) return;
      clearTimeout(entry.timer);
      if (code !== "206") pending.delete(id);
      else if (!entry.stream) return fail();
      entry.reply(Number(code), Buffer.from(data, "hex"));
    });
    return proc;
  }

  function request(stream, path, body, reply) {
    if (closed || pending.size >= maxPending || child?.stdin.writableNeedDrain) {
      reply(503, empty);
      return () => {};
    }
    if (!validPath(path)) {
      reply(400, empty);
      return () => {};
    }
    const proc = child ?? start();
    const id = String(++next);
    const cancel = () => {
      if (!pending.delete(id)) return;
      clearTimeout(timer);
      if (!closed && !proc.stdin.destroyed) proc.stdin.write(id + " C\n");
    };
    const timer = setTimeout(() => {
      cancel();
      reply(504, empty);
    }, timeout);
    pending.set(id, {reply, stream, timer});
    const frame = stream ? "S " + path : "P " + path + " " + body.toString("hex");
    proc.stdin.write(id + " " + frame + "\n");
    return cancel;
  }

  return {
    request,
    get active() { return pending.size; },
    close() {
      closed = true;
      if (child) {
        const proc = child;
        proc.stdin.end();
        const deadline = setTimeout(() => proc.kill(), 2000);
        deadline.unref();
        proc.once("close", () => clearTimeout(deadline));
      }
    }
  };
}

export async function rpc(req, res, worker, maxBytes = 4096) {
  if (req.headers.origin) {
    const scheme = req.socket.encrypted ? "https" : "http";
    if (req.headers.origin !== scheme + "://" + req.headers.host) return res.writeHead(403).end();
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) {
      res.writeHead(413, {Connection: "close"}).end();
      return;
    }
    chunks.push(chunk);
  }
  if (res.destroyed) return;
  const cancel = worker.request(false, req.url, Buffer.concat(chunks), (status, body) => {
    if (!res.destroyed) res.writeHead(status, {"Content-Type": "application/octet-stream"}).end(body);
  });
  res.once("close", cancel);
}

// A ws-compatible WebSocketServer is supplied by the embedding program.
export function attachSockets(server, sockets, worker, route = "/rpc") {
  server.on("upgrade", (req, socket, head) => {
    const scheme = req.socket.encrypted ? "https" : "http";
    if (req.url !== route || req.headers.origin !== scheme + "://" + req.headers.host) {
      socket.destroy();
      return;
    }
    sockets.handleUpgrade(req, socket, head, ws => {
      const requests = new Map();
      let alive = true;
      ws.on("pong", () => { alive = true; });
      const heartbeat = setInterval(() => {
        if (!alive) return ws.terminate();
        alive = false;
        ws.ping();
      }, 20000);
      ws.on("error", () => ws.terminate());
      ws.once("close", () => {
        clearInterval(heartbeat);
        for (const cancel of requests.values()) cancel();
        requests.clear();
      });
      ws.on("message", (bytes, binary) => {
        let frame;
        try { frame = JSON.parse(bytes.toString()); } catch { return ws.close(1007); }
        if (binary || !Array.isArray(frame)) return ws.close(1003);
        const [id, kind, path, data] = frame;
        if (!Number.isSafeInteger(id) || id < 1) return ws.close(1008);
        if (kind === "C") {
          requests.get(id)?.();
          requests.delete(id);
          return;
        }
        if (requests.has(id) || requests.size >= 64 || !validPath(path) ||
            !["S", "P"].includes(kind) || typeof data !== "string" || data.length > 5464) {
          return ws.close(1008);
        }
        const body = Buffer.from(data, "base64");
        if (body.length > 4096 || data !== body.toString("base64")) return ws.close(1008);
        requests.set(id, null);
        const cancel = worker.request(kind === "S", path, body, (status, payload) => {
          if (status !== 206) requests.delete(id);
          if (ws.readyState !== ws.OPEN) return;
          if (kind === "S" && status >= 500) return ws.terminate();
          if (ws.bufferedAmount > 1048576) return ws.terminate();
          ws.send(JSON.stringify([id, status, payload.toString("base64")]));
        });
        if (requests.has(id)) requests.set(id, cancel);
      });
    });
  });
  server.once("close", () => {
    for (const ws of sockets.clients) ws.terminate();
    sockets.close();
    worker.close();
  });
}
