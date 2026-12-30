import { ModeRoadRage } from "@dashdevil/contracts/protocol";
import type { MultiplayerMode } from "@/game/multiplayer/PairedConnection";
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export const multiplayerPath = (mode: MultiplayerMode) =>
  mode === ModeRoadRage ? "/multiplayer/road-rage" : "/multiplayer/drag-race";

export const adminButton =
  "stepped-panel inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 whitespace-nowrap px-3 py-2 bg-neutral-900 enabled:hover:bg-neutral-800 disabled:cursor-default disabled:opacity-50";
export const adminInput = "w-full min-h-11 bg-neutral-950 px-3 py-2.5 text-neutral-100";
export const adminBack =
  "inline-flex min-h-11 cursor-pointer items-center gap-2 text-neutral-400 hover:text-white";
export const adminEmpty = "px-5 py-12 text-center text-neutral-400";
export const adminError = "my-3 border-l-2 border-red-400 bg-red-950 px-3 py-2.5 text-red-300";
export const adminShell =
  "min-h-dvh bg-neutral-950 p-4 font-sans text-sm text-neutral-100 scheme-dark md:p-8";
export const adminDirectory = "mx-auto max-w-6xl";
export const adminPagination =
  "flex flex-wrap items-center justify-between gap-4 py-4 text-xs text-neutral-400";
export const adminHeader =
  "mt-5 mb-5 flex items-start justify-between gap-3 md:mt-7 md:items-center md:gap-5";
