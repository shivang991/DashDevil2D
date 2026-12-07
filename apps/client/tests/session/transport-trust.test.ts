import { expect, test } from "vitest";
import { PairedConnection } from "../../src/game/multiplayer/PairedConnection";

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
