import type { LongDriveInput as DrivingState } from "@dashdevil/simulation/longDrive";

export interface InputAvailability {
  status: "countdown" | "playing" | "gameover";
  paused: boolean;
  restartable: boolean;
  suspended?: boolean;
}
const movements = new Map<string, "left" | "right" | "accelerate">([
  ["ArrowLeft", "left"],
  ["a", "left"],
  ["ArrowRight", "right"],
  ["d", "right"],
  ["ArrowUp", "accelerate"],
  ["w", "accelerate"],
] as const);
const interactive =
  'button,input,textarea,select,a[href],[contenteditable]:not([contenteditable="false"]),[role="button"]';
export class LongDriveInput {
  private active = new Map<string, "left" | "right" | "accelerate">();
  private disposed = false;
  private readonly surface: HTMLElement;
  private readonly availability: () => InputAvailability;
  private readonly command: (command: "pause" | "restart") => void;
  private readonly onPlay?: () => void;
  constructor(
    surface: HTMLElement,
    availability: () => InputAvailability,
    command: (command: "pause" | "restart") => void,
    onPlay?: () => void,
  ) {
    this.surface = surface;
    this.availability = availability;
    this.command = command;
    this.onPlay = onPlay;
    window.addEventListener("keydown", this.keyDown);
    window.addEventListener("keyup", this.keyUp);
    window.addEventListener("blur", this.clear);
    document.addEventListener("visibilitychange", this.visibility);
    document.addEventListener("focusin", this.focusIn);
  }
  read(): DrivingState {
    if (this.disposed || !this.eligibleMovement()) return {};
    const held = [...this.active.values()];
    const steering = held.filter((value) => value !== "accelerate").at(-1);
    return { steering, accelerating: held.includes("accelerate") };
  }
  setControl(source: string, movement: "left" | "right" | "accelerate", down: boolean): void {
    if (!down) this.active.delete(source);
    else if (this.eligibleMovement()) {
      this.active.set(source, movement);
      this.onPlay?.();
    }
  }
  clear = (): void => {
    this.active.clear();
  };
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    window.removeEventListener("keydown", this.keyDown);
    window.removeEventListener("keyup", this.keyUp);
    window.removeEventListener("blur", this.clear);
    document.removeEventListener("visibilitychange", this.visibility);
    document.removeEventListener("focusin", this.focusIn);
    this.active.clear();
  }
  private focused(): boolean {
    return document.activeElement === this.surface;
  }
  private eligibleMovement(): boolean {
    const available = this.availability();
    return (
      this.focused() && !available.suspended && available.status === "playing" && !available.paused
    );
  }
  private readonly keyDown = (event: KeyboardEvent) => {
    const key = event.key;
    const movement = movements.get(key);
    if (!movement && key !== " " && key !== "Enter") return;
    const available = this.availability();
    const nativeTarget = event.target instanceof Element && event.target.closest(interactive);
    const focused = this.focused() && !nativeTarget && !available.suspended;
    const usable =
      focused &&
      (movement
        ? available.status === "playing" && !available.paused
        : key === " "
          ? available.status === "playing"
          : available.status === "gameover" && available.restartable);
    if (usable) event.preventDefault();
    // The browser marks held-key repeats even when keyup happened elsewhere.
    // A nonrepeat keydown is fresh and must recover after an undelivered keyup.
    if (!usable || event.repeat) return;
    if (movement) {
      this.active.set(key, movement);
      this.onPlay?.();
    } else this.command(key === " " ? "pause" : "restart");
  };
  private readonly keyUp = (event: KeyboardEvent) => {
    this.active.delete(event.key);
  };
  private readonly visibility = () => {
    if (document.hidden) this.clear();
  };
  private readonly focusIn = () => {
    if (!this.focused()) this.clear();
  };
}
