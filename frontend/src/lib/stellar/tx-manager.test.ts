import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { TransactionManager } from "./tx-manager";

describe("TransactionManager concurrent confirmations", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("tracks two unrelated actions by hash and gives each its own terminal status", async () => {
    const manager = new TransactionManager();

    const fastHash = "fast-hash";
    const slowHash = "slow-hash";

    const fastPromise = manager.track(fastHash, async () => "SUCCESS");
    const slowPromise = manager.track(slowHash, async () => {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      return "FAILED";
    });

    expect(manager.getStatus(fastHash)).toBe("PENDING");
    expect(manager.getStatus(slowHash)).toBe("PENDING");

    await vi.advanceTimersByTimeAsync(0);
    await expect(fastPromise).resolves.toBe("SUCCESS");
    expect(manager.getStatus(fastHash)).toBe("SUCCESS");
    expect(manager.getStatus(slowHash)).toBe("PENDING");

    await vi.advanceTimersByTimeAsync(1000);
    await expect(slowPromise).resolves.toBe("FAILED");
    expect(manager.getStatus(slowHash)).toBe("FAILED");
    expect(manager.getStatus(fastHash)).toBe("SUCCESS");
  });
});

describe("TransactionManager network-aware explorer links", () => {
  const hash = "abc123";

  it("links testnet receipts to the testnet explorer", () => {
    const manager = new TransactionManager({ network: "TESTNET" });
    expect(manager.getExplorerUrl(hash)).toBe(
      `https://stellar.expert/explorer/testnet/tx/${hash}`
    );
  });

  it("avoids a misleading public explorer link on local networks", () => {
    const manager = new TransactionManager({ network: "LOCAL" });
    expect(manager.getExplorerUrl(hash)).toBeNull();
  });
});
