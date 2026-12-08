import { useEffect, useState } from "react";
import type { PairedState } from "@/game/multiplayer/PairedConnection";
import { connectionOptions } from "@/transport/account";

type Samples = readonly number[] | null;

export function ConnectionIndicator({
  room,
}: {
  room?: Pick<PairedState, "status" | "pingSamplesMs">;
}) {
  if (!room) return <MenuPing />;
  return <Indicator samples={room.status === "Connected" ? (room.pingSamplesMs ?? []) : null} />;
}

function MenuPing() {
  const [samples, setSamples] = useState<Samples>([]);
  useEffect(() => {
    const controller = new AbortController();
    let server: string | undefined;
    async function ping() {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(4500)]);
      try {
        server ??= (await connectionOptions(signal)).server;
        signal.throwIfAborted();
        const start = performance.now();
        const response = await fetch(`${server}/api/ping`, { cache: "no-store", signal });
        if (response.status !== 204) throw new Error("Ping failed");
        const ms = performance.now() - start;
        if (!controller.signal.aborted) setSamples((prev) => [...(prev ?? []).slice(-2), ms]);
      } catch {
        if (!controller.signal.aborted) setSamples(null);
      }
    }
    void ping();
    const timer = setInterval(ping, 5000);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, []);
  return <Indicator samples={samples} />;
}

function Indicator({ samples }: { samples: Samples }) {
  if (samples?.length === 0) return <div className="h-4" aria-hidden="true" />;
  const sorted = samples && [...samples].sort((a, b) => a - b);
  const ping =
    sorted?.length === 2
      ? (sorted[0] + sorted[1]) / 2
      : (sorted?.[Math.floor(sorted.length / 2)] ?? Infinity);
  const color = ping < 60 ? "text-green-400" : ping < 150 ? "text-yellow-400" : "text-red-400";
  const label = !samples
    ? "Disconnected"
    : ping < 60
      ? ""
      : ping < 150
        ? "Stable Connection"
        : `${Math.round(samples[samples.length - 1])} ms · Poor Connection`;
  return (
    <div className="flex h-4 items-center justify-center gap-2 text-xs text-[#aaa9a6]">
      <span
        aria-hidden="true"
        className={`size-1.5 animate-pulse bg-current outline outline-offset-3 outline-current/20 ${color}`}
      />
      {label || <span className="sr-only">Good Connection</span>}
    </div>
  );
}
