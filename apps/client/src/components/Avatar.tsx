import apex from "@/assets/bot-apex.png";
import redline from "@/assets/bot-redline.png";
import switchback from "@/assets/bot-switchback.png";
import { cn } from "@/lib/uiUtils";
import { useEffect, useState } from "react";
import { connectionOptions } from "@/transport/account";

const botPortraits = new Map([
  ["bot-apex", apex],
  ["bot-redline", redline],
  ["bot-switchback", switchback],
]);

export function Avatar({
  username,
  avatar,
  preview,
  bot = false,
  className,
  imageClassName,
}: {
  username: string;
  avatar?: string;
  preview?: string;
  bot?: boolean;
  className?: string;
  imageClassName?: string;
}) {
  const [server, setServer] = useState(import.meta.env.DEV ? "" : location.origin);
  const [failed, setFailed] = useState("");
  useEffect(() => {
    let active = true;
    if (!bot && avatar && import.meta.env.DEV)
      void connectionOptions()
        .then(({ server }) => {
          if (active) setServer(server);
        })
        .catch(() => {});
    return () => {
      active = false;
    };
  }, [avatar, bot]);
  const source = bot
    ? (botPortraits.get(avatar ?? "") ?? switchback)
    : (preview ??
      (avatar && server ? `${server}/api/account/avatars/${encodeURIComponent(avatar)}` : ""));
  const initials =
    username
      .split(/_+/)
      .filter(Boolean)
      .map((part) => part[0])
      .join("")
      .slice(0, 2)
      .toUpperCase() || "?";
  return (
    <span
      className={cn(
        "avatar-initials inline-flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-full border border-neutral-600 bg-neutral-800 text-white",
        className,
      )}
      aria-label={`${username} avatar`}
    >
      {source && source !== failed ? (
        <img
          className={cn(
            "h-full w-full object-cover",
            bot && "[image-rendering:pixelated]",
            imageClassName,
          )}
          src={source}
          alt=""
          onError={() => setFailed(source)}
        />
      ) : (
        initials
      )}
    </span>
  );
}
