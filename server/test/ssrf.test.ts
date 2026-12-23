import { describe, expect, it } from "vitest";
import {
  assertSafeDestinationUrl,
  isPrivateAddress,
  requestTimeAddressCheck,
  UnsafeDestinationError,
} from "../src/engine/ssrf.js";

/**
 * The SSRF guard with private hosts DISALLOWED (production posture).
 * Rejections use IP literals and the reserved `.invalid` TLD so the suite
 * never touches a real network beyond the loopback DNS resolution of
 * `localhost`.
 */

async function expectUnsafe(url: string): Promise<string> {
  try {
    await assertSafeDestinationUrl(url, false);
    throw new Error(`expected ${url} to be rejected`);
  } catch (err) {
    if (err instanceof UnsafeDestinationError) return err.message;
    throw err;
  }
}

describe("destination URL validation (SSRF)", () => {
  it("rejects loopback, private, link-local and unique-local literals", async () => {
    await expectUnsafe("http://127.0.0.1:8080/hook");
    await expectUnsafe("http://10.1.2.3/hook");
    await expectUnsafe("http://172.16.0.9/hook");
    await expectUnsafe("http://192.168.1.5/hook");
    await expectUnsafe("http://169.254.169.254/latest/meta-data/");
    await expectUnsafe("http://0.0.0.0/hook");
    await expectUnsafe("http://100.64.1.1/hook");
    await expectUnsafe("http://[::1]/hook");
    await expectUnsafe("http://[fe80::1]/hook");
    await expectUnsafe("http://[fc00::5]/hook");
    await expectUnsafe("http://[fd12::5]/hook");
    await expectUnsafe("http://[::ffff:127.0.0.1]/hook");
  });

  it("rejects localhost by resolving it, not by name matching", async () => {
    // localhost resolves to 127.0.0.1/::1 on every real system.
    const msg = await expectUnsafe("http://localhost/hook");
    expect(msg).toMatch(/private address|loopback/i);
  });

  it("rejects unresolvable hostnames instead of attempting delivery", async () => {
    const msg = await expectUnsafe("http://undropped-no-such-host.invalid/hook");
    expect(msg).toMatch(/resolve/i);
  });

  it("rejects non-http schemes and embedded credentials", async () => {
    await expectUnsafe("ftp://example.com/hook");
    await expectUnsafe("javascript:alert(1)");
    await expectUnsafe("file:///etc/passwd");
    await expectUnsafe("https://user:pass@example.com/hook");
    await expectUnsafe("not a url at all");
  });

  it("recognizes private addresses directly", () => {
    expect(isPrivateAddress("127.0.0.1")).toBe(true);
    expect(isPrivateAddress("8.8.8.8")).toBe(false);
    expect(isPrivateAddress("::1")).toBe(true);
    expect(isPrivateAddress("2606:4700::6810:85e5")).toBe(false);
  });

  it("request-time check refuses a destination that re-resolved to private space", async () => {
    const reason = await requestTimeAddressCheck("http://localhost/hook", false);
    expect(reason).toMatch(/private address/);
    expect(await requestTimeAddressCheck("http://localhost/hook", true)).toBeNull();
  });

  it("local-dev mode (allowPrivate) accepts loopback so tests can run", async () => {
    await assertSafeDestinationUrl("http://127.0.0.1:9/hook", true);
  });
});
