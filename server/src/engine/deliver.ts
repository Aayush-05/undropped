import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import {
  lookup as dnsLookup,
  type LookupAddress,
  type LookupOptions,
} from "node:dns";
import { isIP } from "node:net";
import { classifyStatus, type OutcomeClass } from "./retry.js";
import { isPrivateAddress } from "./ssrf.js";

/**
 * One delivery attempt = one real HTTP POST.
 *
 * Transport-level SSRF hardening (DNS rebinding): the connection is made
 * through a custom `lookup` that resolves the hostname ONCE, validates
 * every resolved address against the private-range rules, and pins the
 * socket to the validated address. There is no second, unvalidated
 * resolution between the check and the connection — unlike a
 * fetch-then-check design, the rebinding window does not exist.
 *
 * - Explicit per-destination timeout via the socket timeout.
 * - Redirects are never followed: node's client does not follow 3xx, so a
 *   redirect is returned to the engine and classified non-retryable.
 * - Response bodies are read up to responseCapBytes and the stream is
 *   destroyed — a hostile destination cannot exhaust memory.
 * - Every request carries the idempotency set: undropped-event-id,
 *   undropped-delivery-id (stable across retries and replay cycles),
 *   undropped-attempt-id (unique per attempt).
 */

export interface DeliverRequest {
  url: string;
  timeoutMs: number;
  customHeaders: Record<string, string>;
  payload: unknown;
  eventId: string;
  deliveryId: string;
  attemptId: string;
  attemptNumber: number;
  responseCapBytes: number;
  allowPrivate: boolean;
}

export interface DeliverResult {
  outcome: OutcomeClass;
  statusCode: number | null;
  latencyMs: number | null;
  detail: string | null;
  retryAfterMs: string | null;
}

const DETAIL_MAX = 512;

type LookupCallback = (
  err: NodeJS.ErrnoException | null,
  address: string | LookupAddress[],
  family?: number,
) => void;

/**
 * The validated resolver: one DNS lookup (all addresses), every address
 * checked, the connection pinned to the first validated address. There
 * is no second, unvalidated resolution between check and connect — the
 * DNS rebinding window does not exist. Injectable for tests.
 *
 * Node's connection layer calls this with `options.all = true` when
 * autoSelectFamily is on (the default on modern Node) and then expects
 * the array form — both forms are handled.
 */
export function makeValidatedLookup(
  allowPrivate: boolean,
  resolver: (hostname: string) => Promise<LookupAddress[]> = (hostname) =>
    new Promise((resolve, reject) => {
      dnsLookup(hostname, { all: true }, (err, addresses) => {
        if (err) reject(err);
        else resolve(addresses as LookupAddress[]);
      });
    }),
) {
  return (hostname: string, opts: LookupOptions, cb: LookupCallback): void => {
    resolver(hostname)
      .then((addresses) => {
        if (addresses.length === 0) {
          cb(
            Object.assign(new Error("Destination hostname does not resolve."), {
              code: "ENOTFOUND",
            }),
            "",
            4,
          );
          return;
        }
        if (!allowPrivate) {
          for (const a of addresses) {
            if (isPrivateAddress(a.address)) {
              // Refuse the connection rather than dialing a private
              // address that a rebind would otherwise reach.
              cb(
                Object.assign(
                  new Error(
                    `Destination resolved to a private address (${a.address}) — blocked.`,
                  ),
                  { code: "EPRIVATE" },
                ),
                "",
                4,
              );
              return;
            }
          }
        }
        const first = addresses[0];
        if (opts.all) {
          cb(null, [{ address: first.address, family: first.family }]);
        } else {
          cb(null, first.address, first.family);
        }
      })
      .catch((err) => cb(err as NodeJS.ErrnoException, "", 4));
  };
}

class DeliveryTimeout extends Error {
  constructor(ms: number) {
    super(`Destination did not respond within ${ms}ms.`);
  }
}

export async function deliver(req: DeliverRequest): Promise<DeliverResult> {
  const parsed = new URL(req.url);
  // IP literals skip the lookup hook — validate them explicitly.
  if (
    !req.allowPrivate &&
    isIP(parsed.hostname) &&
    isPrivateAddress(parsed.hostname)
  ) {
    return {
      outcome: "non_retryable",
      statusCode: null,
      latencyMs: null,
      detail: `Blocked before send: destination points at a private address (${parsed.hostname}).`,
      retryAfterMs: null,
    };
  }

  const started = performance.now();
  const body = JSON.stringify(req.payload);
  let receivedHeaders = false;

  return new Promise<DeliverResult>((resolve) => {
    const finish = (r: DeliverResult) => {
      clearTimeout(finalDeadline);
      resolve(r);
    };

    const lib = parsed.protocol === "https:" ? httpsRequest : httpRequest;
    const requestOptions: import("node:http").RequestOptions = {
      protocol: parsed.protocol,
      hostname: parsed.hostname,
      port: String(parsed.port || (parsed.protocol === "https:" ? 443 : 80)),
      path: `${parsed.pathname}${parsed.search}`,
      method: "POST",
      // Connection pinned to the validated address via the resolver.
      lookup: makeValidatedLookup(req.allowPrivate),
      timeout: req.timeoutMs,
      headers: {
        "content-type": "application/json",
        "content-length": String(Buffer.byteLength(body)),
        host: parsed.host,
        "undropped-event-id": req.eventId,
        "undropped-delivery-id": req.deliveryId,
        "undropped-attempt-id": req.attemptId,
        "undropped-attempt-number": String(req.attemptNumber),
        ...req.customHeaders,
      },
    };
    const outgoing = lib(requestOptions, (res) => {
      receivedHeaders = true;
      const chunks: Buffer[] = [];
      let total = 0;
      let truncated = false;
      res.on("data", (c: Buffer) => {
        total += c.byteLength;
        if (total <= req.responseCapBytes) chunks.push(c);
        else {
          truncated = true;
          res.destroy();
        }
      });
      res.on("close", () => {
        const latencyMs = Math.round(performance.now() - started);
        const text = Buffer.concat(chunks).toString("utf8");
        const outcome = classifyStatus(res.statusCode ?? 0);
        const excerpt = text.replace(/\s+/g, " ").trim().slice(0, DETAIL_MAX);
        const statusText = res.statusMessage ? ` ${res.statusMessage}` : "";
        const detail =
          outcome === "success"
            ? excerpt
              ? `${res.statusCode} — ${excerpt}`
              : `${res.statusCode}`
            : excerpt
              ? `HTTP ${res.statusCode}${statusText} — ${excerpt}${truncated ? " …" : ""}`
              : `HTTP ${res.statusCode}${statusText}`;
        const retryAfterRaw = res.headers["retry-after"];
        finish({
          outcome,
          statusCode: res.statusCode ?? null,
          latencyMs,
          detail,
          retryAfterMs: Array.isArray(retryAfterRaw)
            ? (retryAfterRaw[0] ?? null)
            : (retryAfterRaw ?? null),
        });
      });
    });

    // Belt over the socket timeout: a hard deadline for the whole attempt.
    const finalDeadline = setTimeout(() => {
      outgoing.destroy(new DeliveryTimeout(req.timeoutMs));
    }, req.timeoutMs + 250);

    outgoing.on("timeout", () => {
      outgoing.destroy(new DeliveryTimeout(req.timeoutMs));
    });

    outgoing.on(
      "error",
      (err: NodeJS.ErrnoException & { cause?: NodeJS.ErrnoException }) => {
        const latencyMs = Math.round(performance.now() - started);
        if (err instanceof DeliveryTimeout) {
          finish({
            outcome: "timeout",
            statusCode: null,
            latencyMs,
            detail: `Destination did not respond within ${req.timeoutMs}ms.`,
            retryAfterMs: null,
          });
          return;
        }
        if (
          receivedHeaders &&
          (err.code === "ECONNRESET" || err.code === "EPIPE")
        ) {
          // The response stream was cut — possibly by our own byte cap; the
          // response close handler records the observed outcome.
          return;
        }
        if (err.code === "EPRIVATE" || /blocked/.test(err.message)) {
          finish({
            outcome: "non_retryable",
            statusCode: null,
            latencyMs,
            detail: `Blocked before send: ${err.message}`,
            retryAfterMs: null,
          });
          return;
        }
        const cause = err.cause?.code;
        finish({
          outcome: "network_error",
          statusCode: null,
          latencyMs,
          detail: `Connection failed before a response arrived: ${err.message}${cause ? ` (${cause})` : ""}`,
          retryAfterMs: null,
        });
      },
    );

    outgoing.end(body);
  });
}
