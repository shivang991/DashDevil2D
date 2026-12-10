import { connectionOptions } from "../../src/transport/account";
import { afterEach, expect, test, vi } from "vitest";
import { PairedConnection } from "../../src/game/multiplayer/PairedConnection";

afterEach(() => vi.unstubAllEnvs());

test("certificate pins require development and an exact trusted host", () => {
  const options = {
    server: "https://192.168.1.42:8443",
    certificateHash: [1],
    development: true,
    trustedHosts: ["192.168.1.42"],
  };
  const connect = (overrides = {}) => new PairedConnection({ ...options, ...overrides }, () => {});
  expect(() => connect()).not.toThrow();
  expect(() => connect({ development: false })).toThrow("trusted development host");
  expect(() => connect({ trustedHosts: [] })).toThrow("trusted development host");
  expect(() => connect({ trustedHosts: ["192.168.1.4"] })).toThrow("trusted development host");
  expect(() => connect({ server: "http://192.168.1.42:8443" })).toThrow("HTTPS server required");
  expect(() =>
    connect({ server: "https://127.0.0.1:8443", trustedHosts: undefined }),
  ).not.toThrow();
  expect(() => connect({ server: "https://[::1]:8443", trustedHosts: undefined })).not.toThrow();
});

test("an explicit backend overrides discovery and production defaults", async () => {
  vi.stubEnv("VITE_BACKEND_ORIGIN", "https://api.example.com:8443");
  for (const development of [true, false]) {
    vi.stubEnv("DEV", development);
    await expect(connectionOptions()).resolves.toEqual({ server: "https://api.example.com:8443" });
  }
});

test.each([
  "",
  "http://api.example.com",
  "https://api.example.com/path",
  "https://a@b",
  "https://host?",
  "https://host#",
  "https://host:99999",
])("rejects invalid explicit backend %j", async (value) => {
  vi.stubEnv("VITE_BACKEND_ORIGIN", value);
  await expect(connectionOptions()).rejects.toThrow("VITE_BACKEND_ORIGIN");
});

test("production defaults to the page origin", async () => {
  vi.stubEnv("VITE_BACKEND_ORIGIN", undefined);
  vi.stubEnv("DEV", false);
  await expect(connectionOptions()).resolves.toEqual({ server: location.origin });
});
