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
- `Web.Dom` mounts DOM elements and reuses matching children by position.
  The [Vision renderer](https://github.com/evan-a-w/vision) translates a
  view tree into these operations.
- [browser-host.mjs](web/browser-host.mjs) is an import-map shim for the
  original compiler's unconditional Node imports. It supports programs
  that do not use Node file operations or printing.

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

## Process adapter

[http/node.mjs](http/node.mjs) connects a Node HTTP server to a command
running `Http.Stdio.run`. It sends one URL line followed by request bytes
to EOF and expects a decimal status line followed by response bytes.
The default request limit is 4 KiB and the process timeout is 15 seconds.
This starts a process per request and drains a manual queue. It suits
integration testing. A long-running service needs a persistent driver.
