import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { X } from "lucide-react";
import { useEffect, useState } from "react";
import whaleRocketLogo from "../assets/whale-rocket-logo.png";

const DEFAULT_MESSAGE = "Whale Rocket ainda está em execução na bandeja.";
const THEME_STORAGE_KEY = "whalerocket_theme";

interface ToastThemeStyle {
  bg: string;
  accent: string;
  accentSoft: string;
  accentGlow: string;
  border: string;
  titleColor: string;
  bodyColor: string;
  badgeText: string;
  closeBg: string;
}

const TOAST_THEMES: Record<string, ToastThemeStyle> = {
  dark: {
    bg: "linear-gradient(135deg, #12121a 0%, #191528 100%)",
    accent: "#22c55e",
    accentSoft: "rgba(34, 197, 94, 0.16)",
    accentGlow: "rgba(34, 197, 94, 0.45)",
    border: "rgba(34, 197, 94, 0.32)",
    titleColor: "#f8fafc",
    bodyColor: "#cbd5e1",
    badgeText: "#4ade80",
    closeBg: "rgba(255, 255, 255, 0.08)",
  },
  purple: {
    bg: "linear-gradient(135deg, #1b0c2e 0%, #2a1246 100%)",
    accent: "#c084fc",
    accentSoft: "rgba(192, 132, 252, 0.18)",
    accentGlow: "rgba(192, 132, 252, 0.45)",
    border: "rgba(192, 132, 252, 0.35)",
    titleColor: "#faf5ff",
    bodyColor: "#e2d4f0",
    badgeText: "#d8b4fe",
    closeBg: "rgba(255, 255, 255, 0.09)",
  },
  light: {
    bg: "linear-gradient(135deg, #eef3fa 0%, #dce5f2 100%)",
    accent: "#16a34a",
    accentSoft: "rgba(22, 163, 74, 0.14)",
    accentGlow: "rgba(22, 163, 74, 0.3)",
    border: "rgba(22, 163, 74, 0.32)",
    titleColor: "#0f172a",
    bodyColor: "#334155",
    badgeText: "#15803d",
    closeBg: "rgba(15, 23, 42, 0.08)",
  },
  ocean: {
    bg: "linear-gradient(135deg, #04132c 0%, #072047 100%)",
    accent: "#38bdf8",
    accentSoft: "rgba(56, 189, 248, 0.16)",
    accentGlow: "rgba(56, 189, 248, 0.45)",
    border: "rgba(56, 189, 248, 0.34)",
    titleColor: "#eff6ff",
    bodyColor: "#bfdbfe",
    badgeText: "#38bdf8",
    closeBg: "rgba(255, 255, 255, 0.09)",
  },
  professional: {
    bg: "linear-gradient(135deg, #13171f 0%, #1d232f 100%)",
    accent: "#38bdf8",
    accentSoft: "rgba(148, 163, 184, 0.16)",
    accentGlow: "rgba(56, 189, 248, 0.35)",
    border: "rgba(148, 163, 184, 0.3)",
    titleColor: "#f8fafc",
    bodyColor: "#cbd5e1",
    badgeText: "#e2e8f0",
    closeBg: "rgba(255, 255, 255, 0.08)",
  },
  futuristic: {
    bg: "linear-gradient(135deg, #10141c 0%, #192130 100%)",
    accent: "#22d3ee",
    accentSoft: "rgba(34, 211, 238, 0.16)",
    accentGlow: "rgba(34, 211, 238, 0.45)",
    border: "rgba(34, 211, 238, 0.35)",
    titleColor: "#ffffff",
    bodyColor: "#e2e8f0",
    badgeText: "#67e8f9",
    closeBg: "rgba(255, 255, 255, 0.1)",
  },
  carbon: {
    bg: "linear-gradient(135deg, #14120f 0%, #221d16 100%)",
    accent: "#f59e0b",
    accentSoft: "rgba(245, 158, 11, 0.16)",
    accentGlow: "rgba(245, 158, 11, 0.42)",
    border: "rgba(245, 158, 11, 0.35)",
    titleColor: "#faf7f2",
    bodyColor: "#e2d9cb",
    badgeText: "#fbbf24",
    closeBg: "rgba(255, 255, 255, 0.08)",
  },
  emerald: {
    bg: "linear-gradient(135deg, #051c17 0%, #082d25 100%)",
    accent: "#10b981",
    accentSoft: "rgba(16, 185, 129, 0.18)",
    accentGlow: "rgba(16, 185, 129, 0.45)",
    border: "rgba(52, 211, 153, 0.35)",
    titleColor: "#ecfdf5",
    bodyColor: "#bbf7d0",
    badgeText: "#34d399",
    closeBg: "rgba(255, 255, 255, 0.08)",
  },
  sunset: {
    bg: "linear-gradient(135deg, #1c0c26 0%, #2e1336 100%)",
    accent: "#f43f5e",
    accentSoft: "rgba(244, 63, 94, 0.18)",
    accentGlow: "rgba(244, 63, 94, 0.45)",
    border: "rgba(244, 114, 182, 0.35)",
    titleColor: "#fff1f5",
    bodyColor: "#fbcfe8",
    badgeText: "#fb7185",
    closeBg: "rgba(255, 255, 255, 0.08)",
  },
  aurora: {
    bg: "linear-gradient(135deg, #081a28 0%, #0f293c 100%)",
    accent: "#2dd4bf",
    accentSoft: "rgba(45, 212, 191, 0.18)",
    accentGlow: "rgba(45, 212, 191, 0.45)",
    border: "rgba(45, 212, 191, 0.35)",
    titleColor: "#f0fdfa",
    bodyColor: "#ccfbf1",
    badgeText: "#5eead4",
    closeBg: "rgba(255, 255, 255, 0.08)",
  },
};

function readTheme(): string {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved && TOAST_THEMES[saved]) return saved;
  } catch {
    // ignore
  }
  return "dark";
}

function isAlertMessage(msg: string): boolean {
  const lower = msg.toLowerCase();
  return (
    lower.includes("alerta") ||
    lower.includes("temperatura") ||
    lower.includes("aquec") ||
    lower.includes("espaço") ||
    lower.includes("disco") ||
    lower.includes("crítico")
  );
}

export function TrayNoticeToast() {
  const [message, setMessage] = useState<string>(DEFAULT_MESSAGE);
  const [themeKey, setThemeKey] = useState<string>(readTheme);

  useEffect(() => {
    invoke<string>("get_tray_notice_message")
      .then((msg) => {
        if (msg) setMessage(msg);
      })
      .catch(() => {});

    const unlistenText = listen<string>("tray-notice-text", (ev) => {
      if (typeof ev.payload === "string" && ev.payload.trim()) {
        setMessage(ev.payload);
      }
      setThemeKey(readTheme());
    });

    const unlistenTheme = listen<{ theme?: string }>(
      "wr-theme-changed",
      (ev) => {
        if (ev.payload?.theme && TOAST_THEMES[ev.payload.theme]) {
          setThemeKey(ev.payload.theme);
        }
      }
    );

    // Notify Rust that the toast content is fully painted and ready to be shown
    invoke("show_tray_notice_window").catch(() => {});

    return () => {
      unlistenText.then((fn) => fn()).catch(() => {});
      unlistenTheme.then((fn) => fn()).catch(() => {});
    };
  }, []);

  const theme = TOAST_THEMES[themeKey] ?? TOAST_THEMES.dark;
  const isAlert = isAlertMessage(message);
  const accentColor = isAlert ? "#f59e0b" : theme.accent;
  const accentSoft = isAlert ? "rgba(245, 158, 11, 0.18)" : theme.accentSoft;
  const accentGlow = isAlert ? "rgba(245, 158, 11, 0.5)" : theme.accentGlow;
  const borderColor = isAlert ? "rgba(245, 158, 11, 0.45)" : theme.border;

  const handleClose = () => {
    invoke("hide_tray_notice_window").catch(() => {});
  };

  return (
    <div
      style={{
        background: theme.bg,
        borderColor,
      }}
      className="relative flex h-screen w-screen items-center gap-2.5 overflow-hidden rounded-2xl border px-3 py-2 select-none"
    >
      {/* Vibrant left accent bar */}
      <span
        style={{
          backgroundColor: accentColor,
          boxShadow: `0 0 12px ${accentGlow}`,
        }}
        className="pointer-events-none absolute bottom-2.5 left-0 top-2.5 w-1 rounded-r-full"
      />

      {/* Icon badge with subtle glow */}
      <div
        style={{
          backgroundColor: accentSoft,
          boxShadow: `0 0 14px ${accentSoft}`,
        }}
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl"
      >
        <img
          src={whaleRocketLogo}
          alt="Whale Rocket"
          draggable={false}
          style={{ filter: `drop-shadow(0 0 6px ${accentGlow})` }}
          className="h-5 w-5 object-contain"
        />
      </div>

      {/* Text content */}
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span
            style={{
              backgroundColor: accentColor,
              boxShadow: `0 0 6px ${accentGlow}`,
            }}
            className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full"
          />
          <p
            style={{ color: theme.titleColor }}
            className="truncate text-[11px] font-bold tracking-tight"
          >
            Whale Rocket
          </p>
          {isAlert && (
            <span className="shrink-0 rounded-md bg-amber-500/20 px-1.5 py-0.5 text-[8.5px] font-bold uppercase tracking-wider text-amber-300">
              Alerta
            </span>
          )}
        </div>
        <p
          style={{ color: theme.bodyColor }}
          className="mt-0.5 line-clamp-2 text-[10.5px] font-medium leading-tight"
        >
          {message}
        </p>
      </div>

      {/* Quick dismiss button */}
      <button
        type="button"
        onMouseDown={(e) => {
          e.preventDefault();
          handleClose();
        }}
        onClick={handleClose}
        title="Fechar notificação"
        style={{
          backgroundColor: theme.closeBg,
          color: theme.bodyColor,
        }}
        className="flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center self-start rounded-md transition-opacity hover:opacity-80"
      >
        <X className="h-3 w-3" />
      </button>
    </div>
  );
}
