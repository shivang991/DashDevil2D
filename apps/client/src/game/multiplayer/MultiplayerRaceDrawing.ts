import {
  type Context,
  ModeDragRace,
  ObjectFlagsKindMask,
  ObjectFlagsSharedConsumed,
  ObjectFlagsSpentPlayer1,
  ObjectKindCoin,
  ObjectKindHeart,
  ObjectKindObstacle,
} from "@dashdevil/contracts/protocol";

import type { RaceSession } from "./RaceSession";
import { drawRoadScenery, drawSprite } from "@/lib/renderUtils";

type DrawingFrame = Pick<
  ReturnType<RaceSession["frame"]>,
  "cars" | "renderedCars" | "objects" | "damageAtUs" | "timeUs"
>;

/** The synchronized three-second countdown spends its first 1.5s revealing the grid. */
export function countdownReveal(remainingUs: number, reducedMotion = false): number {
  if (reducedMotion) return 1;
  const progress = Math.max(0, Math.min(1, (3_000_000 - remainingUs) / 1_500_000));
  return progress * progress * (3 - 2 * progress);
}

/** One instance per drawing lifetime; replacing it clears damage cue history. */
export class MultiplayerRaceDrawing {
  private readonly previousHp: number[] = [];
  private readonly hitAt = [-Infinity, -Infinity];
  private readonly previousDamageAtUs = [-Infinity, -Infinity];
  private readonly context: Context;
  private readonly local: number;

  private readonly bot: boolean;

  constructor(context: Context, local: number, bot = false) {
    this.context = context;
    this.local = local;
    this.bot = bot;
  }

  draw(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    view: DrawingFrame,
    time: number,
    reveal = 1,
  ): void {
    const { context, local } = this;
    const g = context.gameplay,
      scale = width / (g.laneSpacing * 3.9);
    // Zoom into the existing projection so the intro never exposes ungenerated road.
    const close = 1 - Math.max(0, Math.min(1, reveal));
    if (close > 0) {
      const x = width / 2 + view.renderedCars[local].lateral * scale;
      const y = height * 0.76;
      const zoom = 1 + 1.4 * close;
      ctx.save();
      ctx.translate(x + (width / 2 - x) * close, y + (height * 0.56 - y) * close);
      ctx.scale(zoom, zoom);
      ctx.translate(-x, -y);
    }
    const opponentLabel = this.bot ? "BOT" : "Rival";
    const camera = view.renderedCars[local].progress;
    // Never expose road beyond the generation horizon; scale positions and extents
    // consistently so both contact edges remain aligned.
    const roadScale = Math.max(
      scale,
      (height * 0.76) / (g.maxRoadSpeed * g.accelSpeedMultiplier + g.carHeight / 2),
    );
    const y = (progress: number) => height * 0.76 - (progress - camera) * roadScale;
    drawRoadScenery(
      ctx,
      width,
      height,
      g.laneSpacing * 3 * scale,
      3,
      height * 0.76 + camera * roadScale,
      context.seed,
    );
    ctx.textAlign = "left";
    const finishY = y(g.finishDistance);
    if (context.mode === ModeDragRace && finishY > -30 && finishY < height + 30) {
      ctx.fillStyle = "#f3f4f6";
      ctx.fillRect(0, finishY - 6, width, 12);
      ctx.font = "18px sans-serif";
      ctx.fillText("FINISH", 12, finishY - 18);
    }
    for (const object of view.objects) {
      const kind = object.flags & ObjectFlagsKindMask;
      if (
        object.flags &
        (kind === ObjectKindObstacle ? ObjectFlagsSpentPlayer1 << local : ObjectFlagsSharedConsumed)
      )
        continue;
      const x = width / 2 + (object.lane - 1) * g.laneSpacing * scale,
        cy = y(object.distance);
      const ow =
        (kind === ObjectKindObstacle
          ? g.obstacleW
          : kind === ObjectKindCoin
            ? g.coinSize
            : g.heartSize) * scale;
      const oh =
        (kind === ObjectKindObstacle
          ? g.obstacleH
          : kind === ObjectKindCoin
            ? g.coinSize
            : g.heartSize) * roadScale;
      if (cy < -oh || cy > height + oh) continue;
      if (
        drawSprite(
          ctx,
          kind === ObjectKindObstacle ? "barrier" : kind === ObjectKindHeart ? "heart" : "coin",
          x - ow / 2,
          cy - oh / 2,
          ow,
          oh,
        )
      )
        continue;
      ctx.fillStyle =
        kind === ObjectKindObstacle ? "#f59e0b" : kind === ObjectKindHeart ? "#fb7185" : "#fde047";
      if (kind === ObjectKindObstacle) {
        ctx.fillRect(x - ow / 2, cy - oh / 2, ow, oh);
        ctx.fillStyle = "#171b24";
        ctx.fillRect(x - ow / 2, cy - oh / 8, ow, oh / 4);
      } else {
        ctx.font = `${ow}px sans-serif`;
        ctx.textAlign = "center";
        ctx.fillText(kind === ObjectKindHeart ? "♥" : "●", x, cy + oh / 3);
      }
    }
    view.renderedCars.forEach((car, seat) => {
      const hp = view.cars[seat].hp;
      const damageAtUs = view.damageAtUs[seat];
      if (Number.isFinite(damageAtUs) && damageAtUs !== this.previousDamageAtUs[seat]) {
        // Start at the hit's round-time phase, including on delayed frames/recovery.
        // Wall time then lets the last hit finish blinking after the round ends.
        this.hitAt[seat] = time - Math.max(0, view.timeUs - damageAtUs) / 1000;
        this.previousDamageAtUs[seat] = damageAtUs;
      } else if (this.previousHp[seat] !== undefined && hp < this.previousHp[seat])
        this.hitAt[seat] = time;
      this.previousHp[seat] = hp;
      const elapsed = (time - this.hitAt[seat]) / 1000;
      const presentation = context.presentation;
      const shake =
        elapsed < presentation.shakeDuration
          ? presentation.shakeIntensity * (1 - elapsed / presentation.shakeDuration)
          : 0;
      // Drag Race has no protection, but still needs a visible damage cue.
      const blinkDuration = g.invincibleDuration || 2;
      const visible =
        elapsed >= blinkDuration ||
        presentation.blinkCount === 0 ||
        Math.floor((elapsed * presentation.blinkCount * 2) / blinkDuration) % 2 === 0;
      const x = width / 2 + car.lateral * scale + (Math.random() - 0.5) * shake,
        cy = y(car.progress) + (Math.random() - 0.5) * shake;
      const carWidth = g.carWidth * scale,
        carHeight = g.carHeight * roadScale;
      ctx.save();
      ctx.translate(x, cy);
      ctx.rotate(car.tilt);
      ctx.translate(-x, -cy);
      const drawn =
        !visible ||
        drawSprite(
          ctx,
          seat === local ? "car" : "car-rival",
          x - carWidth / 2,
          cy - carHeight / 2,
          carWidth,
          carHeight,
        );
      if (!drawn) {
        ctx.fillStyle = seat === local ? "#2196f3" : "#e74656";
        ctx.fillRect(x - carWidth / 2, cy - carHeight / 2, carWidth, carHeight);
      }
      ctx.restore();
      {
        const barWidth = Math.max(64, carWidth);
        const offscreen = cy - carHeight / 2 < 30 || cy + carHeight / 2 > height;
        const barY = Math.max(30, Math.min(height - 64, cy - carHeight / 2 - 18));
        const barX = Math.max(8, Math.min(width - barWidth - 8, x - barWidth / 2));
        ctx.fillStyle = "#171717";
        ctx.fillRect(barX - 2, barY - 2, barWidth + 4, 12);
        ctx.fillStyle = seat === local ? "#2196f3" : "#fb7185";
        ctx.fillRect(barX, barY, barWidth * Math.max(0, Math.min(1, hp / g.maxHealth)), 8);
        if (seat !== local && offscreen) {
          ctx.fillStyle = "#fff";
          ctx.font = "14px sans-serif";
          ctx.textAlign = "center";
          ctx.fillText(
            `${cy < height / 2 ? "▲" : "▼"} ${opponentLabel}`,
            barX + barWidth / 2,
            barY - 8,
          );
        }
      }
      ctx.fillStyle = "white";
      ctx.font = "14px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(
        seat === local ? "You" : opponentLabel,
        x,
        cy + (g.carHeight * roadScale) / 2 + 20,
      );
    });
    if (close > 0) ctx.restore();
  }
}
