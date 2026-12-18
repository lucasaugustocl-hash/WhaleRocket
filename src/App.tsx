import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  ArrowUp,
  Minus,
  ShieldAlert,
  ShieldCheck,
  Square,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import "./App.css";
import whaleRocketLogo from "./assets/whale-rocket-logo.png";
import { CofreBridgePrompts } from "./components/cofre/CofreBridgePrompts";
import { ConnectActionPrompt } from "./components/ConnectActionPrompt";
import { ConnectApprovalPrompt } from "./components/ConnectApprovalPrompt";
import { WrConnect } from "./pages/WrConnect";
import { UpdateBanner } from "./components/UpdateBanner";
import { useAtualizacao } from "./hooks/useAtualizacao";
import { Sidebar, type AppTheme } from "./components/Sidebar";
import { SplashScreen } from "./components/SplashScreen";
import { TelemetryProvider, useTelemetry } from "./context/TelemetryContext";
import { Cleanup } from "./pages/Cleanup";
import { Hardware } from "./pages/Hardware";
import { Network } from "./pages/Network";
import { Programs } from "./pages/Programs";
import { Settings } from "./pages/Settings";
import { Startup } from "./pages/Startup";
import { Temperatures } from "./pages/Temperatures";
import { WrCofre } from "./pages/WrCofre";
import { WrGaming } from "./pages/WrGaming";
import { WrLive } from "./pages/WrLive";
import { WrSkin } from "./pages/WrSkin";
import { WrSonar } from "./pages/WrSonar";
import {
  loadPreferences,
  savePreferences,
  type AppPreferences,
} from "./types/settings";
import type { NavSection } from "./types/system";

const THEME_STORAGE_KEY = "whalerocket_theme";

function getInitialTheme(): AppTheme {
  const saved = localStorage.getItem(THEME_STORAGE_KEY);
  if (
    saved === "dark" ||
    saved === "purple" ||
    saved === "light" ||
    saved === "ocean" ||
    saved === "professional" ||
    saved === "futuristic" ||
    saved === "carbon" ||
    saved === "emerald" ||
    saved === "sunset" ||
    saved === "aurora"
  ) {
    return saved;
  }
  return "dark";
}

function App() {
  const [section, setSection] = useState<NavSection>("sonar");
  const [theme, setTheme] = useState<AppTheme>(getInitialTheme);
  const [prefs, setPrefs] = useState<AppPreferences>(loadPreferences);
  const [showAdminWarning, setShowAdminWarning] = useState(false);
  const [retryingAdmin, setRetryingAdmin] = useState(false);
  const [isScrolled, setIsScrolled] = useState(false);
  const mainScrollRef = useRef<HTMLElement | null>(null);
  const elevationCheckedRef = useRef(false);

  useEffect(() => {
    invoke<string | null>("get_launch_section")
      .then((target) => {
        if (target === "connect" || target === "cofre") {
          setSection(target);
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (mainScrollRef.current) {
      mainScrollRef.current.scrollTop = 0;
    }
    setIsScrolled(false);
  }, [section]);

  const handleMainScroll = (e: React.UIEvent<HTMLElement>) => {
    const top = e.currentTarget.scrollTop;
    setIsScrolled((prev) => {
      if (!prev && top > 32) return true;
      if (prev && top < 10) return false;
      return prev;
    });
  };

  const updatePrefs = (patch: Partial<AppPreferences>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      savePreferences(next);
      return next;
    });
  };

  const update = useAtualizacao(prefs, updatePrefs);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem(THEME_STORAGE_KEY, theme);
    invoke("set_window_theme", {
      theme,
      glassMode: prefs.glassMode,
    }).catch(() => {});
  }, [theme, prefs.glassMode]);

  // WR Connect: o celular pode "seguir o tema do PC".
  useEffect(() => {
    invoke("connect_set_theme", { theme }).catch(() => {});
  }, [theme]);

  useEffect(() => {
    invoke("set_minimize_to_tray", { enabled: prefs.minimizeToTray }).catch(
      () => {}
    );
  }, [prefs.minimizeToTray]);

  // Request Windows Administrator elevation immediately on startup if not elevated
  useEffect(() => {
    if (elevationCheckedRef.current) return;
    elevationCheckedRef.current = true;

    (async () => {
      try {
        const elevated = await invoke<boolean>("is_elevated");
        if (!elevated) {
          // In dev mode (`npm run tauri dev`), exiting the first process stops Vite (localhost:1420),
          // causing ERR_CONNECTION_REFUSED in the elevated child. Auto-relaunch only in production builds.
          if (import.meta.env.DEV) {
            setShowAdminWarning(true);
            return;
          }
          const launched = await invoke<boolean>("relaunch_as_admin");
          if (!launched) {
            setShowAdminWarning(true);
          }
        }
      } catch {
        setShowAdminWarning(true);
      }
    })();
  }, []);

  const handleRetryAdmin = async () => {
    setRetryingAdmin(true);
    try {
      const launched = await invoke<boolean>("relaunch_as_admin");
      if (!launched) {
        setShowAdminWarning(true);
      }
    } catch {
      setShowAdminWarning(true);
    } finally {
      setRetryingAdmin(false);
    }
  };

  return (
    <TelemetryProvider
      pollIntervalMs={prefs.pollIntervalMs}
      prefs={prefs}
      onUpdatePrefs={updatePrefs}
    >
      <BootGate>
        <div
          data-theme={theme}
          data-glass={prefs.glassMode}
          className="wr-app-bg flex h-screen w-screen flex-col overflow-hidden"
        >
          {/* Sleek Translucent Window Titlebar */}
          <div
            onMouseDown={(e) => {
              if (
                e.button === 0 &&
                !(e.target as HTMLElement).closest("button")
              ) {
                e.preventDefault();
                // Duplo clique (detail 2) maximiza/restaura; o clique simples inicia o
                // arraste. Antes o 1º clique já desmaximizava e o dblclick maximizava
                // de novo (ou nunca disparava, pois o arraste nativo engolia o clique).
                if (e.detail >= 2) {
                  getCurrentWindow().toggleMaximize().catch(() => {});
                } else {
                  invoke("start_window_drag").catch(() => {});
                }
              }
            }}
            className={`flex h-8 shrink-0 cursor-move items-center justify-between border-b border-[var(--border-subtle)] pl-3 select-none ${
              theme === "light" ? "bg-white/25" : "bg-black/22"
            }`}
          >
            <div className="flex items-center gap-2 text-[11.5px] font-medium text-[var(--text-secondary)]">
              <img
                src={whaleRocketLogo}
                alt="Whale Rocket"
                draggable={false}
                className="pointer-events-none h-4 w-4 object-contain"
              />
              <span>Whale Rocket Suite</span>
            </div>

            <div className="flex h-full items-center">
              <button
                type="button"
                title="Minimizar"
                onClick={() => {
                  getCurrentWindow().minimize().catch(() => {});
                }}
                className="flex h-full w-11 cursor-pointer items-center justify-center text-[var(--text-secondary)] transition-colors hover:bg-white/10 hover:text-[var(--text-primary)]"
              >
                <Minus className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                title="Maximizar / Restaurar"
                onClick={() => {
                  getCurrentWindow().toggleMaximize().catch(() => {});
                }}
                className="flex h-full w-11 cursor-pointer items-center justify-center text-[var(--text-secondary)] transition-colors hover:bg-white/10 hover:text-[var(--text-primary)]"
              >
                <Square className="h-3 w-3" />
              </button>
              <button
                type="button"
                title="Fechar"
                onClick={() => {
                  getCurrentWindow().close().catch(() => {});
                }}
                className="flex h-full w-11 cursor-pointer items-center justify-center text-[var(--text-secondary)] transition-colors hover:bg-rose-500/85 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <UpdateBanner update={update} />

          <div className="flex min-h-0 flex-1 overflow-hidden">
          <Sidebar active={section} onSelect={setSection} theme={theme} />

          <main
            ref={mainScrollRef}
            onScroll={handleMainScroll}
            data-scrolled={isScrolled ? "true" : "false"}
            className="wr-main-scroll flex-1 overflow-y-auto p-6 md:p-8"
          >
            {(section === "sonar" || section === "dashboard") && (
              <WrSonar
                theme={theme}
                pollIntervalMs={prefs.pollIntervalMs}
                onNavigate={setSection}
              />
            )}
            {section === "hardware" && <Hardware theme={theme} />}
            {section === "temperatures" && (
              <Temperatures
                theme={theme}
                pollIntervalMs={prefs.pollIntervalMs}
              />
            )}
            {section === "network" && <Network theme={theme} />}
            {section === "cleanup" && <Cleanup theme={theme} />}
            {section === "startup" && <Startup theme={theme} />}
            {section === "programs" && <Programs theme={theme} />}
            {section === "live" && <WrLive theme={theme} />}
            {section === "wrskin" && <WrSkin theme={theme} />}
            {section === "gaming" && <WrGaming theme={theme} />}
            {section === "cofre" && <WrCofre theme={theme} />}
            {section === "connect" && <WrConnect theme={theme} />}
            {section === "settings" && (
              <Settings
                theme={theme}
                onThemeChange={setTheme}
                prefs={prefs}
                onUpdatePrefs={updatePrefs}
                update={update}
              />
            )}
          </main>
          </div>

          {/* Subtle scroll-to-top button with smooth fade */}
          <button
            type="button"
            title="Voltar ao topo"
            aria-label="Voltar ao topo"
            onClick={() =>
              mainScrollRef.current?.scrollTo({ top: 0, behavior: "smooth" })
            }
            className={`wr-glass-card-interactive fixed right-6 bottom-5 z-30 flex h-9 w-9 cursor-pointer items-center justify-center rounded-full text-[var(--text-primary)] shadow-lg transition-all duration-300 ${
              isScrolled
                ? "translate-y-0 opacity-90 hover:opacity-100"
                : "pointer-events-none translate-y-2 opacity-0"
            }`}
          >
            <ArrowUp className="h-4 w-4" />
          </button>

      {/* Avisos do WR Cofre: navegador pedindo permissão ou pedindo para abrir o cofre */}
      <CofreBridgePrompts onOpenCofre={() => setSection("cofre")} />
      <ConnectApprovalPrompt />
      <ConnectActionPrompt />

      {/* Transparent glass modal shown if user declines UAC admin prompt */}
      {showAdminWarning && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-md"
          onClick={() => setShowAdminWarning(false)}
        >
          <div
            className="wr-glass-card w-full max-w-md rounded-2xl border border-purple-500/35 p-5 sm:p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-[var(--status-warning)]">
                  <ShieldAlert className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-base font-semibold text-[var(--text-primary)]">
                    Permissão de Administrador
                  </h3>
                  <p className="text-xs text-[var(--text-muted)]">
                    Modo padrão ativo
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowAdminWarning(false)}
                className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                aria-label="Fechar aviso"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="mt-4 text-xs leading-relaxed text-[var(--text-secondary)]">
              Algumas funções avançadas do Whale Rocket exigem privilégios de
              administrador do Windows para funcionar por completo:
            </p>

            <ul className="mt-3 space-y-2 rounded-xl bg-[var(--bg-subtle)] p-3.5 text-xs text-[var(--text-secondary)]">
              <li className="flex items-start gap-2">
                <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-[#22c55e]" />
                <span>
                  Leitura completa de sensores térmicos (núcleos da CPU e SMART
                  de SSDs).
                </span>
              </li>
              <li className="flex items-start gap-2">
                <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-purple-500" />
                <span>
                  Alteração de servidores DNS, planos de energia e ponto de
                  restauração.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-[#22c55e]" />
                <span>
                  Limpeza profunda do sistema e reparo de integridade (SFC /
                  DISM).
                </span>
              </li>
            </ul>

            <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={() => setShowAdminWarning(false)}
                className="w-full cursor-pointer rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-4 py-2.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-card-hover)] hover:text-[var(--text-primary)] sm:w-auto"
              >
                Continuar sem Admin
              </button>
              <button
                type="button"
                disabled={retryingAdmin}
                onClick={handleRetryAdmin}
                className="inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-[#22c55e] px-4 py-2.5 text-xs font-semibold text-slate-950 hover:bg-[#4ade80] disabled:opacity-60 sm:w-auto"
              >
                <ShieldCheck className="h-4 w-4" />
                {retryingAdmin ? "Solicitando..." : "Executar como Admin"}
              </button>
            </div>
          </div>
        </div>
      )}
        </div>
      </BootGate>
    </TelemetryProvider>
  );
}

function BootGate({ children }: { children: React.ReactNode }) {
  const { bootComplete, bootProgress, bootMessage } = useTelemetry();
  if (!bootComplete) {
    return <SplashScreen progress={bootProgress} message={bootMessage} />;
  }
  return <>{children}</>;
}

export default App;
