import { useCallback, useEffect, useRef, useState } from "react";
import { ChatShell } from "@/components/Chat";
import { gameAudio } from "@/lib/gameAudio";
import { MultiplayerScreen } from "@/screens/MultiplayerScreen";
import { AdminScreen } from "@/screens/AdminScreen";
import { MenuScreen } from "@/screens/MenuScreen";
import { LoginScreen } from "@/screens/LoginScreen";
import { accountAPI, AccountError, clearReconnectState, type Account } from "@/transport/account";
import { Navigate, useBlocker, useLocation, useNavigate } from "react-router";
import { GameWorld } from "@/components/GameWorld";
import { NavigationConfirmation } from "@/screens/NavigationConfirmation";
import { ModeDragRace, ModeRoadRage } from "@dashdevil/contracts/protocol";
import { multiplayerPath } from "@/lib/uiUtils";
import type { MultiplayerMode } from "@/game/multiplayer/PairedConnection";

function SoloRoute(props: { countdown: 5 | 3; onBack: () => void }) {
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) => currentLocation.pathname !== nextLocation.pathname,
  );
  return (
    <>
      <GameWorld {...props} />
      <NavigationConfirmation blocker={blocker} />
    </>
  );
}

function App() {
  const hasStarted = useRef(false);
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const screen =
    pathname === "/"
      ? "menu"
      : pathname === "/long-drive"
        ? "game"
        : pathname === "/login"
          ? "login"
          : pathname === "/admin"
            ? "admin"
            : "multiplayer";
  const mode = pathname === "/multiplayer/road-rage" ? ModeRoadRage : ModeDragRace;
  const [countdown, setCountdown] = useState<5 | 3>(5);
  const [authLoaded, setAuthLoaded] = useState(false);
  const [account, setAccount] = useState<Account>();
  const channel = useRef<BroadcastChannel | undefined>(undefined);
  const authEpoch = useRef(0);
  const signedIn = useRef(false);
  const refresh = useCallback(
    async (deniedAdminId?: number) => {
      const epoch = ++authEpoch.current;
      try {
        const next = await accountAPI.current();
        if (epoch === authEpoch.current) {
          signedIn.current = true;
          // Avoid immediately remounting a denied directory if the session still claims admin.
          setAccount(next.id === deniedAdminId ? { ...next, admin: false } : next);
        }
      } catch (error) {
        if (epoch === authEpoch.current && error instanceof AccountError && error.status === 401) {
          if (signedIn.current) {
            signedIn.current = false;
            clearReconnectState();
            if (window.location.pathname.startsWith("/multiplayer/"))
              void navigate("/", { replace: true });
          }
          setAccount(undefined);
        }
      } finally {
        if (epoch === authEpoch.current) setAuthLoaded(true);
      }
    },
    [navigate],
  );
  const onAccessDenied = useCallback(() => {
    setAccount((current) => current && { ...current, admin: false });
    void refresh(account?.id);
  }, [refresh, account?.id]);
  useEffect(() => {
    void refresh();
    const onRefresh = () => void refresh();
    window.addEventListener("focus", onRefresh);
    window.addEventListener("dashdevil-session-expired", onRefresh);
    const interval = setInterval(onRefresh, 60000);
    if (typeof BroadcastChannel === "function") {
      channel.current = new BroadcastChannel("dashdevil-account");
      channel.current.onmessage = onRefresh;
    }
    return () => {
      authEpoch.current += 1;
      clearInterval(interval);
      window.removeEventListener("focus", onRefresh);
      window.removeEventListener("dashdevil-session-expired", onRefresh);
      channel.current?.close();
    };
  }, [refresh]);
  async function logout() {
    await accountAPI.logout();
    authEpoch.current++;
    signedIn.current = false;
    clearReconnectState();
    setAccount(undefined);
    void navigate("/", { flushSync: true });
    channel.current?.postMessage("changed");
  }

  useEffect(() => {
    window.addEventListener("pointerdown", gameAudio.unlock);
    window.addEventListener("keydown", gameAudio.unlock);
    document.addEventListener("visibilitychange", gameAudio.syncVisibility);
    return () => {
      window.removeEventListener("pointerdown", gameAudio.unlock);
      window.removeEventListener("keydown", gameAudio.unlock);
      document.removeEventListener("visibilitychange", gameAudio.syncVisibility);
    };
  }, []);

  if (
    ![
      "/",
      "/login",
      "/admin",
      "/long-drive",
      "/multiplayer/drag-race",
      "/multiplayer/road-rage",
    ].includes(pathname)
  )
    return <Navigate to="/" replace />;

  const back = () => {
    void navigate("/", { flushSync: true });
  };
  const selectMode = (mode: MultiplayerMode) => {
    void navigate(multiplayerPath(mode), { flushSync: true });
  };

  return (
    <ChatShell key={account?.id ?? "guest"} account={account}>
      {screen === "multiplayer" && !authLoaded ? null : account?.mustChangePassword ||
        screen === "login" ? (
        <LoginScreen
          key={account?.mustChangePassword ? account.id : "login"}
          account={account}
          onBack={() => void navigate("/", { flushSync: true })}
          onLogout={logout}
          onAuthenticated={(next) => {
            authEpoch.current++;
            signedIn.current = true;
            clearReconnectState();
            setAccount(next);
            void navigate("/", { flushSync: true });
            channel.current?.postMessage("changed");
          }}
        />
      ) : screen === "admin" && account?.admin ? (
        <AdminScreen
          onAccessDenied={onAccessDenied}
          onBack={() => void navigate("/", { flushSync: true })}
          onAccountSaved={(next) => {
            authEpoch.current++;
            setAccount(next);
            channel.current?.postMessage("changed");
          }}
        />
      ) : screen === "menu" || screen === "admin" ? (
        <MenuScreen
          account={account}
          onLogin={() => void navigate("/login", { flushSync: true })}
          onAdmin={() => void navigate("/admin", { flushSync: true })}
          onLogout={logout}
          onAccountSaved={(next) => {
            authEpoch.current++;
            setAccount(next);
            channel.current?.postMessage("changed");
          }}
          onMultiplayer={(mode) => {
            if (account?.mustChangePassword) return;
            selectMode(mode);
          }}
          onStartGame={() => {
            gameAudio.unlock();
            setCountdown(hasStarted.current ? 3 : 5);
            hasStarted.current = true;
            void navigate("/long-drive", { flushSync: true });
          }}
        />
      ) : screen === "multiplayer" ? (
        <MultiplayerScreen
          guest={!account}
          playerName={account?.username ?? "Guest"}
          playerAvatar={account?.avatar}
          mode={mode}
          onBack={back}
        />
      ) : (
        <SoloRoute countdown={countdown} onBack={back} />
      )}
    </ChatShell>
  );
}

export default App;
