import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import vm from "node:vm";
import test from "node:test";
import ts from "typescript";
const require = createRequire(import.meta.url);
const { NodeNextRequest, NodeNextResponse } = require("next/dist/server/base-http/node");
const { sendResponse } = require("next/dist/server/send-response");
const exports = {};
vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../lib/private-json-response.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, { exports, require, ReadableStream, TextEncoder });
const { privateJsonResponse } = exports;

/** Uses the Next.js sender because it can drop headers that the route set. */
async function readThroughNext(payload) {
  const server = createServer((req, res) => {
    sendResponse(new NodeNextRequest(req), new NodeNextResponse(res), privateJsonResponse(payload))
      .catch((error) => res.destroy(error));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/`, { headers: { "accept-encoding": "br, gzip" } });
    return { response, body: await response.json() };
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

test("large private state reaches the client intact through the Next.js sender", async () => {
  const payload = { rows: Array.from({ length: 60000 }, (_, id) => ({ id, name: "合成资料", text: "synthetic-state-".repeat(18) })) };
  assert.ok(Buffer.byteLength(JSON.stringify(payload)) > 17 * 1024 * 1024);
  const { response, body } = await readThroughNext(payload);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "application/json; charset=utf-8");
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.equal(response.headers.get("vary"), "Accept-Encoding");
  assert.equal(response.headers.get("content-length"), null);
  assert.deepEqual(body, payload);
});

test("small private state stays plain JSON", async () => {
  const response = privateJsonResponse({ ok: true });
  assert.equal(response.headers.get("content-encoding"), null);
  assert.deepEqual(await response.json(), { ok: true });
});
