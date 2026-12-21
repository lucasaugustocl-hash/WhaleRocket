import "@fontsource-variable/plus-jakarta-sans";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import React, { useEffect, useState } from "react";
import ReactDOM from "react-dom/client";
import "./App.css";
import "./fonts.css";
import App from "./App";
import { AppErrorBoundary } from "./components/AppErrorBoundary";
import { DesktopWidgetWindow } from "./components/DesktopWidgetWindow";
import { GamingOverlayWindow } from "./components/GamingOverlayWindow";
import { RocketBootWindow } from "./components/RocketBootWindow";
import { RocketWallpaperWindow } from "./components/RocketWallpaperWindow";
import { TrayMenuWindow } from "./components/TrayMenuWindow";
import { TrayNoticeToast } from "./components/TrayNoticeToast";
import { UninstallerWindow } from "./components/UninstallerWindow";
import { WrLiveOverlayWindow } from "./components/WrLiveOverlayWindow";
import { WrPaletteWindow } from "./components/WrPaletteWindow";
import type { WidgetId } from "./types/widgets";

let windowLabel = "main";
try {
  windowLabel = getCurrentWindow().label;
} catch {
  windowLabel = "main";
}

const search = typeof window !== "undefined" ? window.location.search : "";
const isTrayToastWindow =
  windowLabel.startsWith("tray-notice") || search.includes("toast=tray");
const isTrayMenuWindow = windowLabel === "tray-menu";
const isLiveOverlayWindow =
  windowLabel === "live-overlay" || search.includes("overlay=live");
const isRocketWallpaperWindow =
  windowLabel === "rocket-wallpaper" || windowLabel.startsWith("rocket-wallpaper-");
const isRocketBootWindow = windowLabel === "rocket-boot";
const isGamingOverlayWindow = windowLabel === "wr-gaming-overlay";
const isWrPaletteWindow = windowLabel === "wr-palette";
const isDesktopWidgetWindow = windowLabel.startsWith("widget-");
const desktopWidgetId = (
  isDesktopWidgetWindow ? windowLabel.slice("widget-".length) : "monitor-all"
) as WidgetId;

function MainEntry() {
  const [mode, setMode] = useState<"checking" | "app" | "uninstall">("checking");

  useEffect(() => {
    invoke<boolean>("is_uninstall_mode")
      .then((uninst) => setMode(uninst ? "uninstall" : "app"))
      .catch(() => setMode("app"));
  }, []);

  if (mode === "checking") return null;
  if (mode === "uninstall") return <UninstallerWindow />;
  return (
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>
  );
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    {isTrayToastWindow ? (
      <TrayNoticeToast />
    ) : isTrayMenuWindow ? (
      <TrayMenuWindow />
    ) : isLiveOverlayWindow ? (
      <WrLiveOverlayWindow standaloneWindow={true} />
    ) : isRocketWallpaperWindow ? (
      <RocketWallpaperWindow />
    ) : isRocketBootWindow ? (
      <RocketBootWindow />
    ) : isGamingOverlayWindow ? (
      <GamingOverlayWindow />
    ) : isWrPaletteWindow ? (
      <WrPaletteWindow />
    ) : isDesktopWidgetWindow ? (
      <DesktopWidgetWindow widgetId={desktopWidgetId} />
    ) : (
      <MainEntry />
    )}
  </React.StrictMode>
);
