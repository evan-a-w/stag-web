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

export function stagWebPost(url, body, receive) {
  const controller = new AbortController();
  fetch(decode(url), {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream" },
    body: Uint8Array.from(body, c => c.charCodeAt(0)),
    signal: controller.signal,
  }).then(async response => {
    const data = new Uint8Array(await response.arrayBuffer());
    return [BigInt(response.status), byteString(data)];
  }).then(
    ([code, bytes]) => { if (!controller.signal.aborted) receive(code, bytes); },
    error => { if (!controller.signal.aborted) receive(0n, byteString(new TextEncoder().encode(error.message))); }
  );
  return controller;
}

export function stagWebRoot(id) {
  const element = document.getElementById(decode(id));
  if (!element) throw new Error("Missing DOM mount point");
  const mount = document.createElement("div");
  element.replaceChildren(mount);
  return { element: mount, index: 0 };
}

// Reuse matching children by position to preserve focus across updates.
function next(parent, tag) {
  const current = parent.element.childNodes[parent.index++];
  if (current?.localName === tag) return current;
  const element = document.createElement(tag);
  if (current) current.replaceWith(element);
  else parent.element.append(element);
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
  button.onclick = click;
  label(button, bytes);
}

export function stagWebGroup(parent) {
  return { element: next(parent, "div"), index: 0 };
}

export function stagWebFinish(parent) {
  const { element, index } = parent;
  while (element.childNodes.length > index) element.lastChild.remove();
  parent.index = 0;
}

export function stagWebRemove(root) {
  root.element.remove();
}
