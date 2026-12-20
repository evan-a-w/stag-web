# Stag web libraries

[HTTP](http) maps typed RPC requests to HTTP responses. Its Stag code
runs under the interpreter, as native code and as JavaScript. [Web](web)
adds browser bindings. Both build on [stag-stdlib](https://github.com/evan-a-w/stag-stdlib).
Neither depends on a frontend framework.

- `Http.Rpc_transport.client` adapts a cancellable byte-oriented POST
  function to `Rpc.Unary.transport`. The server adapter performs the inverse
  mapping. Status zero denotes a local transport failure.
- `Web.Fetch.transport` supplies the browser implementation. It preserves
  binary data and uses AbortController for cancellation. `Web.Fetch.schedule`
  queues a microtask for Async.
- `Web.Dom` hydrates existing markup and reuses children by key or position.
  It also supports controlled inputs and form submission.
  The [Vision renderer](https://github.com/evan-a-w/vision) translates a
  view tree into these operations.
- [browser-host.mjs](web/browser-host.mjs) is an import-map shim for the
  original compiler's unconditional Node imports. It supports programs
  that do not use Node file operations or printing.
- `Http.Url` parses local paths, query strings and fragments with
  percent-encoded UTF-8 components. It preserves query order, repeated
  keys and the distinction between a flag and an empty value.
- `Http.Message` defines methods, headers and streamed responses.
  `Web.Fetch.client` returns response metadata and a pull operation.
  Use `Http.Message.collect` with a byte limit or pull one chunk at a time,
  closing the response when finished. The RPC POST adapter caps replies at 8 MiB.
- `Web.Socket` multiplexes requests and typed subscriptions on a single
  browser WebSocket. `Web.History` provides fragment navigation and
  change subscriptions. `Web.Browser` exposes local storage, animation
  frames, clipboard writes and timestamps. `Web.Timer.clock` supplies a
  monotonic Async clock.

## Build and test

Keep `stag`, `stag-stdlib` and `stag-web` in sibling directories. Run
these commands from `stag-web` with Node 24 and Nix available.

```sh
(cd ../stag && nix develop -c dune build bin/stag_build/main.exe)
make test
nix develop ../stag -c make native
```

The browser library requires JavaScript. Native tests cover portable HTTP
and the JS tests cover Fetch and scheduling. Vision's browser suite exercises
the DOM bindings with all three backend modes.

## Persistent host

[http/node.mjs](http/node.mjs) connects HTTP and WebSocket requests to
one long-running command running [Http.Stdio.persistent](http/stdio.stag).
The [Vision server](https://github.com/evan-a-w/vision/blob/main/demo/server.mjs)
shows how to attach the HTTP adapter and a no-server WebSocketServer from
the `ws` package. The hosting application supplies the WebSocket implementation.

A line on the process stream carries an ID, a verb, a path and an optional
hexadecimal byte string. `P` submits a unary request, `S` subscribes, and
`C` followed by no arguments cancels. Replies contain the ID, status and
hexadecimal bytes. Status 206 denotes an ongoing subscription update on
this transport. The browser socket exchanges JSON arrays with base64 bodies.
The worker emits a fresh snapshot when a client resubscribes. In-flight
edits fail on disconnect because their commit status may be unknown.

The host defaults to 4 KiB per request, 512 pending operations per worker,
64 operations per WebSocket and 30 seconds to receive a first reply. It
checks the browser origin and disconnects slow sockets. These limits do
not supply authentication. Deployments must provide access control and
TLS. Restarting a worker loses any application state kept only in memory.
