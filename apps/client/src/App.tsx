import { useEffect, useRef, useState } from "react";
import { ChatShell } from "@/components/Chat";
import { gameAudio } from "@/lib/gameAudio";
import { MultiplayerScreen } from "@/screens/MultiplayerScreen";
import { AdminScreen } from "@/screens/AdminScreen";
import { MenuScreen } from "@/screens/MenuScreen";
import { BrowserLoginScreen } from "@/screens/BrowserLoginScreen";
import {
  accountAPI,
  AccountError,
  clearReconnectState,
  forgetSignIn,
  maintainSignIn,
  restoreSignIn,
  type Account,
} from "@/transport/account";
import { Navigate, useBlocker, useLocation, useNavigate } from "react-router";
import { GameWorld } from "@/components/GameWorld";
import { NavigationConfirmation } from "@/screens/NavigationConfirmation";
import { ModeDragRace, ModeRoadRage } from "@dashdevil/contracts/protocol";
import { multiplayerPath } from "@/lib/uiUtils";
import type { MultiplayerMode } from "@/game/multiplayer/PairedConnection";

function SoloRoute(props: { countdown: 5 | 3; onBack: () => void }) {
  const nextActivity = useRef(0);
  function recordPlay() {
    if (document.hidden || Date.now() < nextActivity.current) return;
    nextActivity.current = Date.now() + 30_000;
    void accountAPI.activity().catch(() => {});
  }
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) => currentLocation.pathname !== nextLocation.pathname,
  );
  return (
    <>
      <GameWorld {...props} onPlay={recordPlay} />
      <NavigationConfirmation blocker={blocker} />
    </>
  );
}

function App() {
  const hasStarted = useRef(false);
  const navigate = useNavigate();
  const { pathname, state } = useLocation();
  const menuPath = useRef<"/" | "/admin" | undefined>(
    state?.menuPath === "/" || state?.menuPath === "/admin" ? state.menuPath : undefined,
  );
  const screen =
    pathname === "/"
      ? "menu"
      : pathname === "/long-drive"
        ? "game"
        : pathname === "/admin"
          ? "admin"
          : "multiplayer";
  const mode = pathname === "/multiplayer/road-rage" ? ModeRoadRage : ModeDragRace;
  const [countdown, setCountdown] = useState<5 | 3>(5);
  const [authLoaded, setAuthLoaded] = useState(false);
  const [account, setAccount] = useState<Account>();
  const [loginError, setLoginError] = useState("");
  const [signingIn, setSigningIn] = useState(false);
  const [passwordChanged, setPasswordChanged] = useState(false);
  const channel = useRef<BroadcastChannel | undefined>(undefined);
  const authEpoch = useRef(0);
  const signedIn = useRef(false);
  useEffect(() => {
    let disposed = false;
    const expire = () => {
      if (!signedIn.current) return;
      authEpoch.current++;
      signedIn.current = false;
      forgetSignIn();
      clearReconnectState();
      setAccount(undefined);
      setPasswordChanged(false);
      if (window.location.pathname.startsWith("/multiplayer/"))
        void navigate("/", { replace: true });
    };
    const refresh = async () => {
      if (!signedIn.current) return;
      const epoch = authEpoch.current;
      try {
        const next = await accountAPI.current();
        if (!disposed && epoch === authEpoch.current) setAccount(next);
      } catch (error) {
        if (
          !disposed &&
          epoch === authEpoch.current &&
          error instanceof AccountError &&
          error.status === 401
        )
          expire();
      }
    };
    const activeVisit = () => {
      if (document.visibilityState !== "visible" || !signedIn.current) return;
      void accountAPI.activity().catch(() => {});
      void refresh();
    };
    const revisit = (event: PageTransitionEvent) => {
      if (event.persisted) activeVisit();
    };
    void restoreSignIn(menuPath.current)
      .then(async (result) => {
        if (disposed || result.redirecting) return;
        if (result.returnTo) {
          // A top-level sign-in creates a new document. Restore the menu as the
          // previous in-app entry so Back still runs the game’s leave confirmation.
          if (result.menuPath) {
            await navigate(result.menuPath, { replace: true });
            if (disposed) return;
            await navigate(result.returnTo, { state: { menuPath: result.menuPath } });
          } else await navigate(result.returnTo, { replace: true });
        }
        if (disposed) return;
        if (result.account) {
          signedIn.current = true;
          setAccount(result.account);
        }
        if (result.passwordChanged) setPasswordChanged(true);
        if (result.error) setLoginError(result.error);
        setAuthLoaded(true);
      })
      .catch(() => {
        if (!disposed) setAuthLoaded(true);
      });
    window.addEventListener("focus", activeVisit);
    window.addEventListener("pageshow", revisit);
    window.addEventListener("dashdevil-session-expired", expire);
    document.addEventListener("visibilitychange", activeVisit);
    // Refreshing maintains access during play. It never records browser activity.
    const renewal = setInterval(() => void maintainSignIn().catch(() => {}), 5000);
    const interval = setInterval(() => void refresh(), 60_000);
    if (typeof BroadcastChannel === "function") {
      channel.current = new BroadcastChannel("dashdevil-account");
      channel.current.onmessage = ({ data }) => {
        if (data === "logout") expire();
        else void refresh();
      };
    }
    return () => {
      disposed = true;
      clearInterval(interval);
      clearInterval(renewal);
      window.removeEventListener("focus", activeVisit);
      window.removeEventListener("pageshow", revisit);
      window.removeEventListener("dashdevil-session-expired", expire);
      document.removeEventListener("visibilitychange", activeVisit);
      channel.current?.close();
    };
  }, [navigate]);
  async function login() {
    setLoginError("");
    setSigningIn(true);
    try {
      await accountAPI.login();
    } catch (error) {
      setSigningIn(false);
      setLoginError(
        error instanceof Error ? error.message : "Sign-in unavailable. Try again shortly",
      );
    }
  }
  async function logout() {
    await accountAPI.logout();
    authEpoch.current++;
    signedIn.current = false;
    forgetSignIn();
    clearReconnectState();
    setAccount(undefined);
    setPasswordChanged(false);
    void navigate("/", { flushSync: true });
    channel.current?.postMessage("logout");
  }
  function accountSaved(next: Account) {
    authEpoch.current++;
    setAccount(next);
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

  if (!authLoaded) return null;

  if (
    !["/", "/admin", "/long-drive", "/multiplayer/drag-race", "/multiplayer/road-rage"].includes(
      pathname,
    )
  )
    return <Navigate to="/" replace />;

  const back = () => {
    void navigate("/", { flushSync: true });
  };
  const selectMode = (mode: MultiplayerMode) => {
    void navigate(multiplayerPath(mode), { flushSync: true, state: { menuPath: pathname } });
  };

  return (
    <ChatShell key={account?.id ?? "guest"} account={account}>
      {account?.mustChangePassword ? (
        <BrowserLoginScreen key={account.id} account={account} onLogout={logout} />
      ) : screen === "admin" && account?.admin ? (
        <AdminScreen onBack={back} onAccountSaved={accountSaved} />
      ) : screen === "menu" || screen === "admin" ? (
        <MenuScreen
          account={account}
          onLogin={() => void login()}
          signingIn={signingIn}
          loginError={loginError}
          passwordChanged={passwordChanged}
          onPasswordChangeSeen={() => setPasswordChanged(false)}
          onAdmin={() => void navigate("/admin", { flushSync: true })}
          onLogout={logout}
          onAccountSaved={accountSaved}
          onMultiplayer={(mode) => {
            if (account?.mustChangePassword) return;
            selectMode(mode);
          }}
          onStartGame={() => {
            gameAudio.unlock();
            setCountdown(hasStarted.current ? 3 : 5);
            hasStarted.current = true;
            void navigate("/long-drive", { flushSync: true, state: { menuPath: pathname } });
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
