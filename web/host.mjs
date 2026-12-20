// Stag strings carry bytes in the low eight bits of each JS code unit.
const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
function decode(bytes) {
  return decoder.decode(Uint8Array.from(bytes, c => c.charCodeAt(0)));
}

function byteString(data) {
  let bytes = "";
  for (const byte of data) bytes += String.fromCharCode(byte);
  return bytes;
}

export const stagWebSchedule = action => queueMicrotask(action);
export const stagWebAbort = controller => controller.abort();

export function stagWebFetch(method, url, headers, body, receive) {
  const handle = new AbortController();
  const options = {signal: handle.signal, method: decode(method)};
  const start = async () => {
    options.headers = JSON.parse(decode(headers));
    if (body.length) options.body = Uint8Array.from(body, c => c.charCodeAt(0));
    const response = await fetch(decode(url), options);
    handle.reader = response.body?.getReader();
    return [BigInt(response.status), encode(JSON.stringify([...response.headers]))];
  };
  start().then(
    ([code, data]) => { if (!handle.signal.aborted) receive(handle, code, data); },
    error => { if (!handle.signal.aborted) receive(handle, 0n, encode(error.message)); }
  );
  return handle;
}

export function stagWebRead(handle, receive) {
  const read = async () => {
    if (!handle.reader) return [0n, ""];
    const { done, value } = await handle.reader.read();
    if (done) {
      handle.reader.releaseLock();
      handle.reader = null;
      return [0n, ""];
    }
    return [1n, byteString(value)];
  };
  read().then(
    ([code, data]) => { if (!handle.signal.aborted) receive(code, data); },
    error => { if (!handle.signal.aborted) receive(-1n, encode(error.message)); }
  );
}

export function stagWebRoot(id) {
  const element = document.getElementById(decode(id));
  if (!element) throw new Error("Missing DOM mount point");
  let mount = element.firstElementChild;
  if (!mount?.hasAttribute("data-stag-root")) {
    mount = document.createElement("div");
    mount.setAttribute("data-stag-root", "");
    element.replaceChildren(mount);
  }
  return { element: mount, index: 0 };
}

// Reuse matching children by position to preserve focus across updates.
function next(parent, tag, key = null) {
  const current = parent.element.childNodes[parent.index] ?? null;
  if (key !== null) {
    if (!parent.keys) {
      parent.keys = new Map();
      for (const child of parent.element.children) {
        const id = child.getAttribute("data-stag-key");
        if (id !== null) parent.keys.set(id, child);
      }
    }
    let element = parent.keys.get(key);
    if (element === null) throw new Error("Duplicate sibling key " + key);
    parent.keys.set(key, null);
    if (!element || element.localName !== tag) {
      element = document.createElement(tag);
      element.setAttribute("data-stag-key", key);
    }
    if (element !== current) {
      if (element.isConnected && parent.element.moveBefore) parent.element.moveBefore(element, current);
      else parent.element.insertBefore(element, current);
    }
    parent.index++;
    return element;
  }
  parent.index++;
  if (current?.localName === tag && !current.hasAttribute("data-stag-key")) return current;
  const element = document.createElement(tag);
  if (current && !current.hasAttribute?.("data-stag-key")) current.replaceWith(element);
  else parent.element.insertBefore(element, current);
  return element;
}

function label(element, bytes) {
  const value = decode(bytes);
  if (element.textContent !== value) element.textContent = value;
}

export function stagWebText(parent, bytes) {
  label(next(parent, "span"), bytes);
}

export function stagWebButton(parent, bytes, click) {
  const button = next(parent, "button");
  button.type = "button";
  button.disabled = false;
  button.onclick = click;
  label(button, bytes);
}

export function stagWebGroup(parent) {
  const element = next(parent, "div");
  element.removeAttribute("class");
  element.removeAttribute("style");
  return { element, index: 0 };
}

export function stagWebFinish(parent) {
  const { element, index } = parent;
  while (element.childNodes.length > index) element.lastChild.remove();
  parent.index = 0;
  parent.keys = undefined;
}

export function stagWebRemove(root) {
  root.element.remove();
}

function encode(text) {
  return byteString(new TextEncoder().encode(text));
}

export const stagWebNow = () => BigInt(Math.floor(performance.now()));
export const stagWebAfter = (ms, wake) => setTimeout(wake, Number(ms));
export const stagWebClear = id => clearTimeout(id);

export function stagWebConnect(path, connected) {
  const url = new URL(decode(path), location.href);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  const requests = new Map();
  let next = 0, delay = 200, stopped = false, socket, timer;
  const open = () => socket?.readyState === WebSocket.OPEN;
  const send = frame => socket.send(JSON.stringify(frame));

  function connect() {
    if (stopped) return;
    const ws = new WebSocket(url);
    socket = ws;
    ws.onopen = () => {
      if (stopped) return;
      for (const {frame} of requests.values()) send(frame);
      connected(true);
    };
    ws.onmessage = event => {
      if (stopped) return;
      let id, status, body;
      try {
        const frame = JSON.parse(event.data);
        if (!Array.isArray(frame) || frame.length !== 3 ||
            !Number.isSafeInteger(frame[0]) || !Number.isInteger(frame[1]) ||
            typeof frame[2] !== "string") throw new Error("Bad frame");
        [id, status] = frame;
        body = atob(frame[2]);
      } catch {
        ws.close(4002, "Invalid RPC response");
        return;
      }
      delay = 200;
      const entry = requests.get(id);
      if (!entry) return;
      if (status !== 206) requests.delete(id);
      entry.receive(BigInt(status), body);
    };
    ws.onclose = () => {
      if (stopped) return;
      timer = setTimeout(connect, delay);
      delay = Math.min(10000, delay * 2);
      connected(false);
      for (const [id, entry] of requests) {
        if (entry.frame[1] === "S") continue;
        requests.delete(id);
        entry.receive(0n, "Connection lost. Check the board before retrying.");
      }
    };
  }

  connect();
  return {
    submit(subscription, path, body, receive) {
      if (stopped || (!subscription && !open())) {
        receive(0n, "Offline");
        return () => {};
      }
      if (body.length > 4096 || requests.size >= 64) {
        receive(0n, "RPC limit exceeded");
        return () => {};
      }
      const id = ++next;
      const frame = [id, subscription ? "S" : "P", decode(path), btoa(body)];
      requests.set(id, {frame, receive});
      if (open()) send(frame);
      return () => {
        if (requests.delete(id) && open()) send([id, "C"]);
      };
    },
    close() {
      stopped = true;
      clearTimeout(timer);
      requests.clear();
      socket.close();
    },
  };
}

export const stagWebSubmit = (socket, stream, path, bytes, receive) =>
  socket.submit(stream, path, bytes, receive);
export const stagWebCancel = cancel => cancel();
export const stagWebClose = socket => socket.close();

export function stagWebBlock(parent, css, key, keyed) {
  const element = next(parent, "div", keyed ? decode(key) : null);
  element.removeAttribute("style");
  const name = decode(css);
  if (element.className !== name) element.className = name;
  return { element, index: 0 };
}

export function stagWebForm(parent, submit) {
  const element = next(parent, "form");
  element.onsubmit = event => { event.preventDefault(); submit(); };
  return { element, index: 0 };
}

export function stagWebInput(parent, name, bytes, change) {
  const input = next(parent, "input");
  const text = decode(bytes);
  const caption = decode(name);
  input.setAttribute("aria-label", caption);
  input.placeholder = caption;
  if (!input.composing && input.value !== text) input.value = text;
  input.oncompositionstart = () => { input.composing = true; };
  input.oncompositionend = () => { input.composing = false; change(encode(input.value)); };
  input.oninput = () => { if (!input.composing) change(encode(input.value)); };
}

export function stagWebSubmitButton(parent, name, enabled) {
  const button = next(parent, "button");
  button.type = "submit";
  button.onclick = null;
  button.disabled = !enabled;
  label(button, name);
}

export const stagWebNavigate = fragment => { location.hash = decode(fragment); };
export function stagWebWatch(receive) {
  const change = () => receive(encode(location.hash));
  change();
  addEventListener("hashchange", change);
  return () => removeEventListener("hashchange", change);
}

export const stagWebDate = () => BigInt(Date.now());
export function stagWebAnimationFrame(wake) {
  const id = requestAnimationFrame(t => wake(BigInt(Math.floor(t))));
  return () => cancelAnimationFrame(id);
}
export function stagWebCopy(bytes, done) {
  let active = true;
  const reply = ok => { if (active) done(ok); };
  if (navigator.clipboard) navigator.clipboard.writeText(decode(bytes)).then(() => reply(true), () => reply(false));
  else reply(false);
  return () => { active = false; };
}
export function stagWebLoad(key, receive) {
  let value;
  try { value = localStorage.getItem(decode(key)); }
  catch (error) { receive(-1n, encode(error.message)); return; }
  if (value === null) receive(0n, "");
  else receive(1n, encode(value));
}
export function stagWebStore(key, value) {
  try { localStorage.setItem(decode(key), decode(value)); return true; }
  catch { return false; }
}
export function stagWebDelete(key) {
  try { localStorage.removeItem(decode(key)); return true; }
  catch { return false; }
}

export function stagWebStyled(parent, css) {
  const element = next(parent, "div");
  element.removeAttribute("class");
  const value = decode(css);
  if (element.getAttribute("style") !== value) element.setAttribute("style", value);
  return {element, index: 0};
}

export function stagWebControls(parent, enabled) {
  const element = next(parent, "fieldset");
  element.disabled = !enabled;
  return {element, index: 0};
}
