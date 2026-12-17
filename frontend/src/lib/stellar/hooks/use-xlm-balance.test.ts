import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";

const mockGetBalance = vi.fn();

vi.mock("@/lib/stellar/horizon", () => ({
  getAccountBalance: (...args: unknown[]) => mockGetBalance(...args),
}));

import { useXlmBalance } from "./use-xlm-balance";

function createWrapper(queryClient: QueryClient) {
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}

describe("useXlmBalance", () => {
  const walletAddress = "GABC1234567890";
  const network = "testnet";

  beforeEach(() => {
    mockGetBalance.mockReset();
  });

  it("refreshes the displayed balance after a confirmed stake debit without manual refresh", async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    mockGetBalance.mockResolvedValueOnce("100.0000000");

    const { result } = renderHook(
      () => useXlmBalance(walletAddress, network),
      { wrapper: createWrapper(queryClient) },
    );

    await waitFor(() => {
      expect(result.current.balance).toBe("100.0000000");
    });

    // Simulate a confirmed stake debit: the on-chain balance drops and the
    // balance query is invalidated while the balance panel stays mounted.
    mockGetBalance.mockResolvedValueOnce("75.0000000");

    await act(async () => {
      await queryClient.invalidateQueries({
        queryKey: ["xlm-balance", network, walletAddress],
      });
    });

    await waitFor(() => {
      expect(result.current.balance).toBe("75.0000000");
    });

    expect(mockGetBalance).toHaveBeenCalledTimes(2);
  });
});
