import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { ConnectionIndicator } from "@/components/ConnectionIndicator";

vi.mock("@/transport/account", () => ({
  connectionOptions: async () => ({ server: "https://game.test" }),
}));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("control samples select color by median and show the latest poor reading", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const el = document.createElement("div");
  const root = createRoot(el);
  for (const [pingSamplesMs, color, label] of [
    [[59.9], "green", "Good Connection"],
    [[60], "yellow", "Stable Connection"],
    [[149.9], "yellow", "Stable Connection"],
    [[150], "red", "150 ms · Poor Connection"],
    [[40, 50, 280], "green", "Good Connection"],
    [[160, 80, 237.6], "red", "238 ms · Poor Connection"],
  ] as const) {
    await act(() =>
      root.render(
        <ConnectionIndicator room={{ status: "Connected", pingSamplesMs: [...pingSamplesMs] }} />,
      ),
    );
    expect(el.textContent).toBe(label);
    expect(el.querySelector(".animate-pulse")?.classList.contains(`text-${color}-400`)).toBe(true);
    expect(Boolean(el.querySelector(".sr-only"))).toBe(color === "green");
  }
  expect(fetch).not.toHaveBeenCalled();
  await act(() => root.unmount());
});

test("menu polls every five seconds, recovers and stops polling in rooms", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const fetch = vi
    .fn()
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue({ status: 204 });
  vi.stubGlobal("fetch", fetch);
  const el = document.createElement("div");
  const root = createRoot(el);
  await act(() => root.render(<ConnectionIndicator />));
  expect(el.textContent).toBe("Disconnected");
  expect(fetch).toHaveBeenCalledWith(
    "https://game.test/api/ping",
    expect.objectContaining({ cache: "no-store" }),
  );
  await act(() => vi.advanceTimersByTimeAsync(5000));
  expect(el.textContent).toBe("Good Connection");
  await act(() => root.render(<ConnectionIndicator room={{ status: "Connected" }} />));
  expect(el.textContent).toBe("");
  await act(() => vi.advanceTimersByTimeAsync(10000));
  expect(fetch).toHaveBeenCalledTimes(2);
  await act(() => root.unmount());
});
