import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);
export async function rpc(req, res, { command, cwd, maxBytes = 4096, timeout = 15000 }) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) return res.writeHead(413).end();
    chunks.push(chunk);
  }
  const [file, ...args] = command;
  const result = run(file, args, {
    cwd, encoding: "buffer", timeout,
  });
  const stop = () => result.child.kill();
  res.once("close", stop);
  result.child.stdin.on("error", stop);
  result.child.stdin.end(Buffer.concat([Buffer.from(req.url + "\n"), ...chunks]));
  const { stdout } = await result;
  res.off("close", stop);
  const end = stdout.indexOf(10);
  if (end !== 3 || !/^[1-5][0-9]{2}$/.test(stdout.toString("latin1", 0, end))) throw new Error("Missing response status");
  res.writeHead(Number(stdout.subarray(0, end)), { "Content-Type": "application/octet-stream" });
  res.end(stdout.subarray(end + 1));
}
