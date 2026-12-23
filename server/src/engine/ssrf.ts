import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

/**
 * SSRF protection for user-configured destination URLs.
 *
 * Three layers (documented honestly — this is defense in depth, not a
 * formal proof):
 *  1. Validation time (destination create/update): scheme must be
 *     http/https, no credentials, and the hostname — whether an IP
 *     literal or a DNS name — must not resolve into loopback,
 *     private, link-local, unique-local or unspecified space.
 *  2. Request time: the hostname is re-resolved immediately before each
 *     delivery attempt and checked again. This closes the common
 *     rebinding window between validation and first delivery, and
 *     catches DNS changes later; the residual window is the request
 *     itself.
 *  3. Redirects: never followed — a 3xx is a terminal non-retryable
 *     failure, so a destination cannot bounce a delivery into internal
 *     space.
 *
 * allowPrivateDestinationHosts=true (local dev and tests only) skips the
 * private-range checks. The deployed demo keeps it off and additionally
 * restricts destinations to the simulated endpoints.
 */

export class UnsafeDestinationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnsafeDestinationError";
  }
}

interface Address {
  address: string;
  family: number;
}

function ipv4Private(a: string): boolean {
  const [o1, o2] = a.split(".").map(Number);
  if (o1 === 0 || o1 === 10 || o1 === 127) return true; // 0/8, 10/8, loopback
  if (o1 === 169 && o2 === 254) return true; // link-local incl. cloud metadata
  if (o1 === 172 && o2 >= 16 && o2 <= 31) return true; // private
  if (o1 === 192 && o2 === 168) return true; // private
  if (o1 === 100 && o2 >= 64 && o2 <= 127) return true; // CGNAT
  if (o1 >= 224) return true; // multicast + reserved
  return false;
}

function ipv6Private(a: string): boolean {
  const lower = a.toLowerCase();
  const head = lower.split(":")[0];
  if (lower === "::" || lower === "::1") return true; // unspecified, loopback
  if (lower.startsWith("fe80")) return true; // link-local
  if (lower.startsWith("fc") || lower.startsWith("fd")) return true; // ULA fc00::/7
  const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/); // v4-mapped
  if (mapped) return ipv4Private(mapped[1]);
  if (head.length === 4 && parseInt(head.slice(0, 2), 16) === 0x64) return true; // 2001:db8-ish? keep: deprecated site-local 0x fec0::
  if (lower.startsWith("fec0")) return true; // deprecated site-local
  return false;
}

export function isPrivateAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return ipv4Private(address);
  if (family === 6) return ipv6Private(address);
  return true; // not an IP we understand — refuse
}

async function resolveAll(host: string): Promise<Address[]> {
  // Node's lookup with all:true honors /etc/hosts, unlike dns.resolve.
  return lookup(host, { all: true, verbatim: true });
}

/** Validation-time check. Throws UnsafeDestinationError. */
export async function assertSafeDestinationUrl(
  url: string,
  allowPrivate: boolean,
): Promise<void> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new UnsafeDestinationError("Destination URL is not a valid absolute URL.");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new UnsafeDestinationError(
      "Destination URL must use http or https.",
    );
  }
  if (parsed.username || parsed.password) {
    throw new UnsafeDestinationError(
      "Credentials in the destination URL are not supported; configure custom headers instead.",
    );
  }
  if (allowPrivate) return;

  const host = parsed.hostname;
  if (isIP(host)) {
    if (isPrivateAddress(host)) {
      throw new UnsafeDestinationError(
        "Destination points at a loopback, private or link-local address.",
      );
    }
    return;
  }
  let addresses: Address[];
  try {
    addresses = await resolveAll(host);
  } catch {
    throw new UnsafeDestinationError(
      "Destination hostname does not resolve.",
    );
  }
  if (addresses.length === 0) {
    throw new UnsafeDestinationError("Destination hostname does not resolve.");
  }
  for (const { address } of addresses) {
    if (isPrivateAddress(address)) {
      throw new UnsafeDestinationError(
        `Destination hostname resolves to a private address (${address}).`,
      );
    }
  }
}

/**
 * Request-time re-resolution guard. Returns the reason the request must
 * be blocked, or null when the address set is acceptable.
 */
export async function requestTimeAddressCheck(
  url: string,
  allowPrivate: boolean,
): Promise<string | null> {
  if (allowPrivate) return null;
  const host = new URL(url).hostname;
  try {
    const addresses = await resolveAll(host);
    for (const { address } of addresses) {
      if (isPrivateAddress(address)) {
        return `Destination resolved to a private address (${address}) at request time.`;
      }
    }
    return null;
  } catch {
    return "Destination hostname no longer resolves.";
  }
}
