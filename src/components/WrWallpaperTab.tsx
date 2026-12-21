import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  Battery,
  Check,
  Clock,
  Film,
  FolderPlus,
  Image as ImageIcon,
  ListMusic,
  Monitor,
  Moon,
  Pause,
  Play,
  RotateCcw,
  Shuffle,
  SkipForward,
  Sliders,
  Sparkles,
  Sun,
  Trash2,
  Volume2,
  VolumeX,
  Zap,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import whaleRocketLogo from "../assets/whale-rocket-logo.png";
import { WrToggleSwitch } from "./WrToggleSwitch";
import { formatBytes } from "../types/system";
import {
  BUILTIN_SCENES,
  buildMediaUrl,
  type WallpaperMonitorInfo,
  type WallpaperRuntimeStatus,
  type WallpaperStoreConfig,
} from "../types/wallpaper";

const INTERVAL_OPTIONS = [
  { value: 5, label: "5 min" },
  { value: 15, label: "15 min" },
  { value: 30, label: "30 min" },
  { value: 60, label: "1 hora" },
  { value: 0, label: "Ao ligar" },
];

const DEFAULT_WALLPAPER_CONFIG: WallpaperStoreConfig = {
  masterEnabled: true,
  activeItemId: null,
  pausedManually: false,
  monitorTarget: "all",
  items: [],
  playlist: { enabled: false, itemIds: [], intervalMinutes: 15, shuffle: false },
  dayNight: {
    enabled: false,
    dayItemId: null,
    nightItemId: null,
    dayStartHour: 6,
    nightStartHour: 18,
  },
  visual: {
    fitMode: "cover",
    muted: true,
    volume: 0.4,
    speed: 1.0,
    fpsLimit: 30,
    brightness: 100,
    blurPx: 0,
    saturation: 100,
    syncThemeColors: true,
  },
  performance: {
    pauseOnFullscreen: true,
    pauseOnMaximized: false,
    pauseOnBattery: true,
  },
  originalSystemWallpaper: null,
};

export function WrWallpaperTab() {
  const [config, setConfig] = useState<WallpaperStoreConfig>(
    DEFAULT_WALLPAPER_CONFIG
  );
  const [runtime, setRuntime] = useState<WallpaperRuntimeStatus>({
    autoPaused: false,
    pauseReason: null,
    mediaServerPort: 0,
  });
  const [monitors, setMonitors] = useState<WallpaperMonitorInfo[]>([]);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const flashMsg = (msg: string) => {
    setStatusMsg(msg);
    window.setTimeout(() => {
      setStatusMsg((curr) => (curr === msg ? null : curr));
    }, 3000);
  };

  useEffect(() => {
    invoke<WallpaperStoreConfig>("get_wallpaper_config")
      .then((c) => setConfig(c))
      .catch(() => {});

    invoke<WallpaperRuntimeStatus>("get_wallpaper_runtime_status")
      .then((r) => setRuntime(r))
      .catch(() => {});

    invoke<WallpaperMonitorInfo[]>("get_wallpaper_monitors")
      .then((m) => setMonitors(m))
      .catch(() => {});

    const uCfg = listen<WallpaperStoreConfig>(
      "wr-wallpaper-config-updated",
      (ev) => {
        if (ev.payload) setConfig(ev.payload);
      }
    );
    const uRun = listen<WallpaperRuntimeStatus>(
      "wr-wallpaper-runtime",
      (ev) => {
        if (ev.payload) setRuntime(ev.payload);
      }
    );

    return () => {
      uCfg.then((f) => f()).catch(() => {});
      uRun.then((f) => f()).catch(() => {});
    };
  }, []);

  const allSelectableOptions = useMemo(() => {
    const fileOpts = (config?.items ?? []).map((it) => ({
      id: it.id,
      label: `${it.name} (${it.kind.toUpperCase()})`,
    }));
    const sceneOpts = BUILTIN_SCENES.map((s) => ({
      id: s.id,
      label: `${s.name} (Cena)`,
    }));
    return [...fileOpts, ...sceneOpts];
  }, [config?.items]);

  const activeName = useMemo(() => {
    if (!config?.activeItemId) return "Padrão do Windows";
    const fileHit = config.items.find((it) => it.id === config.activeItemId);
    if (fileHit) return fileHit.name;
    const sceneHit = BUILTIN_SCENES.find((s) => s.id === config.activeItemId);
    if (sceneHit) return `${sceneHit.name} (Cena)`;
    return "Wallpaper Ativo";
  }, [config]);

  const saveConfig = async (next: WallpaperStoreConfig) => {
    setConfig(next);
    try {
      const saved = await invoke<WallpaperStoreConfig>(
        "update_wallpaper_settings",
        { config: next }
      );
      setConfig(saved);
    } catch {
      // ignore
    }
  };

  const handlePickFiles = async () => {
    setBusy(true);
    try {
      const updated = await invoke<WallpaperStoreConfig>(
        "pick_wallpaper_files"
      );
      setConfig(updated);
      const rt = await invoke<WallpaperRuntimeStatus>(
        "get_wallpaper_runtime_status"
      );
      setRuntime(rt);
      flashMsg("Biblioteca atualizada com sucesso!");
    } catch (err) {
      flashMsg(
        err instanceof Error ? err.message : "Erro ao importar wallpapers."
      );
    } finally {
      setBusy(false);
    }
  };

  const handleApply = async (itemId: string) => {
    setBusy(true);
    try {
      const updated = await invoke<WallpaperStoreConfig>(
        "apply_wallpaper_item",
        { itemId }
      );
      setConfig(updated);
      const rt = await invoke<WallpaperRuntimeStatus>(
        "get_wallpaper_runtime_status"
      );
      setRuntime(rt);
      flashMsg("Wallpaper aplicado na área de trabalho!");
    } catch (err) {
      flashMsg(
        err instanceof Error ? err.message : "Não foi possível aplicar."
      );
    } finally {
      setBusy(false);
    }
  };

  const handleRemove = async (itemId: string) => {
    try {
      const updated = await invoke<WallpaperStoreConfig>(
        "remove_wallpaper_item",
        { itemId }
      );
      setConfig(updated);
    } catch {
      // ignore
    }
  };

  const handleTogglePlaylistItem = (itemId: string) => {
    if (!config) return;
    const exists = config.playlist.itemIds.includes(itemId);
    const nextIds = exists
      ? config.playlist.itemIds.filter((id) => id !== itemId)
      : [...config.playlist.itemIds, itemId];
    saveConfig({
      ...config,
      playlist: { ...config.playlist, itemIds: nextIds },
    });
  };

  const handleTogglePause = async () => {
    try {
      const updated = await invoke<WallpaperStoreConfig>(
        "toggle_wallpaper_pause"
      );
      setConfig(updated);
    } catch {
      // ignore
    }
  };

  const handleNextPlaylist = async () => {
    try {
      const updated = await invoke<WallpaperStoreConfig>(
        "next_playlist_wallpaper"
      );
      setConfig(updated);
      flashMsg("Wallpaper avançado!");
    } catch {
      // ignore
    }
  };

  const handleRestoreDefault = async () => {
    setBusy(true);
    try {
      const updated = await invoke<WallpaperStoreConfig>(
        "restore_default_wallpaper"
      );
      setConfig(updated);
      flashMsg("Papel de parede padrão restaurado.");
    } catch {
      // ignore
    } finally {
      setBusy(false);
    }
  };

  if (!config) return null;

  const isPaused = config.pausedManually || runtime.autoPaused;

  return (
    <div className="space-y-6">
      {/* Top Active Status & Quick Actions Bar */}
      <div className="wr-glass-card flex flex-wrap items-center justify-between gap-4 rounded-2xl p-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span
              className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                !config.activeItemId
                  ? "bg-slate-400"
                  : isPaused
                    ? "bg-amber-400"
                    : "animate-pulse bg-[#22c55e]"
              }`}
            />
            <span className="truncate text-sm font-bold text-[var(--text-primary)]">
              Ativo: {activeName}
            </span>
            {runtime.autoPaused && runtime.pauseReason && (
              <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
                {runtime.pauseReason}
              </span>
            )}
            {statusMsg && (
              <span className="rounded-full bg-[#22c55e]/15 px-2.5 py-0.5 text-[10px] font-semibold text-[#4ade80]">
                {statusMsg}
              </span>
            )}
          </div>
          <p className="mt-1 text-xs text-[var(--text-muted)]">
            Wallpapers estáticos usam 0% de CPU • Animados pausam sozinhos em
            jogos e tela cheia
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            className={`flex flex-wrap items-center gap-2 transition-opacity ${
              !config.masterEnabled
                ? "pointer-events-none opacity-35 select-none"
                : ""
            }`}
          >
          <button
            type="button"
            disabled={busy}
            onClick={handlePickFiles}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-purple-600 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-purple-500 disabled:opacity-50"
          >
            <FolderPlus className="h-3.5 w-3.5" />
            Adicionar do PC
          </button>

          {config.activeItemId && (
            <button
              type="button"
              onClick={handleTogglePause}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[var(--bg-subtle)] px-3 py-2 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-card-hover)]"
            >
              {config.pausedManually ? (
                <>
                  <Play className="h-3.5 w-3.5 text-[#4ade80]" />
                  Retomar
                </>
              ) : (
                <>
                  <Pause className="h-3.5 w-3.5 text-amber-300" />
                  Pausar
                </>
              )}
            </button>
          )}

          {config.playlist.itemIds.length >= 2 && (
            <button
              type="button"
              onClick={handleNextPlaylist}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[var(--bg-subtle)] px-3 py-2 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-card-hover)]"
            >
              <SkipForward className="h-3.5 w-3.5" />
              Próximo
            </button>
          )}

          {config.activeItemId && (
            <button
              type="button"
              disabled={busy}
              onClick={handleRestoreDefault}
              title="Fechar wallpaper animado e restaurar papel de parede padrão do Windows"
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-rose-500/15 px-3 py-2 text-xs font-semibold text-rose-300 hover:bg-rose-500 hover:text-white disabled:opacity-50"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Restaurar Padrão
            </button>
          )}
          </div>
        </div>
      </div>

      <div
        className={`space-y-6 transition-opacity ${
          !config.masterEnabled
            ? "pointer-events-none opacity-35 select-none grayscale-[30%]"
            : ""
        }`}
      >
      {/* SECTION 1: User's Wallpaper Library */}
      <section className="space-y-3">
        <div className="flex items-end justify-between">
          <div>
            <h2 className="text-sm font-bold text-[var(--text-primary)]">
              Minha Biblioteca de Wallpapers
            </h2>
            <p className="text-xs text-[var(--text-muted)]">
              Importe suas imagens estáticas (.JPG, .PNG, .WebP) ou vídeos/GIFs
              animados (.MP4, .WebM, .GIF)
            </p>
          </div>
          <span className="rounded-full bg-[var(--bg-subtle)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--text-muted)]">
            {config.items.length}{" "}
            {config.items.length === 1 ? "item" : "itens"}
          </span>
        </div>

        {config.items.length === 0 ? (
          <div className="wr-glass-card flex flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--border-strong)] px-6 py-10 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-purple-500/15 text-purple-300">
              <Film className="h-6 w-6" />
            </div>
            <h3 className="mt-3 text-sm font-bold text-[var(--text-primary)]">
              Sua biblioteca está vazia
            </h3>
            <p className="mt-1 max-w-md text-xs text-[var(--text-muted)]">
              Clique abaixo para escolher fotos ou vídeos animados do seu
              computador. O Whale Rocket organiza, cria playlists e pausa
              automaticamente quando você joga.
            </p>
            <button
              type="button"
              disabled={busy}
              onClick={handlePickFiles}
              className="mt-4 inline-flex cursor-pointer items-center gap-2 rounded-xl bg-[#22c55e] px-4 py-2.5 text-xs font-bold text-slate-950 transition-colors hover:bg-[#4ade80]"
            >
              <FolderPlus className="h-4 w-4" />
              Adicionar Meus Primeiros Wallpapers
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {config.items.map((item) => {
              const isActive = config.activeItemId === item.id;
              const inPlaylist = config.playlist.itemIds.includes(item.id);
              const mediaUrl = runtime.mediaServerPort
                ? buildMediaUrl(runtime.mediaServerPort, item.id)
                : "";

              return (
                <div
                  key={item.id}
                  className={`wr-glass-card group flex flex-col overflow-hidden rounded-2xl transition-colors ${
                    isActive ? "ring-1 ring-[#22c55e]/60" : ""
                  }`}
                >
                  <div className="relative h-36 w-full overflow-hidden bg-black/40">
                    {item.kind === "video" && mediaUrl ? (
                      <video
                        src={mediaUrl}
                        muted
                        preload="metadata"
                        className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                      />
                    ) : mediaUrl ? (
                      <img
                        src={mediaUrl}
                        alt={item.name}
                        loading="lazy"
                        className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-[var(--text-muted)]">
                        <ImageIcon className="h-8 w-8 opacity-40" />
                      </div>
                    )}

                    <span className="absolute left-2.5 top-2.5 rounded-lg bg-black/70 px-2 py-0.5 text-[10px] font-bold uppercase text-white backdrop-blur-sm">
                      {item.kind === "video"
                        ? "Vídeo"
                        : item.kind === "gif"
                          ? "GIF"
                          : "Estático"}
                    </span>

                    {isActive && (
                      <span className="absolute right-2.5 top-2.5 rounded-lg bg-[#22c55e] px-2 py-0.5 text-[10px] font-extrabold text-slate-950">
                        Ativo
                      </span>
                    )}
                  </div>

                  <div className="flex flex-col gap-2.5 p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <p className="truncate text-xs font-bold text-[var(--text-primary)]">
                        {item.name}
                      </p>
                      <span className="shrink-0 text-[10px] text-[var(--text-muted)] tabular-nums">
                        {formatBytes(item.fileSizeBytes)}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleApply(item.id)}
                        className={`inline-flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors ${
                          isActive
                            ? "bg-[#22c55e]/20 text-[#4ade80]"
                            : "bg-[#22c55e] text-slate-950 hover:bg-[#4ade80]"
                        }`}
                      >
                        {isActive ? (
                          <>
                            <Check className="h-3.5 w-3.5" />
                            Em uso
                          </>
                        ) : (
                          "Aplicar"
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => handleTogglePlaylistItem(item.id)}
                        title={
                          inPlaylist
                            ? "Remover da Playlist"
                            : "Adicionar à Playlist"
                        }
                        className={`inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-xl transition-colors ${
                          inPlaylist
                            ? "bg-purple-500/25 text-purple-200 ring-1 ring-purple-400/40"
                            : "bg-[var(--bg-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                        }`}
                      >
                        <ListMusic className="h-3.5 w-3.5" />
                      </button>

                      <button
                        type="button"
                        onClick={() => handleRemove(item.id)}
                        title="Remover da biblioteca"
                        className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-xl bg-[var(--bg-subtle)] text-[var(--text-muted)] hover:bg-rose-500 hover:text-white"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* SECTION 2: Management Panels (Playlist + Day/Night + Performance + Visuals) */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {/* Card A: Playlist & Day/Night Schedule */}
        <div className="wr-glass-card space-y-4 rounded-2xl p-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Clock className="h-4 w-4 text-purple-400" />
              <h3 className="text-sm font-bold text-[var(--text-primary)]">
                Playlist & Troca Automática
              </h3>
            </div>
            <WrToggleSwitch
              checked={config.playlist.enabled}
              size="sm"
              onChange={(next) =>
                saveConfig({
                  ...config,
                  playlist: { ...config.playlist, enabled: next },
                })
              }
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
              <span>
                Itens na playlist:{" "}
                <strong className="text-[var(--text-primary)]">
                  {config.playlist.itemIds.length}
                </strong>
              </span>
              <button
                type="button"
                onClick={() =>
                  saveConfig({
                    ...config,
                    playlist: {
                      ...config.playlist,
                      shuffle: !config.playlist.shuffle,
                    },
                  })
                }
                className={`inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold ${
                  config.playlist.shuffle
                    ? "bg-purple-500/25 text-purple-200"
                    : "bg-[var(--bg-subtle)] text-[var(--text-muted)]"
                }`}
              >
                <Shuffle className="h-3 w-3" />
                Aleatório
              </button>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {INTERVAL_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() =>
                    saveConfig({
                      ...config,
                      playlist: {
                        ...config.playlist,
                        intervalMinutes: opt.value,
                      },
                    })
                  }
                  className={`cursor-pointer rounded-xl px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${
                    config.playlist.intervalMinutes === opt.value
                      ? "bg-[#22c55e] text-slate-950"
                      : "bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-card-hover)]"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="border-t border-[var(--border-subtle)] pt-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Sun className="h-4 w-4 text-amber-400" />
                <span className="text-xs font-bold text-[var(--text-primary)]">
                  Modo Dia / Noite Automático
                </span>
              </div>
              <WrToggleSwitch
                checked={config.dayNight.enabled}
                size="sm"
                onChange={(next) =>
                  saveConfig({
                    ...config,
                    dayNight: {
                      ...config.dayNight,
                      enabled: next,
                    },
                  })
                }
              />
            </div>

            <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div className="rounded-xl bg-[var(--bg-subtle)] p-2.5">
                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-300">
                  <Sun className="h-3 w-3" /> Dia (06h–18h)
                </span>
                <select
                  value={config.dayNight.dayItemId ?? ""}
                  onChange={(e) =>
                    saveConfig({
                      ...config,
                      dayNight: {
                        ...config.dayNight,
                        dayItemId: e.target.value || null,
                      },
                    })
                  }
                  className="mt-1 w-full rounded-lg bg-[var(--bg-input)] px-2 py-1.5 text-[11px] text-[var(--text-primary)] outline-none"
                >
                  <option value="">Selecionar wallpaper...</option>
                  {allSelectableOptions.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="rounded-xl bg-[var(--bg-subtle)] p-2.5">
                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-indigo-300">
                  <Moon className="h-3 w-3" /> Noite (18h–06h)
                </span>
                <select
                  value={config.dayNight.nightItemId ?? ""}
                  onChange={(e) =>
                    saveConfig({
                      ...config,
                      dayNight: {
                        ...config.dayNight,
                        nightItemId: e.target.value || null,
                      },
                    })
                  }
                  className="mt-1 w-full rounded-lg bg-[var(--bg-input)] px-2 py-1.5 text-[11px] text-[var(--text-primary)] outline-none"
                >
                  <option value="">Selecionar wallpaper...</option>
                  {allSelectableOptions.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>
        </div>

        {/* Card B: Smart Performance & Multi-Monitor */}
        <div className="wr-glass-card space-y-4 rounded-2xl p-4">
          <div className="flex items-center gap-2">
            <Zap className="h-4 w-4 text-[#4ade80]" />
            <h3 className="text-sm font-bold text-[var(--text-primary)]">
              Desempenho Inteligente & Monitores
            </h3>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {[
              {
                key: "pauseOnFullscreen" as const,
                label: "Pausar em Jogos / Tela Cheia",
                icon: Monitor,
              },
              {
                key: "pauseOnMaximized" as const,
                label: "Pausar com Janela Maximizada",
                icon: Pause,
              },
              {
                key: "pauseOnBattery" as const,
                label: "Pausar na Bateria",
                icon: Battery,
              },
            ].map((rule) => {
              const Icon = rule.icon;
              const active = config.performance[rule.key];
              return (
                <button
                  key={rule.key}
                  type="button"
                  onClick={() =>
                    saveConfig({
                      ...config,
                      performance: {
                        ...config.performance,
                        [rule.key]: !active,
                      },
                    })
                  }
                  className={`flex cursor-pointer flex-col items-start justify-between gap-2 rounded-xl p-2.5 text-left transition-colors ${
                    active
                      ? "bg-[#22c55e]/15 text-[var(--text-primary)] ring-1 ring-[#22c55e]/45"
                      : "bg-[var(--bg-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  <Icon
                    className={`h-4 w-4 ${active ? "text-[#4ade80]" : ""}`}
                  />
                  <span className="text-[11px] font-semibold leading-tight">
                    {rule.label}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="text-[11px] font-semibold text-[var(--text-muted)]">
                Monitor de Exibição
              </label>
              <select
                value={config.monitorTarget}
                onChange={(e) =>
                  saveConfig({ ...config, monitorTarget: e.target.value })
                }
                className="mt-1 w-full rounded-xl bg-[var(--bg-input)] px-3 py-2 text-xs text-[var(--text-primary)] outline-none"
              >
                {monitors.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="text-[11px] font-semibold text-[var(--text-muted)]">
                Limite de FPS (Cenas)
              </label>
              <div className="mt-1 grid grid-cols-2 gap-1.5">
                {[
                  { fps: 30, label: "30 FPS (Leve)" },
                  { fps: 60, label: "60 FPS (Fluido)" },
                ].map((o) => (
                  <button
                    key={o.fps}
                    type="button"
                    onClick={() =>
                      saveConfig({
                        ...config,
                        visual: { ...config.visual, fpsLimit: o.fps },
                      })
                    }
                    className={`cursor-pointer rounded-xl px-2.5 py-2 text-[11px] font-semibold ${
                      config.visual.fpsLimit === o.fps
                        ? "bg-[#22c55e] text-slate-950"
                        : "bg-[var(--bg-subtle)] text-[var(--text-secondary)]"
                    }`}
                  >
                    {o.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {config.monitorTarget === "per-monitor" && (
            <div className="mt-3 rounded-xl bg-[var(--bg-subtle)] p-3">
              <p className="mb-2 text-[11px] font-semibold text-[var(--text-secondary)]">
                Escolha o wallpaper para cada monitor
              </p>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {monitors
                  .filter((m) => m.id.startsWith("monitor-"))
                  .map((m) => {
                    const currentVal =
                      config.perMonitorItems?.[m.id] ||
                      config.activeItemId ||
                      "";
                    return (
                      <div key={m.id}>
                        <label className="text-[10.5px] font-medium text-[var(--text-muted)]">
                          {m.label}
                        </label>
                        <select
                          value={currentVal}
                          onChange={(e) => {
                            const nextMap = {
                              ...(config.perMonitorItems || {}),
                              [m.id]: e.target.value,
                            };
                            saveConfig({
                              ...config,
                              perMonitorItems: nextMap,
                            });
                          }}
                          className="mt-1 w-full rounded-xl bg-[var(--bg-input)] px-3 py-1.5 text-xs text-[var(--text-primary)] outline-none"
                        >
                          <option value="">Usar wallpaper principal</option>
                          {BUILTIN_SCENES.map((s) => (
                            <option key={s.id} value={s.id}>
                              Cena: {s.name}
                            </option>
                          ))}
                          {config.items.map((it) => (
                            <option key={it.id} value={it.id}>
                              {it.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    );
                  })}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* SECTION 3: Visual Filters, Fit, Speed & Audio */}
      <div className="wr-glass-card rounded-2xl p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Sliders className="h-4 w-4 text-sky-400" />
            <h3 className="text-sm font-bold text-[var(--text-primary)]">
              Ajustes Visuais, Velocidade & Áudio
            </h3>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                { id: "cover", label: "Preencher" },
                { id: "contain", label: "Ajustar" },
                { id: "fill", label: "Esticar" },
              ] as const
            ).map((fit) => (
              <button
                key={fit.id}
                type="button"
                onClick={() =>
                  saveConfig({
                    ...config,
                    visual: { ...config.visual, fitMode: fit.id },
                  })
                }
                className={`cursor-pointer rounded-lg px-2.5 py-1 text-[11px] font-semibold ${
                  config.visual.fitMode === fit.id
                    ? "bg-purple-500/25 text-purple-200 ring-1 ring-purple-400/40"
                    : "bg-[var(--bg-subtle)] text-[var(--text-muted)]"
                }`}
              >
                {fit.label}
              </button>
            ))}

            <button
              type="button"
              onClick={() =>
                saveConfig({
                  ...config,
                  visual: { ...config.visual, muted: !config.visual.muted },
                })
              }
              className={`inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold ${
                config.visual.muted
                  ? "bg-[var(--bg-subtle)] text-[var(--text-muted)]"
                  : "bg-[#22c55e]/20 text-[#4ade80]"
              }`}
            >
              {config.visual.muted ? (
                <VolumeX className="h-3.5 w-3.5" />
              ) : (
                <Volume2 className="h-3.5 w-3.5" />
              )}
              {config.visual.muted ? "Mudo" : "Com Som"}
            </button>

            <button
              type="button"
              onClick={() =>
                saveConfig({
                  ...config,
                  visual: {
                    ...config.visual,
                    syncThemeColors: !config.visual.syncThemeColors,
                  },
                })
              }
              className={`inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold ${
                config.visual.syncThemeColors
                  ? "bg-[#22c55e]/20 text-[#4ade80]"
                  : "bg-[var(--bg-subtle)] text-[var(--text-muted)]"
              }`}
            >
              <Sparkles className="h-3.5 w-3.5" />
              Combinar Tema
            </button>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <div className="flex justify-between text-[11px] text-[var(--text-muted)]">
              <span>Brilho</span>
              <span className="font-bold text-[var(--text-primary)] tabular-nums">
                {config.visual.brightness}%
              </span>
            </div>
            <input
              type="range"
              min={50}
              max={130}
              value={config.visual.brightness}
              onChange={(e) =>
                saveConfig({
                  ...config,
                  visual: {
                    ...config.visual,
                    brightness: Number(e.target.value),
                  },
                })
              }
              className="mt-1.5 w-full accent-[#22c55e]"
            />
          </div>

          <div>
            <div className="flex justify-between text-[11px] text-[var(--text-muted)]">
              <span>Desfoque (Blur)</span>
              <span className="font-bold text-[var(--text-primary)] tabular-nums">
                {config.visual.blurPx}px
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={18}
              value={config.visual.blurPx}
              onChange={(e) =>
                saveConfig({
                  ...config,
                  visual: {
                    ...config.visual,
                    blurPx: Number(e.target.value),
                  },
                })
              }
              className="mt-1.5 w-full accent-[#22c55e]"
            />
          </div>

          <div>
            <div className="flex justify-between text-[11px] text-[var(--text-muted)]">
              <span>Saturação</span>
              <span className="font-bold text-[var(--text-primary)] tabular-nums">
                {config.visual.saturation}%
              </span>
            </div>
            <input
              type="range"
              min={50}
              max={160}
              value={config.visual.saturation}
              onChange={(e) =>
                saveConfig({
                  ...config,
                  visual: {
                    ...config.visual,
                    saturation: Number(e.target.value),
                  },
                })
              }
              className="mt-1.5 w-full accent-[#22c55e]"
            />
          </div>

          <div>
            <div className="flex justify-between text-[11px] text-[var(--text-muted)]">
              <span>Velocidade</span>
              <span className="font-bold text-[var(--text-primary)] tabular-nums">
                {config.visual.speed.toFixed(1)}x
              </span>
            </div>
            <input
              type="range"
              min={0.5}
              max={1.5}
              step={0.1}
              value={config.visual.speed}
              onChange={(e) =>
                saveConfig({
                  ...config,
                  visual: { ...config.visual, speed: Number(e.target.value) },
                })
              }
              className="mt-1.5 w-full accent-purple-500"
            />
          </div>
        </div>
      </div>

      {/* SECTION 4: Built-in Animated Scenes */}
      <section className="space-y-3">
        <div className="flex items-end justify-between">
          <div>
            <h2 className="text-sm font-bold text-[var(--text-primary)]">
              Cenas
            </h2>
            <p className="text-xs text-[var(--text-muted)]">
              Wallpapers animados exclusivos do Whale Rocket prontos para usar
            </p>
          </div>
          <span className="rounded-full bg-[var(--bg-subtle)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--text-muted)]">
            {BUILTIN_SCENES.length} cenas
          </span>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {BUILTIN_SCENES.map((scene) => {
            const isActive = config.activeItemId === scene.id;
            const inPlaylist = config.playlist.itemIds.includes(scene.id);
            return (
              <div
                key={scene.id}
                className={`wr-glass-card flex items-center gap-3 rounded-2xl p-3 ${
                  isActive ? "ring-1 ring-[#22c55e]/60" : ""
                }`}
              >
                <div
                  style={{ background: scene.previewGradient }}
                  className="relative h-14 w-20 shrink-0 overflow-hidden rounded-xl border border-white/10"
                >
                  <img
                    src={whaleRocketLogo}
                    alt=""
                    draggable={false}
                    className="pointer-events-none absolute bottom-1 right-1 h-3.5 w-3.5 object-contain opacity-80 drop-shadow"
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-bold text-[var(--text-primary)]">
                    {scene.name}
                  </p>
                  <p className="mt-0.5 line-clamp-1 text-[10px] text-[var(--text-muted)]">
                    {scene.description}
                  </p>
                  <div className="mt-2 flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleApply(scene.id)}
                      className={`cursor-pointer rounded-lg px-2.5 py-1 text-[10px] font-bold ${
                        isActive
                          ? "bg-[#22c55e]/20 text-[#4ade80]"
                          : "bg-[#22c55e] text-slate-950 hover:bg-[#4ade80]"
                      }`}
                    >
                      {isActive ? "Ativa" : "Aplicar"}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleTogglePlaylistItem(scene.id)}
                      title="Adicionar/Remover da Playlist"
                      className={`inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-lg ${
                        inPlaylist
                          ? "bg-purple-500/25 text-purple-200"
                          : "bg-[var(--bg-subtle)] text-[var(--text-muted)]"
                      }`}
                    >
                      <ListMusic className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>
      </div>
    </div>
  );
}
