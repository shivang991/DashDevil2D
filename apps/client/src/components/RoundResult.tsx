import {
  type Outcome,
  OutcomeResultAbandoned,
  OutcomeResultTie,
} from "@dashdevil/contracts/protocol";
import type { RacerIdentity } from "@dashdevil/contracts/protocol";
import { Avatar } from "./Avatar";

export function RoundResult({
  outcome,
  local,
  identities,
}: {
  outcome: Outcome;
  local: number;
  identities?: RacerIdentity[];
}) {
  const neutral = outcome.result >= 2;
  const result =
    outcome.result === OutcomeResultAbandoned
      ? "Round Abandoned"
      : outcome.result === OutcomeResultTie
        ? "Tie"
        : outcome.result === local
          ? "You Won"
          : "You Lost";
  const seats = neutral ? [1 - local, local] : [outcome.result];

  return (
    <div className="flex flex-col items-center">
      <div
        className={`relative flex w-32 landscape:max-lg:hidden justify-center ${neutral ? "mt-4 h-24 items-center" : "mt-4 h-28 items-end"}`}
        aria-hidden="true"
      >
        {!neutral && (
          <svg
            viewBox="0 0 24 18"
            className="absolute top-0 left-1/2 size-8 -translate-x-1/2 text-[#d9bc66]"
            fill="currentColor"
            shapeRendering="crispEdges"
          >
            <path d="M0 2h4v4h4V0h8v6h4V2h4v12h-4v4H4v-4H0z" />
          </svg>
        )}
        {seats.map((seat) => (
          <div
            key={seat}
            className={`grid [place-items:end_center] overflow-hidden rounded-full border-2 border-[#d2d0ca] bg-[#242424] ${neutral ? "absolute size-[80px] first:left-0 last:right-0" : "relative size-[80px]"}`}
          >
            <Avatar
              className="h-full w-full border-0 bg-transparent text-2xl"
              imageClassName="object-bottom"
              username={identities?.[seat]?.name ?? `Player_${seat + 1}`}
              avatar={identities?.[seat]?.avatar}
              bot={Boolean(identities?.[seat]?.bot)}
            />
          </div>
        ))}
      </div>
      {!neutral && (
        <p className="mt-2 landscape:max-lg:hidden text-xs uppercase text-neutral-400">
          {identities?.[outcome.result]?.name ?? `Player_${outcome.result + 1}`}
        </p>
      )}
      <p
        className="mt-4 landscape:max-lg:mt-1 landscape:max-lg:text-xl font-heading text-[28px] leading-[1.1] font-light text-[#e2dfda]"
        role="status"
      >
        {result}
      </p>

      <ol
        aria-label="Finishing order"
        className="mt-4 landscape:max-lg:mt-2 w-full divide-y divide-neutral-700 border-t border-neutral-700"
      >
        {(neutral ? [0, 1] : [outcome.result, 1 - outcome.result]).map((seat, index) => (
          <li key={seat} className="flex min-h-10 items-center gap-2 text-left">
            <span className="w-9 shrink-0 font-heading text-xl text-neutral-400">
              {neutral ? "—" : `0${index + 1}`}
            </span>
            <span className="min-w-0 wrap-anywhere text-xs uppercase">
              {identities?.[seat]?.name ?? `Player_${seat + 1}`}
            </span>
            {(seat === local || Boolean(identities?.[seat]?.bot)) && (
              <small className="text-[10px] text-neutral-400">
                {seat === local ? "You" : "Bot"}
              </small>
            )}
          </li>
        ))}
      </ol>
      <pre hidden data-testid="outcome-evidence">
        {JSON.stringify(outcome)}
      </pre>
    </div>
  );
}
