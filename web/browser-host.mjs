// Stag imports these Node namespaces even for programs without file I/O.
export const argv = [];
export function exit(code) {
  throw new Error(`Stag exited with status ${code}`);
}
