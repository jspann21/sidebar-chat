// Modified for Sidebar Chat: use its streaming transport for file inputs and named tool calls.
import { respond } from "../../../src/api";
import { apiError } from "./errors";
import type { StreamResponseOptions } from "./types";

export function streamResponse(accessToken: string, options: StreamResponseOptions, signal: AbortSignal) {
  const { onDelta, signal: _signal, ...payload } = options;
  return respond(accessToken, payload, AbortSignal.any([signal, AbortSignal.timeout(180000)]),
    onDelta ?? (() => {}), apiError);
}
