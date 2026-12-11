import { ConnectionIndicator } from "@/components/ConnectionIndicator";
import { useRef, useState } from "react";
import { DropdownMenu } from "radix-ui";
import { Gamepad, LogOut, Menu, User } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Avatar } from "@/components/Avatar";
import { ModeDragRace, ModeRoadRage } from "@dashdevil/contracts/protocol";
import type { MultiplayerMode } from "@/game/multiplayer/PairedConnection";
import { MenuItem } from "@/components/MenuItem";
import type { Account } from "@/transport/account";
import { RaceHistoryDialog } from "./RaceHistoryDialog";
import { ProfileDialog } from "./ProfileDialog";

interface MenuScreenProps {
  playerName?: string;
  account?: Account;
  onAdmin?: () => void;
  onLogin?: () => void;
  signingIn?: boolean;
  loginError?: string;
  passwordChanged?: boolean;
  onPasswordChangeSeen?: () => void;
  onLogout?: () => Promise<void>;
  onAccountSaved?: (account: Account) => void;
  onStartGame: () => void;
  onMultiplayer: (mode: MultiplayerMode) => void;
}

export function MenuScreen({
  onStartGame,
  onMultiplayer,
  account,
  onLogin,
  signingIn,
  loginError,
  passwordChanged,
  onPasswordChangeSeen,
  onAdmin,
  onLogout,
  onAccountSaved,
}: MenuScreenProps) {
  const [dialog, setDialog] = useState<"profile" | "history" | undefined>(
    passwordChanged ? "profile" : undefined,
  );
  const trigger = useRef<HTMLButtonElement>(null);
  const [logoutError, setLogoutError] = useState("");
  const [loggingOut, setLoggingOut] = useState(false);
  function restoreFocus(event: Event) {
    event.preventDefault();
    trigger.current?.focus();
  }
  async function logout() {
    setLoggingOut(true);
    setLogoutError("");
    try {
      await onLogout?.();
    } catch (failure) {
      setLogoutError(failure instanceof Error ? failure.message : "Unable to log out. Try again");
    } finally {
      setLoggingOut(false);
    }
  }
  const authenticated = Boolean(account && !account.mustChangePassword);
  return (
    <div className="flex items-center justify-center w-full home-screen min-h-[var(--app-page-height,100dvh)] bg-neutral-950">
      <div className="flex flex-col w-full max-w-96 gap-6 p-6 pb-20">
        {/* Branding */}
        <h1 className="flex items-center justify-center py-2">
          <img
            src={`${import.meta.env.BASE_URL}images/branding/dash-devil-logo.png`}
            alt="Dash Devil"
            className="h-auto w-64 max-w-full [image-rendering:pixelated]"
          />
        </h1>

        {authenticated && account && (
          <>
            <div className="flex items-center justify-between gap-3 text-neutral-400 text-sm">
              <div className="flex min-w-0 items-center gap-3">
                <Avatar
                  className="size-8 text-xs"
                  username={account.username}
                  avatar={account.avatar}
                />
                <span className="truncate">{account.username}</span>
              </div>
              <DropdownMenu.Root modal={false}>
                <DropdownMenu.Trigger asChild>
                  <Button
                    ref={trigger}
                    variant="multiplayer"
                    size="icon"
                    className="account-trigger"
                    aria-label="Account menu"
                  >
                    <Menu />
                  </Button>
                </DropdownMenu.Trigger>
                <DropdownMenu.Portal>
                  <DropdownMenu.Content
                    align="end"
                    sideOffset={8}
                    collisionPadding={16}
                    onCloseAutoFocus={(event) => {
                      if (dialog) event.preventDefault();
                    }}
                    className="account-dropdown z-40 flex w-56 max-w-[calc(100vw-2rem)] flex-col gap-2 rounded-xl border border-neutral-600 bg-neutral-950 p-3 text-white shadow-lg"
                  >
                    <DropdownMenu.Item asChild onSelect={() => setDialog("profile")}>
                      <Button
                        variant="multiplayer"
                        iconLeft={User}
                        className="justify-start focus:bg-neutral-800 focus:outline-2 focus:outline-white"
                      >
                        Profile
                      </Button>
                    </DropdownMenu.Item>
                    <DropdownMenu.Item asChild onSelect={() => setDialog("history")}>
                      <Button
                        variant="multiplayer"
                        iconLeft={Gamepad}
                        className="justify-start focus:bg-neutral-800 focus:outline-2 focus:outline-white"
                      >
                        Race History
                      </Button>
                    </DropdownMenu.Item>
                    <DropdownMenu.Item
                      asChild
                      disabled={!onLogout || loggingOut}
                      onSelect={() => void logout()}
                    >
                      <Button
                        variant="danger-outlined"
                        iconLeft={LogOut}
                        disabled={!onLogout || loggingOut}
                        className="justify-start focus:bg-destructive/10 focus:outline-2 focus:outline-current"
                      >
                        Logout
                      </Button>
                    </DropdownMenu.Item>
                  </DropdownMenu.Content>
                </DropdownMenu.Portal>
              </DropdownMenu.Root>
            </div>
            {dialog === "profile" && (
              <ProfileDialog
                account={account}
                open
                passwordChanged={passwordChanged}
                onOpenChange={(open) => {
                  setDialog(open ? "profile" : undefined);
                  if (!open) onPasswordChangeSeen?.();
                }}
                onCloseAutoFocus={restoreFocus}
                onSaved={onAccountSaved}
              />
            )}
            <RaceHistoryDialog
              key={account.id}
              authenticated
              open={dialog === "history"}
              onOpenChange={(open) => setDialog(open ? "history" : undefined)}
              onCloseAutoFocus={restoreFocus}
            />
            {logoutError && (
              <p role="alert" className="text-sm text-red-400">
                {logoutError}
              </p>
            )}
          </>
        )}
        {/* Menu items */}
        <p className="abyss-label">Choose Your Abyss</p>
        <div className="menu-list flex flex-col">
          <MenuItem
            icon="long-drive-icon"
            title="Long Drive"
            subtitle="Single player runner"
            onClick={onStartGame}
          />
          <MenuItem
            icon="drag-race-icon"
            title="Drag Race"
            disabled={account?.mustChangePassword}
            subtitle={authenticated ? "Private two-player race" : "Practice against a bot"}
            onClick={() => onMultiplayer(ModeDragRace)}
          />
          <MenuItem
            icon="road-rage-icon"
            title="Road Rage"
            disabled={account?.mustChangePassword}
            subtitle={authenticated ? "Multiplayer aggressive run" : "Practice against a bot"}
            onClick={() => onMultiplayer(ModeRoadRage)}
          />
        </div>
        {authenticated && account?.admin && onAdmin && (
          <Button variant="multiplayer" className="compact-action" onClick={onAdmin}>
            Admin
          </Button>
        )}
        {!authenticated && (
          <button
            onClick={onLogin}
            disabled={signingIn}
            className="text-sm text-blue-400 underline"
          >
            {signingIn ? "Opening sign-in…" : "Sign in"}
          </button>
        )}
        {loginError && (
          <p role="alert" className="text-sm text-red-400">
            {loginError}
          </p>
        )}
        <ConnectionIndicator />
      </div>
    </div>
  );
}
