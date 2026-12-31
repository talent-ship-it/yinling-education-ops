import { NextResponse } from "next/server";

const CHUNK_BYTES = 256 * 1024;

/**
 * Streams plain JSON. Vercel rejects buffered responses over 4.5 MB, and Next.js
 * strips a route's own Content-Encoding, so compression belongs to the platform.
 */
export function privateJsonResponse(payload: unknown) {
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  let offset = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      controller.enqueue(bytes.subarray(offset, offset + CHUNK_BYTES));
      offset += CHUNK_BYTES;
      if (offset >= bytes.length) controller.close();
    },
  });
  return new NextResponse(body, {
    headers: {
      "Cache-Control": "private, no-store",
      "Content-Type": "application/json; charset=utf-8",
      Vary: "Accept-Encoding",
    },
  });
}
