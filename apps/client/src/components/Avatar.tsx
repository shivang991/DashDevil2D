import { Bot, Flame, Zap } from "lucide-react";
import { cn } from "@/lib/uiUtils";
import { useEffect, useState } from "react";
import { connectionOptions } from "@/transport/account";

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
    const BotIcon = avatar === "bot-apex" ? Zap : avatar === "bot-redline" ? Flame : Bot;
    return () => {
      active = false;
    };
  }, [avatar, bot]);
  const source =
    preview ??
    (avatar && server ? `${server}/api/account/avatars/${encodeURIComponent(avatar)}` : "");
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
      {bot ? (
        <BotIcon className="size-1/2 text-amber-300" aria-hidden="true" />
      ) : source && source !== failed ? (
        <img
          className={cn("h-full w-full object-cover", imageClassName)}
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
