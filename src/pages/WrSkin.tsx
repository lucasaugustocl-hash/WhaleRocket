import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  Check,
  CloudSun,
  Eye,
  EyeOff,
  Image as ImageIcon,
  Layers,
  LayoutGrid,
  Lock,
  MapPin,
  Palette,
  Pin,
  Plus,
  Rocket,
  RotateCcw,
  Trash2,
  Unlock,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { ModuleWhaleEmblem } from "../components/ModuleWhaleEmblem";
import type { RocketBootConfig } from "../components/RocketBootWindow";
import type { AppTheme } from "../components/Sidebar";
import { WidgetCardRenderer } from "../components/widgets/WidgetCards";
import { WIDGET_SKINS } from "../components/widgets/widgetSkins";
import { WidgetPresetsBar } from "../components/widgets/WidgetPresetsBar";
import { WrRocketBootTab } from "../components/WrRocketBootTab";
import { WrToggleSwitch } from "../components/WrToggleSwitch";
import { WrWallpaperTab } from "../components/WrWallpaperTab";
import {
  DEFAULT_WIDGET_TELEMETRY,
  resolveWidgetPalette,
  WIDGET_CATALOG,
  WIDGET_THEME_OPTIONS,
  type WeatherSnapshot,
  type WidgetId,
  type WidgetsStoreConfig,
} from "../types/widgets";

interface WrSkinProps {
  theme: AppTheme;
}

const DEFAULT_WIDGETS_CONFIG: WidgetsStoreConfig = {
  masterEnabled: true,
  locked: false,
  stylePreset: "app",
  widgetSkin: "glass",
  opacityPct: 88,
  noBackground: false,
  hiddenAll: false,
  weatherCity: "São Paulo",
  notesText: "Anotações rápidas na área de trabalho...",
  notesMode: "checklist",
  checklistItems: [
    { id: "1", text: "Revisar saúde no WR Sonar", done: false },
    { id: "2", text: "Fazer limpeza rápida de cache", done: false },
  ],
  appShortcuts: [
    { id: "sc-1", name: "Navegador", target: "msedge.exe" },
    { id: "sc-2", name: "Explorador", target: "explorer.exe" },
    { id: "sc-3", name: "Calculadora", target: "calc.exe" },
  ],
  widgets: [],
};

export function WrSkin({ theme }: WrSkinProps) {
  const [skinTab, setSkinTab] = useState<"widgets" | "wallpaper" | "boot">(
    "widgets"
  );
  const [config, setConfig] = useState<WidgetsStoreConfig>(
    DEFAULT_WIDGETS_CONFIG
  );
  const [busyId, setBusyId] = useState<string | null>(null);
  const [cityInput, setCityInput] = useState("São Paulo");
  const [weatherPreview, setWeatherPreview] = useState<WeatherSnapshot | null>(
    null
  );
  const [savingCity, setSavingCity] = useState(false);
  const [wallpaperMasterEnabled, setWallpaperMasterEnabled] = useState(true);
  const [bootConfig, setBootConfig] = useState<RocketBootConfig | null>(null);
  const [togglingMaster, setTogglingMaster] = useState(false);

  useEffect(() => {
    invoke<WidgetsStoreConfig>("get_widgets_config")
      .then((c) => {
        setConfig({
          ...DEFAULT_WIDGETS_CONFIG,
          ...c,
          opacityPct: c.opacityPct ?? 88,
          noBackground: Boolean(c.noBackground),
        });
        setCityInput(c.weatherCity || "São Paulo");
      })
      .catch(() => {});

    invoke<{ masterEnabled?: boolean }>("get_wallpaper_config")
      .then((w) => {
        if (w && typeof w.masterEnabled === "boolean") {
          setWallpaperMasterEnabled(w.masterEnabled);
        }
      })
      .catch(() => {});

    invoke<RocketBootConfig>("get_rocket_boot_config")
      .then((b) => b && setBootConfig(b))
      .catch(() => {});

    const unlisten = listen<WidgetsStoreConfig>(
      "wr-widgets-config-updated",
      (ev) => {
        if (ev.payload) {
          setConfig({
            ...DEFAULT_WIDGETS_CONFIG,
            ...ev.payload,
            opacityPct: ev.payload.opacityPct ?? 88,
            noBackground: Boolean(ev.payload.noBackground),
          });
          setCityInput(ev.payload.weatherCity || "São Paulo");
        }
      }
    );

    const unlistenWp = listen<{ masterEnabled?: boolean }>(
      "wr-wallpaper-config-updated",
      (ev) => {
        if (ev.payload && typeof ev.payload.masterEnabled === "boolean") {
          setWallpaperMasterEnabled(ev.payload.masterEnabled);
        }
      }
    );

    const unlistenBoot = listen<RocketBootConfig>(
      "wr-boot-config-updated",
      (ev) => {
        if (ev.payload) setBootConfig(ev.payload);
      }
    );

    return () => {
      unlisten.then((f) => f()).catch(() => {});
      unlistenWp.then((f) => f()).catch(() => {});
      unlistenBoot.then((f) => f()).catch(() => {});
    };
  }, []);

  const palette = useMemo(
    () =>
      resolveWidgetPalette(
        theme,
        config.stylePreset ?? "app",
        config.opacityPct ?? 88,
        config.noBackground ?? false
      ),
    [theme, config.stylePreset, config.opacityPct, config.noBackground]
  );

  const activeCount = useMemo(
    () => config.widgets.filter((w) => w.enabled).length,
    [config.widgets]
  );

  const saveConfigPatch = async (patch: Partial<WidgetsStoreConfig>) => {
    const next: WidgetsStoreConfig = { ...config, ...patch };
    setConfig(next);
    try {
      const saved = await invoke<WidgetsStoreConfig>("save_widgets_config", {
        config: next,
      });
      setConfig({
        ...DEFAULT_WIDGETS_CONFIG,
        ...saved,
        opacityPct: saved.opacityPct ?? 88,
        noBackground: Boolean(saved.noBackground),
      });
    } catch {
      // ignore
    }
  };

  const handleToggleWidget = async (id: WidgetId, enabled: boolean) => {
    setBusyId(id);
    try {
      const updated = await invoke<WidgetsStoreConfig>(
        "toggle_desktop_widget",
        { widgetId: id, enabled }
      );
      setConfig({
        ...DEFAULT_WIDGETS_CONFIG,
        ...updated,
        opacityPct: updated.opacityPct ?? 88,
        noBackground: Boolean(updated.noBackground),
      });
    } catch {
      // ignore
    } finally {
      setBusyId(null);
    }
  };

  const handleVariantChange = async (id: WidgetId, variant: string) => {
    try {
      const updated = await invoke<WidgetsStoreConfig>("set_widget_variant", {
        widgetId: id,
        variant,
      });
      setConfig({
        ...DEFAULT_WIDGETS_CONFIG,
        ...updated,
        opacityPct: updated.opacityPct ?? 88,
        noBackground: Boolean(updated.noBackground),
      });
    } catch {
      // ignore
    }
  };

  const handleTogglePin = async (id: WidgetId, alwaysOnTop: boolean) => {
    try {
      const updated = await invoke<WidgetsStoreConfig>("set_widget_pin_top", {
        widgetId: id,
        alwaysOnTop,
      });
      setConfig({
        ...DEFAULT_WIDGETS_CONFIG,
        ...updated,
        opacityPct: updated.opacityPct ?? 88,
        noBackground: Boolean(updated.noBackground),
      });
    } catch {
      // ignore
    }
  };

  const handleToggleAllVisibility = async () => {
    try {
      const updated = await invoke<WidgetsStoreConfig>(
        "set_all_widgets_visibility",
        { hidden: !config.hiddenAll }
      );
      setConfig({
        ...DEFAULT_WIDGETS_CONFIG,
        ...updated,
        opacityPct: updated.opacityPct ?? 88,
        noBackground: Boolean(updated.noBackground),
      });
    } catch {
      // ignore
    }
  };

  const handleResetPositions = async () => {
    try {
      const updated = await invoke<WidgetsStoreConfig>(
        "reset_widgets_positions"
      );
      setConfig({
        ...DEFAULT_WIDGETS_CONFIG,
        ...updated,
        opacityPct: updated.opacityPct ?? 88,
        noBackground: Boolean(updated.noBackground),
      });
    } catch {
      // ignore
    }
  };

  const handleToggleMasterWidgets = async () => {
    try {
      const updated = await invoke<WidgetsStoreConfig>(
        "set_widgets_master_enabled",
        { enabled: !config.masterEnabled }
      );
      setConfig({
        ...DEFAULT_WIDGETS_CONFIG,
        ...updated,
        opacityPct: updated.opacityPct ?? 88,
        noBackground: Boolean(updated.noBackground),
      });
    } catch {
      // ignore
    }
  };

  const handleRemoveAllWidgets = async () => {
    try {
      const updated = await invoke<WidgetsStoreConfig>("remove_all_widgets");
      setConfig({
        ...DEFAULT_WIDGETS_CONFIG,
        ...updated,
        opacityPct: updated.opacityPct ?? 88,
        noBackground: Boolean(updated.noBackground),
      });
    } catch {
      // ignore
    }
  };

  const handleAddShortcutApp = async () => {
    if ((config.appShortcuts ?? []).length >= 6) return;
    try {
      const picked = await invoke<[string, string] | null>(
        "pick_shortcut_executable"
      );
      if (picked) {
        const [name, target] = picked;
        const nextList = [
          ...(config.appShortcuts ?? []),
          { id: `sc-${Date.now()}`, name, target },
        ].slice(0, 6);
        await saveConfigPatch({ appShortcuts: nextList });
      }
    } catch {
      // ignore
    }
  };

  const handleApplyWeatherCity = async () => {
    if (!cityInput.trim()) return;
    setSavingCity(true);
    try {
      await saveConfigPatch({ weatherCity: cityInput.trim() });
      const snap = await invoke<WeatherSnapshot>("fetch_widget_weather", {
        city: cityInput.trim(),
        force: true,
      });
      setWeatherPreview(snap);
    } catch {
      // ignore
    } finally {
      setSavingCity(false);
    }
  };

  const telemetryWidgets = WIDGET_CATALOG.filter(
    (w) => w.category === "telemetry"
  );
  const dailyWidgets = WIDGET_CATALOG.filter((w) => w.category === "daily");

  const renderSection = (
    title: string,
    subtitle: string,
    items: typeof WIDGET_CATALOG
  ) => (
    <section className="space-y-3">
      <div className="flex items-end justify-between">
        <div>
          <h2 className="text-sm font-bold text-[var(--text-primary)]">
            {title}
          </h2>
          <p className="text-xs text-[var(--text-muted)]">{subtitle}</p>
        </div>
        <span className="rounded-full bg-[var(--bg-subtle)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--text-muted)]">
          {items.length} widgets
        </span>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {items.map((item) => {
          const inst = config.widgets.find((w) => w.id === item.id);
          const isEnabled = inst?.enabled ?? false;
          const isPinned = inst?.alwaysOnTop ?? false;
          const activeVariant =
            inst?.variant ?? item.variants?.[0]?.id ?? null;

          return (
            <div
              key={item.id}
              style={{ contain: "layout paint" }}
              className={`flex flex-col justify-between gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-4 ${
                isEnabled ? "ring-1 ring-[#22c55e]/50" : ""
              }`}
            >
              {/* Static non-interactive visual preview (pointer-events-none, 0% CPU during scroll) */}
              <div
                style={{
                  background:
                    "radial-gradient(circle at 20% 20%, rgba(124,58,237,0.28), rgba(15,23,42,0.75) 60%, rgba(6,78,59,0.28))",
                }}
                className="pointer-events-none flex h-[156px] w-full items-center justify-center overflow-hidden rounded-2xl p-2 select-none"
              >
                <div
                  className={
                    item.id === "calendar-card" || item.id === "notes-card"
                      ? "h-[206px] w-[264px] shrink-0 scale-[0.68]"
                      : item.id === "uptime-battery"
                        ? "h-[104px] w-[264px] shrink-0 scale-[0.92]"
                        : "h-[150px] w-[264px] shrink-0 scale-[0.88]"
                  }
                >
                  <WidgetCardRenderer
                    widgetId={item.id}
                    variant={activeVariant}
                    telemetry={DEFAULT_WIDGET_TELEMETRY}
                    palette={palette}
                    config={config}
                    weather={weatherPreview}
                    interactive={false}
                  />
                </div>
              </div>

              {/* Info & Controls */}
              <div className="space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="truncate text-sm font-bold text-[var(--text-primary)]">
                      {item.title}
                    </h3>
                    <p className="mt-0.5 line-clamp-1 text-[11px] text-[var(--text-muted)]">
                      {item.subtitle}
                    </p>
                  </div>
                  {isEnabled && (
                    <span className="shrink-0 rounded-full bg-[#22c55e]/15 px-2 py-0.5 text-[10px] font-bold text-[#4ade80]">
                      Ativo
                    </span>
                  )}
                </div>

                {item.variants && item.variants.length > 1 && (
                  <div className="flex flex-wrap gap-1">
                    {item.variants.map((v) => {
                      const selected = activeVariant === v.id;
                      return (
                        <button
                          key={v.id}
                          type="button"
                          onClick={() => handleVariantChange(item.id, v.id)}
                          className={`cursor-pointer rounded-lg px-2 py-1 text-[10px] font-semibold transition-colors ${
                            selected
                              ? "bg-purple-500/25 text-purple-200 ring-1 ring-purple-400/40"
                              : "bg-[var(--bg-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                          }`}
                        >
                          {v.label}
                        </button>
                      );
                    })}
                  </div>
                )}

                {item.id === "app-shortcuts" && (
                  <div className="space-y-1.5 rounded-xl bg-[var(--bg-subtle)] p-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-semibold text-[var(--text-muted)]">
                        Apps ({(config.appShortcuts ?? []).length}/6)
                      </span>
                      <button
                        type="button"
                        disabled={(config.appShortcuts ?? []).length >= 6}
                        onClick={handleAddShortcutApp}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-md bg-[#22c55e] px-2 py-0.5 text-[10px] font-bold text-slate-950 hover:bg-[#4ade80] disabled:opacity-40"
                      >
                        <Plus className="h-2.5 w-2.5" />
                        Escolher App
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {(config.appShortcuts ?? []).map((sc) => (
                        <span
                          key={sc.id}
                          className="inline-flex items-center gap-1 rounded-md bg-[var(--bg-card)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--text-primary)]"
                        >
                          {sc.name}
                          <button
                            type="button"
                            onClick={() =>
                              saveConfigPatch({
                                appShortcuts: (
                                  config.appShortcuts ?? []
                                ).filter((x) => x.id !== sc.id),
                              })
                            }
                            className="cursor-pointer text-[var(--text-muted)] hover:text-rose-400"
                          >
                            ×
                          </button>
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                <div className="flex items-center gap-2 pt-0.5">
                  <button
                    type="button"
                    disabled={busyId === item.id}
                    onClick={() => handleToggleWidget(item.id, !isEnabled)}
                    className={`inline-flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold transition-colors disabled:opacity-50 ${
                      isEnabled
                        ? "bg-rose-500/15 text-rose-300 hover:bg-rose-500 hover:text-white"
                        : "bg-[#22c55e] text-slate-950 hover:bg-[#4ade80]"
                    }`}
                  >
                    {isEnabled ? (
                      <>
                        <Check className="h-3.5 w-3.5" />
                        Remover da Tela
                      </>
                    ) : (
                      <>
                        <Plus className="h-3.5 w-3.5" />
                        Adicionar na Tela
                      </>
                    )}
                  </button>

                  {isEnabled && (
                    <button
                      type="button"
                      onClick={() => handleTogglePin(item.id, !isPinned)}
                      title={
                        isPinned
                          ? "Fixado no topo (clique para ficar na área de trabalho)"
                          : "Na área de trabalho (clique para fixar no topo)"
                      }
                      className={`inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-xl transition-colors ${
                        isPinned
                          ? "bg-[#22c55e]/20 text-[#4ade80] ring-1 ring-[#22c55e]/40"
                          : "bg-[var(--bg-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      <Pin className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <ModuleWhaleEmblem module="wrskin" theme={theme} />
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-[var(--text-primary)]">
              WR Skin
            </h1>
            <p className="mt-0.5 text-sm text-[var(--text-muted)]">
              {skinTab === "boot"
                ? "Personalize a tela de entrada do Windows com animações próprias e compatibilidade global."
                : "Deixe sua área de trabalho com a sua cara usando widgets úteis, wallpapers animados e tela de boot."}
            </p>
          </div>
        </div>

        {/* Fixed switcher always next to the WR Skin title + Master Toggle Switch on the right */}
        <div className="flex shrink-0 items-center gap-2.5">
          <div className="flex shrink-0 items-center gap-1 rounded-xl bg-[var(--bg-subtle)] p-1">
            <button
              type="button"
              onClick={() => setSkinTab("widgets")}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                skinTab === "widgets"
                  ? "bg-[#22c55e] text-slate-950"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5" />
              Rocket Widgets
            </button>
            <button
              type="button"
              onClick={() => setSkinTab("wallpaper")}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                skinTab === "wallpaper"
                  ? "bg-purple-600 text-white"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              <ImageIcon className="h-3.5 w-3.5" />
              Rocket Wallpaper
            </button>
            <button
              type="button"
              onClick={() => setSkinTab("boot")}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                skinTab === "boot"
                  ? "bg-sky-500 text-slate-950"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              <Rocket className="h-3.5 w-3.5" />
              Rocket Boot
            </button>
          </div>

          <div className="flex items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 py-1.5">
            <span className="text-xs font-semibold text-[var(--text-secondary)]">
              {skinTab === "widgets" ? "Widgets" : skinTab === "wallpaper" ? "Wallpaper" : "Boot"}{" "}
              {(skinTab === "widgets"
                ? config.masterEnabled
                : skinTab === "wallpaper"
                  ? wallpaperMasterEnabled
                  : Boolean(bootConfig?.enabled))
                ? "ligado"
                : "desligado"}
            </span>
            <WrToggleSwitch
              disabled={togglingMaster}
              checked={
                skinTab === "widgets"
                  ? config.masterEnabled
                  : skinTab === "wallpaper"
                    ? wallpaperMasterEnabled
                    : Boolean(bootConfig?.enabled)
              }
              title={
                skinTab === "widgets"
                  ? "Ligar ou desligar Rocket Widgets"
                  : skinTab === "wallpaper"
                    ? "Ligar ou desligar Rocket Wallpaper"
                    : "Ligar ou desligar Rocket Boot"
              }
              onChange={async (next) => {
                setTogglingMaster(true);
                try {
                  if (skinTab === "widgets") {
                    await handleToggleMasterWidgets();
                  } else if (skinTab === "wallpaper") {
                    const updated = await invoke<{ masterEnabled?: boolean }>(
                      "set_wallpaper_master_enabled",
                      { enabled: next }
                    );
                    if (updated && typeof updated.masterEnabled === "boolean") {
                      setWallpaperMasterEnabled(updated.masterEnabled);
                    }
                  } else {
                    const base: RocketBootConfig = bootConfig ?? {
                      enabled: false,
                      preset: "whale-launch",
                      welcomeText: "Bem-vindo ao seu PC",
                      subtitleText: "Whale Rocket Suite",
                      durationSec: 3,
                      customMediaPath: null,
                      quietWindowsBoot: false,
                    };
                    const saved = await invoke<RocketBootConfig>(
                      "save_rocket_boot_config",
                      { config: { ...base, enabled: next } }
                    );
                    setBootConfig(saved);
                  }
                } catch {
                  // ignore
                } finally {
                  setTogglingMaster(false);
                }
              }}
            />
          </div>
        </div>
      </header>

      {skinTab === "wallpaper" ? (
        <WrWallpaperTab />
      ) : skinTab === "boot" ? (
        <WrRocketBootTab />
      ) : (
        <>
          {/* Dedicated Uniform & Centered Customization Box for Rocket Widgets */}
          <section className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-5">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] pb-3">
              <div className="flex items-center gap-2">
                <Palette className="h-4 w-4 text-purple-400" />
                <h2 className="text-sm font-bold text-[var(--text-primary)]">
                  Personalização dos Widgets
                </h2>
                <span className="rounded-full bg-[var(--bg-subtle)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--text-muted)] tabular-nums">
                  {activeCount}/{WIDGET_CATALOG.length} ativos
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <div
                  className={`flex flex-wrap items-center gap-1.5 transition-opacity ${
                    !config.masterEnabled
                      ? "pointer-events-none opacity-35 select-none"
                      : ""
                  }`}
                >
                <button
                  type="button"
                  onClick={() => saveConfigPatch({ locked: !config.locked })}
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors ${
                    config.locked
                      ? "bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/40"
                      : "bg-[var(--bg-subtle)] text-[var(--text-primary)] hover:bg-[var(--bg-card-hover)]"
                  }`}
                >
                  {config.locked ? (
                    <Lock className="h-3.5 w-3.5" />
                  ) : (
                    <Unlock className="h-3.5 w-3.5" />
                  )}
                  {config.locked ? "Travados" : "Travar"}
                </button>

                <button
                  type="button"
                  onClick={handleToggleAllVisibility}
                  disabled={activeCount === 0}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[var(--bg-subtle)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-card-hover)] disabled:opacity-40"
                >
                  {config.hiddenAll ? (
                    <Eye className="h-3.5 w-3.5" />
                  ) : (
                    <EyeOff className="h-3.5 w-3.5" />
                  )}
                  {config.hiddenAll ? "Mostrar" : "Ocultar"}
                </button>

                <button
                  type="button"
                  onClick={handleResetPositions}
                  disabled={activeCount === 0}
                  title="Reorganizar todos os widgets ativos em grade na área de trabalho"
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[var(--bg-subtle)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-card-hover)] disabled:opacity-40"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Organizar
                </button>

                <button
                  type="button"
                  onClick={handleRemoveAllWidgets}
                  disabled={activeCount === 0}
                  title="Remover e fechar todos os widgets da área de trabalho de uma vez"
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-rose-500/15 px-3 py-1.5 text-xs font-semibold text-rose-300 transition-colors hover:bg-rose-500 hover:text-white disabled:opacity-40"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Remover Todos
                </button>
                </div>
              </div>
            </div>

            <div
              className={`transition-opacity ${
                !config.masterEnabled
                  ? "pointer-events-none opacity-35 select-none grayscale-[30%]"
                  : ""
              }`}
            >
            {/* Estilo (desenho e fonte). A cor é escolhida logo abaixo. */}
            <div className="mb-4 space-y-2">
              <p className="text-[11px] font-semibold text-[var(--text-muted)]">
                Estilo dos widgets
              </p>
              <div role="radiogroup" aria-label="Estilo dos widgets" className="grid grid-cols-1 gap-3 md:grid-cols-3">
                {WIDGET_SKINS.map((skin) => {
                  const selected = (config.widgetSkin ?? "glass") === skin.id;
                  return (
                    <button
                      key={skin.id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => saveConfigPatch({ widgetSkin: skin.id })}
                      className={`cursor-pointer rounded-2xl border-2 p-2 text-left transition-all duration-200 hover:-translate-y-0.5 ${
                        selected
                          ? "border-[#22c55e] ring-4 ring-[#22c55e]/15"
                          : "border-[var(--border-subtle)]"
                      }`}
                    >
                      <div
                        style={{
                          background:
                            "radial-gradient(120% 90% at 30% 10%, #3b2f7a, #0d2b33 55%, #05070d)",
                        }}
                        className="pointer-events-none flex h-[150px] items-center justify-center overflow-hidden rounded-xl"
                      >
                        <div className="h-[150px] w-[264px] shrink-0 scale-[0.84]">
                          <WidgetCardRenderer
                            widgetId="cpu-card"
                            telemetry={DEFAULT_WIDGET_TELEMETRY}
                            palette={palette}
                            config={{ ...config, widgetSkin: skin.id }}
                            interactive={false}
                          />
                        </div>
                      </div>
                      <div className="flex items-center justify-between gap-2 px-1.5 pt-2">
                        <span className="min-w-0">
                          <span className="block text-xs font-bold text-[var(--text-primary)]">
                            {skin.label}
                          </span>
                          <span className="block truncate text-[11px] text-[var(--text-muted)]">
                            {skin.description}
                          </span>
                        </span>
                        <span
                          aria-hidden="true"
                          className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-black ${
                            selected
                              ? "bg-[#22c55e] text-[#04200f]"
                              : "border-2 border-[var(--border-subtle)]"
                          }`}
                        >
                          {selected ? "✓" : ""}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Row 1: Uniform 6-column Grid for Widget Themes */}
            <div className="space-y-2">
              <p className="text-[11px] font-semibold text-[var(--text-muted)]">
                Cor dos widgets
              </p>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
                {WIDGET_THEME_OPTIONS.map((opt) => {
                  const selected =
                    config.stylePreset === opt.id ||
                    (opt.id === "app" &&
                      (config.stylePreset === "theme" ||
                        config.stylePreset === "material"));
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => saveConfigPatch({ stylePreset: opt.id })}
                      className={`flex h-9 cursor-pointer items-center justify-center gap-2 rounded-xl px-2.5 text-[11px] font-semibold transition-colors ${
                        selected
                          ? "bg-[#22c55e]/20 text-[var(--text-primary)] ring-1 ring-[#22c55e]/60"
                          : "bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-card-hover)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      <span className="flex shrink-0 items-center -space-x-1">
                        <span
                          style={{ backgroundColor: opt.swatches[0] }}
                          className="h-3 w-3 rounded-full border border-white/25"
                        />
                        <span
                          style={{ backgroundColor: opt.swatches[1] }}
                          className="h-3 w-3 rounded-full"
                        />
                      </span>
                      <span className="truncate">{opt.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Row 2: 3-Column Linear Controls (Opacity | Background Mode | Weather City) */}
            <div className="mt-4 grid grid-cols-1 gap-3 border-t border-[var(--border-subtle)] pt-4 md:grid-cols-3">
              {/* Opacity */}
              <div className="flex flex-col justify-between gap-2 rounded-xl bg-[var(--bg-subtle)] px-3.5 py-2.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
                    <Layers className="h-3.5 w-3.5 text-sky-400" />
                    Opacidade
                  </span>
                  <span className="font-bold text-[var(--text-primary)] tabular-nums">
                    {config.noBackground ? "0%" : `${config.opacityPct}%`}
                  </span>
                </div>
                <input
                  type="range"
                  min={15}
                  max={100}
                  step={5}
                  disabled={config.noBackground}
                  value={config.opacityPct}
                  onChange={(e) =>
                    saveConfigPatch({ opacityPct: Number(e.target.value) })
                  }
                  className="w-full accent-[#22c55e] disabled:opacity-40"
                />
              </div>

              {/* Background Toggle (Segmented) */}
              <div className="flex flex-col justify-between gap-2 rounded-xl bg-[var(--bg-subtle)] px-3.5 py-2.5">
                <span className="text-[11px] font-semibold text-[var(--text-primary)]">
                  Fundo do Widget
                </span>
                <div className="grid grid-cols-2 gap-1 rounded-lg bg-black/20 p-0.5">
                  <button
                    type="button"
                    onClick={() => saveConfigPatch({ noBackground: false })}
                    className={`cursor-pointer rounded-md py-1 text-[11px] font-semibold transition-colors ${
                      !config.noBackground
                        ? "bg-[#22c55e] text-slate-950"
                        : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    Com Fundo
                  </button>
                  <button
                    type="button"
                    onClick={() => saveConfigPatch({ noBackground: true })}
                    className={`cursor-pointer rounded-md py-1 text-[11px] font-semibold transition-colors ${
                      config.noBackground
                        ? "bg-purple-600 text-white"
                        : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    Sem Fundo
                  </button>
                </div>
              </div>

              {/* Weather City */}
              <div className="flex flex-col justify-between gap-2 rounded-xl bg-[var(--bg-subtle)] px-3.5 py-2.5">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[var(--text-primary)]">
                  <CloudSun className="h-3.5 w-3.5 text-amber-400" />
                  Cidade do Clima
                </span>
                <div className="flex items-center gap-1.5">
                  <MapPin className="hidden" />
                  <input
                    value={cityInput}
                    onChange={(e) => setCityInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") handleApplyWeatherCity();
                    }}
                    placeholder="Ex: São Paulo..."
                    className="min-w-0 flex-1 rounded-lg bg-[var(--bg-input)] px-2.5 py-1 text-[11px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]"
                  />
                  <button
                    type="button"
                    disabled={savingCity}
                    onClick={handleApplyWeatherCity}
                    className="shrink-0 cursor-pointer rounded-lg bg-[#22c55e] px-2.5 py-1 text-[11px] font-bold text-slate-950 hover:bg-[#4ade80] disabled:opacity-50"
                  >
                    {savingCity ? "..." : "OK"}
                  </button>
                </div>
              </div>
            </div>

            <WidgetPresetsBar
              config={config}
              onConfigChange={(next) => setConfig(next)}
              onPatchConfig={(patch) => void saveConfigPatch(patch)}
            />
            </div>
          </section>

          <div
            className={`space-y-6 transition-opacity ${
              !config.masterEnabled
                ? "pointer-events-none opacity-35 select-none grayscale-[30%]"
                : ""
            }`}
          >
            {renderSection(
              "Telemetria & Sistema",
              "Prévias estáticas na galeria (0% CPU) • Dados ao vivo assim que adicionados na área de trabalho",
              telemetryWidgets
            )}

            {renderSection(
              "Dia a Dia & Produtividade",
              "Relógio, clima com previsão horária, anotações, timers e calendário direto no desktop",
              dailyWidgets
            )}
          </div>
        </>
      )}
    </div>
  );
}
