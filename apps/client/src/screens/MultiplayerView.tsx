import { ConnectionIndicator } from "@/components/ConnectionIndicator";
import { LeaveConfirmation } from "./LeaveConfirmation";
import { multiplayerNote } from "@/components/ui/styles";
import {
  AdmissionOperationCreate,
  AdmissionOperationJoin,
  type Mode,
  ModeDragRace,
  ModeRoadRage,
  RoomCommandCodeReady,
  RoomCommandCodeRemoveBot,
  RoomCommandCodeReturnToLobby,
  RoomCommandCodeSelectMode,
  RoomCommandCodeStart,
  RoomCommandCodeSummonBot,
  RoomPhaseActive,
  RoomPhaseCountdown,
  RoomPhaseEnded,
  RoomPhaseLobby,
  SeatFlagsBot,
  SeatFlagsConnected,
  SeatFlagsConnectedReady,
  SeatFlagsReady,
  SeatFlagsReserved,
  SeatFlagsReturned,
  WireBooleanFalse,
  WireBooleanTrue,
} from "@dashdevil/contracts/protocol";

import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { Check, ChevronLeft, Copy, LockKeyhole, TriangleAlert, X } from "lucide-react";
import defaults from "@dashdevil/contracts/configuration";
import type {
  MultiplayerMode,
  PairedConnection,
  PairedState,
} from "@/game/multiplayer/PairedConnection";
import { SoundControl } from "@/components/AppHeader";
import { ChatVisibility, MultiplayerChatControl } from "@/components/Chat";
import { Avatar } from "@/components/Avatar";
import { RoundResult } from "@/components/RoundResult";
import { Button } from "@/components/ui/button";
import { Loader } from "@/components/ui/loader";
import { MultiplayerDialog } from "./MultiplayerDialog";

const modeName = (mode: Mode) => (mode === ModeRoadRage ? "Road Rage" : "Drag Race");

interface MultiplayerViewProps {
  mode: MultiplayerMode;
  onBack: () => void;
  onModeChange?: (mode: MultiplayerMode) => void;
  navigationBlocked?: boolean;
  guest?: boolean;
  playerName: string;
  playerAvatar?: string;
  state?: PairedState;
  error?: string;
  clock: number;
  focused: boolean;
  actions?: Pick<PairedConnection, "connect" | "command" | "leave" | "releaseControls">;
  renderRace?: (props: {
    suspended: boolean;
    countdown?: number;
    onLeave: () => void;
  }) => ReactNode;
}

/** Transport-free view shared by the live screen and isolated stories. */
export function MultiplayerView({
  mode,
  onBack,
  onModeChange,
  navigationBlocked = false,
  guest = false,
  playerName,
  playerAvatar,
  state,
  error = "",
  clock,
  focused,
  actions,
  renderRace,
}: MultiplayerViewProps) {
  const [selectedMode, setSelectedMode] = useState(mode);
  const [previousMode, setPreviousMode] = useState(mode);
  if (previousMode !== mode) {
    setPreviousMode(mode);
    setSelectedMode(mode);
  }
  const [code, setCode] = useState("");
  const [copy, setCopy] = useState("");
  const [joinOpen, setJoinOpen] = useState(state?.pending === "Joining room");
  const [confirmLeave, setConfirmLeave] = useState(false);
  const joinButton = useRef<HTMLButtonElement>(null);
  const main = useRef<HTMLElement>(null);
  const room = state?.room;
  const local = state?.identity?.seat ?? 0;
  const host = room?.host === local;
  const connected = state?.status === "Connected";
  const pending = Boolean(state?.pending);
  const eligible = connected && !pending;
  const opponent = room?.seats[1 - local];
  const bot = Boolean(opponent && opponent.flags & SeatFlagsBot);
  // Remote focus is not exposed separately. A bot round skips host readiness.
  const canStart =
    eligible &&
    focused &&
    room?.seats.every((seat, index) => {
      const required = bot && index === local ? SeatFlagsConnected : SeatFlagsConnectedReady;
      return seat.session && (seat.flags & required) === required;
    });
  const vacant = Boolean(opponent && !opponent.session && !(opponent.flags & SeatFlagsReserved));
  const canManageBot = host && room?.phase === RoomPhaseLobby && eligible;
  const ready = Boolean(room && room.seats[local].flags & SeatFlagsReady);
  const inRoom = Boolean(room && state?.identity && state.status !== "Disconnected");
  const finalized = Boolean(state?.outcome && state.outcome.roundId === room?.roundId);
  const returned = Boolean(room && room.seats[local].flags & SeatFlagsReturned);
  const resultKey =
    inRoom && finalized && room?.phase !== RoomPhaseLobby && !returned
      ? `${room!.identity.roomId}:${room!.roundId}`
      : undefined;
  const [readyResult, setReadyResult] = useState<string>();
  const [previousResultKey, setPreviousResultKey] = useState(resultKey);
  if (previousResultKey !== resultKey) {
    setPreviousResultKey(resultKey);
    setReadyResult(undefined);
  }
  const resultWait = useRef<{ key: string; receivedMs: number }>(undefined);
  const outcomeReceivedUs = state?.diagnostics.outcomeReceivedUs;
  const resultDelayMs =
    (state?.context?.presentation.roundOverDelay ?? defaults.presentation.roundOverDelay) * 1000;
  useEffect(() => {
    if (!resultKey) {
      resultWait.current = undefined;
      return;
    }
    if (resultWait.current?.key !== resultKey) {
      resultWait.current = {
        key: resultKey,
        receivedMs: outcomeReceivedUs === undefined ? performance.now() : outcomeReceivedUs / 1000,
      };
    }
    const deadlineMs = resultWait.current.receivedMs + resultDelayMs;
    let timer: ReturnType<typeof setTimeout>;
    const wait = () => {
      const remainingMs = deadlineMs - performance.now();
      if (remainingMs <= 0) setReadyResult(resultKey);
      // Browser timers use signed 32-bit milliseconds. Recheck the monotonic deadline.
      else timer = setTimeout(wait, Math.min(Math.ceil(remainingMs), 2_147_483_647));
    };
    timer = setTimeout(wait, 0);
    return () => clearTimeout(timer);
  }, [resultKey, outcomeReceivedUs, resultDelayMs]);
  const waitingForOther = room?.phase === RoomPhaseEnded && returned;
  const countdown = room?.phase === RoomPhaseCountdown && !finalized;
  const active = room?.phase === RoomPhaseActive;
  const race =
    (countdown ||
      active ||
      (room?.phase === RoomPhaseEnded && !returned) ||
      (finalized && room?.phase !== RoomPhaseLobby && !returned)) &&
    (room?.mode === ModeDragRace || room?.mode === ModeRoadRage);
  const installed = room && state?.roundId === room.roundId && state?.startUs === room.startUs;
  const previewReady = countdown && installed && Boolean(renderRace);
  const remaining = room
    ? Math.max(
        1,
        Math.min(3, Math.ceil((room.startUs - (clock + (state?.clockOffsetUs ?? 0))) / 1e6)),
      )
    : 3;
  const roomError =
    error ||
    (state?.status.startsWith("Unable") ||
    state?.status === "Browser unsupported" ||
    state?.status === "Version mismatch—reload"
      ? state.status
      : "") ||
    state?.notice;
  const [visibleError, setVisibleError] = useState("");
  const errorCount = state?.errors.length ?? 0;
  const presentError = useEffectEvent((message: string) => {
    setJoinOpen(false);
    setVisibleError(message);
  });
  const joinFailure = useEffectEvent(() => joinOpen && !inRoom);
  const clearError = useEffectEvent(() => setVisibleError(""));
  useEffect(() => {
    if (!roomError || pending) {
      clearError();
      return;
    }
    const delay = joinFailure() ? 500 : 0;
    const show = delay ? setTimeout(() => presentError(roomError), delay) : undefined;
    if (!delay) presentError(roomError);
    const hide = setTimeout(() => setVisibleError(""), delay + 2000);
    return () => {
      clearTimeout(show);
      clearTimeout(hide);
    };
  }, [roomError, pending, errorCount]);
  const errorMessage = visibleError && (
    <div
      id="room-error"
      role="alert"
      className="flex items-start justify-center gap-2 text-[12px] leading-[1.7] text-[#f87171] wrap-anywhere"
    >
      <TriangleAlert className="mt-1 size-4 shrink-0" aria-hidden="true" />
      <div className="min-w-0 text-left [&_p+p]:mt-2">
        <p>{visibleError}</p>
        {visibleError.startsWith("Countdown cancelled") && (
          <p>A player left, lost connection, or hid the game.</p>
        )}
      </div>
    </div>
  );
  const shownMode = inRoom ? room!.mode : selectedMode;
  const showJoin = !guest && !inRoom && joinOpen;

  // Admission closes the join dialog even if this room later expires remotely.
  const [previousInRoom, setPreviousInRoom] = useState(inRoom);
  if (previousInRoom !== inRoom) {
    setPreviousInRoom(inRoom);
    if (inRoom) setJoinOpen(false);
    else setConfirmLeave(false);
  }
  // Reset transient confirmation when the server publishes a new outcome.
  const [previousOutcome, setPreviousOutcome] = useState(state?.outcome);
  if (previousOutcome !== state?.outcome) {
    setPreviousOutcome(state?.outcome);
    if (state?.outcome) setConfirmLeave(false);
  }

  useEffect(() => {
    if (!copy) return;
    const timer = setTimeout(() => setCopy(""), 2500);
    return () => clearTimeout(timer);
  }, [copy]);

  const requestLeave = () => {
    actions?.releaseControls();
    setConfirmLeave(true);
  };
  const leave = () => {
    if (room) setSelectedMode(room.mode as MultiplayerMode);
    setJoinOpen(false);
    setCopy("");
    actions?.leave();
    setConfirmLeave(false);
  };
  const startReady = (ready || bot) && host && canStart;
  const toggleReady = () =>
    actions?.command(
      RoomCommandCodeReady,
      room!.mode,
      ready ? WireBooleanFalse : WireBooleanTrue,
      "Confirming readiness",
    );
  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(state?.code ?? "");
      setCopy("Copied");
    } catch {
      setCopy("Select and copy the code");
    }
  };

  return (
    <main
      data-screen="multiplayer"
      data-racing={Boolean(race)}
      ref={main}
      tabIndex={-1}
      className={
        race
          ? "flex h-[var(--app-page-height,100dvh)] items-center justify-center overflow-hidden px-3 py-[clamp(8px,2vh,24px)] bg-neutral-950 text-white"
          : "multiplayer-menu flex min-h-dvh justify-center bg-neutral-950 px-4 text-neutral-50"
      }
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.repeat || event.defaultPrevented) return;
        if (showJoin || confirmLeave) return;
        if (countdown) {
          event.preventDefault();
          requestLeave();
          return;
        }
        if (race) return;
        if (inRoom) requestLeave();
        else if (!pending) onBack();
      }}
    >
      <ChatVisibility
        visible={!race}
        gameplay={Boolean(race)}
        playing={Boolean(countdown || active)}
        pending={pending}
        admissionFailure={
          !pending && roomError ? `${state?.errors.length ?? 0}:${roomError}` : undefined
        }
        roomID={inRoom ? room?.identity.roomId : undefined}
      />
      <section
        className={
          race
            ? "relative flex h-[min(100%,calc(min(560px,100vw_-_48px)*15/14_+_150px))] min-h-0 w-full max-w-[608px] flex-col gap-2 rounded-[24px] border border-neutral-700 p-[clamp(10px,2vw,22px)] has-[.multiplayer-debug]:h-[min(100%,calc(min(560px,100vw_-_48px)*15/14_+_270px))]"
            : `flex w-full min-w-0 flex-col ${inRoom ? "max-w-[640px] gap-4" : "max-w-[600px] gap-[clamp(18px,5vw,42px)]"}`
        }
      >
        {!race && (
          <>
            <header className={inRoom ? "multiplayer-header lobby-header" : "multiplayer-header"}>
              <button
                type="button"
                className="header-icon-button text-neutral-300"
                aria-label={inRoom ? "Leave" : "Back"}
                disabled={!inRoom && pending}
                onClick={inRoom ? requestLeave : onBack}
              >
                <ChevronLeft aria-hidden="true" />
              </button>
              {!inRoom && (
                <>
                  <div className="flex min-w-0 items-center justify-center gap-2 text-sm">
                    <Avatar
                      username={playerName}
                      avatar={playerAvatar}
                      className="size-8 text-xs shrink-0"
                    />
                    <span className="truncate" title={playerName}>
                      {playerName}
                    </span>
                  </div>
                </>
              )}
              <div className="flex items-center justify-end" role="group" aria-label="App controls">
                <SoundControl />
                {!guest && <MultiplayerChatControl />}
              </div>
            </header>
            <div
              className="grid min-w-0 grid-cols-2 items-stretch gap-3"
              role="group"
              aria-label="Multiplayer mode"
            >
              {([2, 1] as const).map((value) => (
                <Button
                  variant="ghost"
                  size="bare"
                  key={value}
                  type="button"
                  className="mode-selector relative whitespace-normal min-h-[154px] rounded-[20px] border border-neutral-700 bg-neutral-900 px-3 py-5 font-heading text-[clamp(23px,4vw,32px)] leading-[1.2] font-light text-neutral-50 opacity-75 aria-pressed:border-neutral-400 aria-pressed:opacity-100 [@media(max-width:520px)]:min-h-[120px] [@media(max-width:520px)]:rounded-[16px] [@media(max-width:520px)]:px-2 [@media(max-width:520px)]:py-4 [@media(max-width:520px)]:text-[23px] [&_svg]:absolute [&_svg]:top-3 [&_svg]:right-3 [&_svg]:size-3 [&_svg]:text-neutral-400"
                  aria-label={modeName(value)}
                  aria-describedby={`multiplayer-mode-caption-${value}`}
                  aria-pressed={shownMode === value}
                  disabled={inRoom ? !host || !eligible || room!.phase !== RoomPhaseLobby : pending}
                  onClick={() => {
                    if (shownMode === value) return;
                    if (inRoom)
                      actions?.command(
                        RoomCommandCodeSelectMode,
                        value,
                        WireBooleanFalse,
                        "Changing mode",
                      );
                    else {
                      setSelectedMode(value);
                      onModeChange?.(value);
                    }
                  }}
                >
                  <span
                    className="sr-only"
                    data-testid={shownMode === value ? "selected-mode" : undefined}
                  >
                    {modeName(value)}
                  </span>
                  <img
                    src={`${import.meta.env.BASE_URL}images/branding/${value === ModeRoadRage ? "road-rage" : "drag-race"}-logo.png`}
                    alt=""
                    className="mx-auto h-24 w-full object-contain [image-rendering:pixelated] [@media(max-width:520px)]:h-20"
                  />
                  <span
                    id={`multiplayer-mode-caption-${value}`}
                    className="text-xs text-neutral-400 font-sans"
                  >
                    {value === ModeRoadRage
                      ? "Be the malice or someone's victim"
                      : "Be #1 to finish a tormented track"}
                  </span>
                  {inRoom && !host && shownMode === value && <LockKeyhole aria-hidden="true" />}
                </Button>
              ))}
            </div>
          </>
        )}
        {!inRoom ? (
          <div className="room-admission flex flex-col gap-7">
            <div className="lobby-road">
              <img
                src={`${import.meta.env.BASE_URL}images/design/multiplayer-road-pixel.png`}
                alt=""
              />
            </div>
            <div className="flex flex-col">
              <Button
                variant="multiplayer"
                size="multiplayer"
                aria-label={state?.pending === "Creating room" ? "Creating…" : "Create Room"}
                aria-describedby="create-room-caption"
                disabled={!state || pending}
                onClick={() => void actions?.connect(AdmissionOperationCreate, "", selectedMode)}
              >
                <span className="min-w-0 text-left text-xl">
                  <span className="flex items-center gap-2">
                    {state?.pending === "Creating room" && <Loader size="sm" />}
                    {state?.pending === "Creating room" ? "Creating…" : "Create Room"}
                  </span>
                  <span
                    id="create-room-caption"
                    className="block normal-case text-xs text-neutral-600 font-sans"
                  >
                    {guest ? "Practice against a bot." : "Host your lobby. Invite a fellow omen."}
                  </span>
                </span>
              </Button>
              <Button
                ref={joinButton}
                variant="multiplayer"
                size="multiplayer"
                aria-label={guest ? "Login to join devils" : "Join Room"}
                aria-describedby={guest ? undefined : "join-room-caption"}
                disabled={guest || !state || pending}
                onClick={() => setJoinOpen(true)}
              >
                <span className="min-w-0 text-left text-xl">
                  {guest ? "Login to join devils" : "Join Room"}
                  {!guest && (
                    <span
                      id="join-room-caption"
                      className="mode-caption block normal-case text-xs text-neutral-600 font-sans"
                    >
                      Got a code? Complete the ritual here.
                    </span>
                  )}
                </span>
              </Button>
            </div>
          </div>
        ) : (
          <>
            {!race && (
              <>
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0 text-[11px] leading-4 text-neutral-400" role="status">
                    <p data-testid="connection-state" className="hidden">
                      {state?.status}
                    </p>
                    <p className="min-h-4">{state?.pending && `${state.pending}…`}</p>
                  </div>
                  {!guest && (
                    <div className="room-code-control grid shrink-0 grid-cols-[auto_1fr] items-center gap-x-2 sm:gap-x-3">
                      <p className="text-right text-[9px] uppercase tracking-widest text-neutral-400">
                        Room code
                      </p>
                      <div className="flex items-center justify-between border border-neutral-700 pl-2 sm:pl-3 font-heading tracking-widest [&_svg]:size-4">
                        <span
                          className="select-all text-xl"
                          data-testid="room-code"
                          aria-label="Room code"
                        >
                          {state?.code}
                        </span>
                        <button
                          type="button"
                          className="header-icon-button"
                          aria-label="Copy room code"
                          onClick={() => void copyCode()}
                        >
                          {copy === "Copied" ? (
                            <Check aria-hidden="true" />
                          ) : (
                            <Copy aria-hidden="true" />
                          )}
                        </button>
                      </div>
                      <p
                        className="col-span-2 h-5 text-right text-[10px] leading-tight text-neutral-400"
                        role="status"
                      >
                        {copy}
                      </p>
                    </div>
                  )}
                </div>
                <ul className="lobby-matchup" aria-label="Players">
                  {[room!.host, 1 - room!.host].map((index) => {
                    const seat = room!.seats[index];
                    return (
                      <li key={index} className="relative flex min-w-0 items-center gap-2 sm:gap-3">
                        <div className="size-8 shrink-0 sm:size-10">
                          {seat.session > 0 ? (
                            <Avatar
                              username={seat.name}
                              avatar={seat.avatar}
                              bot={Boolean(seat.flags & SeatFlagsBot)}
                              className="size-full"
                            />
                          ) : (
                            <Avatar username="?" className="size-full" />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex min-w-0 items-center gap-1 text-sm">
                            <span
                              className="lobby-player-name min-w-0 truncate"
                              title={seat.session ? seat.name : undefined}
                              tabIndex={seat.session ? 0 : undefined}
                            >
                              {seat.session ? seat.name : "??"}
                              {seat.session > 0 && (
                                <span className="lobby-full-name" aria-hidden="true">
                                  {seat.name}
                                </span>
                              )}
                            </span>
                            {seat.session > 0 &&
                              (index === local || Boolean(seat.flags & SeatFlagsBot)) && (
                                <span className="shrink-0 text-[10px] text-neutral-400">
                                  {index === local ? "(You)" : "(Bot)"}
                                </span>
                              )}
                          </div>
                          <span className="flex min-h-8 items-start gap-1 text-[11px] leading-4 text-neutral-400">
                            {seat.session > 0 && Boolean(seat.flags & SeatFlagsReady) && (
                              <Check className="size-3 shrink-0" aria-hidden="true" />
                            )}
                            {!seat.session
                              ? seat.flags & SeatFlagsReserved
                                ? "Reconnecting…"
                                : "Waiting for player"
                              : !(seat.flags & SeatFlagsConnected)
                                ? "Reconnecting…"
                                : seat.flags & SeatFlagsReady
                                  ? "Ready"
                                  : "Not ready"}
                          </span>
                        </div>
                        {index !== local && host && room?.phase === RoomPhaseLobby && bot && (
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label="Remove Bot"
                            title="Remove Bot"
                            disabled={!canManageBot}
                            onClick={() =>
                              actions?.command(
                                RoomCommandCodeRemoveBot,
                                room.mode,
                                WireBooleanFalse,
                                "Removing bot",
                              )
                            }
                          >
                            <X aria-hidden="true" />
                          </Button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
            {race ? (
              renderRace && (!countdown || previewReady) ? (
                renderRace({
                  suspended:
                    countdown || confirmLeave || navigationBlocked || state?.status !== "Connected",
                  countdown: countdown ? remaining : undefined,
                  onLeave: requestLeave,
                })
              ) : (
                <div className="grid flex-1 place-content-center gap-3 text-center" role="status">
                  {countdown && connected && (
                    <p
                      className="py-4 text-center font-heading text-[144px] leading-none font-light"
                      data-testid="countdown"
                    >
                      {remaining}
                    </p>
                  )}
                  <p data-testid="connection-state" className="hidden">
                    {!connected ? state?.status : countdown ? "Preparing round…" : "Synchronizing…"}
                  </p>
                  <Button variant="text" onClick={requestLeave}>
                    Leave
                  </Button>
                </div>
              )
            ) : (
              <div className="lobby-readiness">
                <Button
                  variant="multiplayer"
                  size="multiplayer"
                  className="compact-action lobby-primary"
                  aria-describedby="lobby-readiness-help"
                  disabled={
                    !opponent?.session ||
                    waitingForOther ||
                    !eligible ||
                    !focused ||
                    ((ready || bot) && !startReady)
                  }
                  onClick={
                    startReady
                      ? () =>
                          actions?.command(
                            RoomCommandCodeStart,
                            room!.mode,
                            WireBooleanFalse,
                            "Starting round",
                          )
                      : toggleReady
                  }
                >
                  {startReady || bot
                    ? "Start round"
                    : ready
                      ? host
                        ? "Waiting for player…"
                        : "Waiting for host"
                      : "Ready"}
                </Button>
                <p id="lobby-readiness-help" className="lobby-readiness-help" role="status">
                  {waitingForOther
                    ? "Waiting for player to return…"
                    : !opponent?.session
                      ? "Rival slot empty."
                      : bot
                        ? "Your bot is ready. Hit start!"
                        : !ready
                          ? "Mark yourself ready for the starting line!"
                          : startReady
                            ? "Both players are ready. Start the round!"
                            : host
                              ? "Waiting for your rival to get ready."
                              : "Waiting for your host to start the round."}
                </p>
              </div>
            )}
            {!race && (
              <div className="lobby-feedback">
                {host && room?.phase === RoomPhaseLobby && vacant && (
                  <Button
                    variant="text"
                    disabled={!canManageBot}
                    onClick={() =>
                      actions?.command(
                        RoomCommandCodeSummonBot,
                        room.mode,
                        WireBooleanFalse,
                        "Summoning bot",
                      )
                    }
                  >
                    Summon Bot
                  </Button>
                )}
                {ready && !bot && !waitingForOther && (
                  <Button variant="text" disabled={!eligible} onClick={toggleReady}>
                    Cancel Ready
                  </Button>
                )}
                {!pending && errorMessage}
              </div>
            )}
            {import.meta.env.VITE_MULTIPLAYER_DEBUG === "true" && (
              <div className="multiplayer-debug max-h-[min(120px,20dvh)] shrink-0 overflow-auto border-t border-dashed border-neutral-600 pt-2">
                {(countdown || active) && (
                  <p className="text-sm text-neutral-400">
                    Round time: <span data-testid="round-time">{state?.timeUs ?? 0}</span>
                  </p>
                )}
                <details>
                  <summary className="cursor-pointer text-sm text-neutral-400">
                    Connection details
                  </summary>
                  <pre className="text-xs overflow-auto" data-testid="room-evidence">
                    {JSON.stringify(
                      {
                        roundId: state?.roundId,
                        startUs: state?.startUs,
                        timeUs: state?.timeUs,
                        seed: state?.seed,
                        context: state?.context,
                        objects: state?.objects,
                        contact: state?.contact,
                        cars: state?.cars,
                        identity: state?.identity,
                        roomRevision: room!.revision,
                        diagnostics: state?.diagnostics,
                        verified: state?.verified,
                        errors: state?.errors,
                        baselineBytes: state?.baselineBytes,
                      },
                      null,
                      2,
                    )}
                  </pre>
                </details>
              </div>
            )}
          </>
        )}
        {!inRoom && !showJoin && !pending && errorMessage}
        {!race && !showJoin && <ConnectionIndicator room={inRoom ? state : undefined} />}
        {inRoom && (countdown || active) && !finalized && (
          <div className="shrink-0">
            <ConnectionIndicator room={state} />
          </div>
        )}
        <MultiplayerDialog
          open={Boolean(resultKey && readyResult === resultKey)}
          title="Round Over"
          modal={false}
          description="The multiplayer round has ended."
          variant="result"
          returnFocus={main}
        >
          {state?.outcome && (
            <RoundResult outcome={state.outcome} local={local} identities={state.room?.racers} />
          )}
          <Button
            variant="multiplayer"
            className="compact-action result-return mt-4"
            disabled={!eligible || room?.phase !== RoomPhaseEnded}
            onClick={() =>
              actions?.command(
                RoomCommandCodeReturnToLobby,
                room!.mode,
                WireBooleanFalse,
                "Returning to lobby",
              )
            }
          >
            Return to Lobby
          </Button>
        </MultiplayerDialog>
      </section>
      <MultiplayerDialog
        open={showJoin}
        title={pending ? "Joining" : "Join room"}
        description={
          pending
            ? "Connecting to your friend’s room."
            : "Enter your friend’s four-digit room code."
        }
        onDismiss={pending ? undefined : () => setJoinOpen(false)}
        dismissOutside={!pending}
        returnFocus={joinButton}
      >
        {pending ? (
          <div className="grid min-h-[152px] place-items-center" role="status">
            <Loader />
            <span className="sr-only">Joining room…</span>
          </div>
        ) : (
          <>
            <Button
              variant="ghost"
              size="bare"
              type="button"
              className="absolute top-2 right-2 grid size-11 place-items-center rounded-[12px] text-neutral-400 hover:bg-neutral-800 hover:text-neutral-50 [&_svg]:size-[18px]"
              aria-label="Close join dialog"
              onClick={() => setJoinOpen(false)}
            >
              <X aria-hidden="true" />
            </Button>
            <form
              className="flex flex-col gap-4 [&_label]:text-[11px] [&_label]:text-neutral-400"
              onSubmit={(event) => {
                event.preventDefault();
                if (/^\d{4}$/.test(code) && !pending && state)
                  void actions?.connect(AdmissionOperationJoin, code);
              }}
            >
              <label className="sr-only" htmlFor="room-code">
                Room code
              </label>
              <input
                id="room-code"
                className="min-h-[70px] w-full rounded-[10px] border border-neutral-600 bg-neutral-900 p-3 text-center text-[24px] tracking-[8px] text-neutral-50 placeholder:text-[16px] placeholder:tracking-normal placeholder:text-neutral-400 aria-invalid:border-[#f87171] focus-visible:outline-2 focus-visible:outline-offset-[5px] focus-visible:outline-neutral-50"
                type="text"
                inputMode="numeric"
                pattern="[0-9]{4}"
                maxLength={4}
                autoComplete="off"
                autoFocus
                placeholder="Enter code"
                value={code}
                onChange={(event) => setCode(event.target.value.replace(/[^0-9]/g, ""))}
              />
              <Button variant="multiplayer" size="lg" disabled={!state || !/^\d{4}$/.test(code)}>
                Join Room
              </Button>
            </form>
          </>
        )}
        <ConnectionIndicator />
      </MultiplayerDialog>
      <LeaveConfirmation
        open={confirmLeave && inRoom && (!race || !state?.outcome)}
        multiplayer
        description="Confirm before leaving your multiplayer room."
        onCancel={() => setConfirmLeave(false)}
        onConfirm={leave}
        returnFocus={main}
      >
        <p className="text-center text-[12px] leading-[1.8] text-neutral-300">
          {countdown
            ? "Leaving cancels the countdown for both players."
            : !race
              ? "You’ll return to the multiplayer screen."
              : room!.seats[1 - local].flags & SeatFlagsConnected
                ? "Leaving forfeits this round to the connected opponent."
                : "Leaving abandons this round while the opponent is disconnected."}
        </p>
        {!race && host && !bot && Boolean(opponent?.session) && (
          <p className={multiplayerNote}>{room!.seats[1 - local].name} becomes the host.</p>
        )}
      </LeaveConfirmation>
    </main>
  );
}
