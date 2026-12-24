import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  Coffee,
  Command,
  Gamepad2,
  Leaf,
  Loader2,
  Scale,
  SlidersHorizontal,
} from "lucide-react";
import { useEffect, useState } from "react";
import type { WidgetLayoutPreset } from "../types/widgets";

export interface AwakeStatus {
  active: boolean;
  keepScreenOn: boolean;
  modeLabel: string;
  expiresAtEpochMs: number | null;
}

export interface EnvironmentConfig {
  activeMode: string;
  workWidgetPresetId: string | null;
  gamerWidgetPresetId: string | null;
  ecoWidgetPresetId: string | null;
  windowsPowerLabel?: string;
}

const ENV_MODES = [
  {
    id: "balanced",
    label: "Equilibrado",
    icon: Scale,
    activeCls: "bg-sky-500 text-slate-950 shadow-sm",
  },
  {
    id: "gamer",
    label: "Gamer",
    icon: Gamepad2,
    activeCls: "bg-purple-600 text-white shadow-sm",
  },
  {
    id: "eco",
    label: "Economia",
    icon: Leaf,
    activeCls: "bg-[#22c55e] text-slate-950 shadow-sm",
  },
] as const;

const AWAKE_PRESETS: { label: string; minutes: number | null; enabled: boolean }[] = [
  { label: "Off", minutes: null, enabled: false },
  { label: "30m", minutes: 30, enabled: true },
  { label: "1h", minutes: 60, enabled: true },
  { label: "2h", minutes: 120, enabled: true },
  { label: "∞", minutes: null, enabled: true },
];

export function SuiteProQuickBar() {
  const [awake, setAwake] = useState<AwakeStatus>({
    active: false,
    keepScreenOn: true,
    modeLabel: "Desativado",
    expiresAtEpochMs: null,
  });
  const [envCfg, setEnvCfg] = useState<EnvironmentConfig>({
    activeMode: "balanced",
    workWidgetPresetId: null,
    gamerWidgetPresetId: null,
    ecoWidgetPresetId: null,
    windowsPowerLabel: "Equilibrado",
  });
  const [paletteHotkey, setPaletteHotkey] = useState("Ctrl+Alt+Space");
  const [presets, setPresets] = useState<WidgetLayoutPreset[]>([]);
  const [busyMode, setBusyMode] = useState<string | null>(null);
  const [modeError, setModeError] = useState<string | null>(null);
  const [showPresetMap, setShowPresetMap] = useState(false);

  useEffect(() => {
    invoke<AwakeStatus>("get_awake_status")
      .then((s) => s && setAwake(s))
      .catch(() => {});
    invoke<EnvironmentConfig>("get_environment_config")
      .then((c) => c && setEnvCfg(c))
      .catch(() => {});
    invoke<{ togglePalette?: string }>("get_hotkeys_config")
      .then((h) => {
        if (h?.togglePalette) setPaletteHotkey(h.togglePalette);
      })
      .catch(() => {});
    invoke<{ layoutPresets?: WidgetLayoutPreset[] }>("get_widgets_config")
      .then((w) => {
        if (w?.layoutPresets) setPresets(w.layoutPresets);
      })
      .catch(() => {});

    const unlistenAwake = listen<AwakeStatus>("wr-awake-updated", (ev) => {
      if (ev.payload) setAwake(ev.payload);
    });
    const unlistenEnv = listen<EnvironmentConfig>("wr-environment-updated", (ev) => {
      if (ev.payload) setEnvCfg(ev.payload);
    });
    const unlistenHotkeys = listen<{ togglePalette?: string }>(
      "wr-hotkeys-updated",
      (ev) => {
        if (ev.payload?.togglePalette) setPaletteHotkey(ev.payload.togglePalette);
      }
    );
    // O Modo Gamer ligado/desligado em outro lugar (WR Gaming, atalho, detecção de jogo) muda o ambiente.
    const unlistenGameSession = listen<{ active?: boolean }>(
      "wr-gaming-session-updated",
      (ev) => {
        if (!ev.payload) return;
        if (ev.payload.active) {
          setEnvCfg((prev) => ({ ...prev, activeMode: "gamer" }));
        } else {
          invoke<EnvironmentConfig>("get_environment_config")
            .then((c) => c && setEnvCfg(c))
            .catch(() => {});
        }
      }
    );

    return () => {
      unlistenGameSession.then((fn) => fn());
      unlistenAwake.then((fn) => fn());
      unlistenEnv.then((fn) => fn());
      unlistenHotkeys.then((fn) => fn());
    };
  }, []);

  const handleApplyMode = async (mode: string) => {
    setBusyMode(mode);
    setModeError(null);
    try {
      const updated = await invoke<EnvironmentConfig>("apply_environment_mode", {
        mode,
      });
      setEnvCfg(updated);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : typeof err === "string"
            ? err
            : "Não foi possível alterar o modo de ambiente.";
      setModeError(msg);
    } finally {
      setBusyMode(null);
    }
  };

  const handleSetAwake = async (enabled: boolean, minutes: number | null) => {
    try {
      const st = await invoke<AwakeStatus>("set_awake_mode", {
        enabled,
        durationMinutes: minutes,
        keepScreenOn: true,
      });
      setAwake(st);
    } catch {
      // ignore
    }
  };

  const handleSavePresetLink = async (
    field: "workWidgetPresetId" | "gamerWidgetPresetId" | "ecoWidgetPresetId",
    value: string
  ) => {
    const next: EnvironmentConfig = {
      ...envCfg,
      [field]: value || null,
    };
    setEnvCfg(next);
    try {
      await invoke("save_environment_config", { config: next });
    } catch {
      // ignore
    }
  };

  return (
    <section className="wr-glass-card rounded-2xl px-3 py-2.5">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        {/* Modos de Ambiente */}
        <div className="flex shrink-0 items-center gap-1.5">
          <span
            className="text-[10px] font-semibold tracking-wider text-[var(--text-muted)] uppercase"
            title={
              envCfg.windowsPowerLabel
                ? `Modo real do Windows: ${envCfg.windowsPowerLabel}`
                : undefined
            }
          >
            Ambiente
          </span>
          <div className="flex items-center gap-0.5 rounded-xl bg-[var(--bg-subtle)] p-0.5">
            {ENV_MODES.map((m) => {
              const Icon = m.icon;
              const active =
                envCfg.activeMode === m.id ||
                (m.id === "balanced" && envCfg.activeMode === "work");
              const loading = busyMode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  disabled={Boolean(busyMode)}
                  onClick={() => void handleApplyMode(m.id)}
                  className={`inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold whitespace-nowrap transition-colors ${
                    active
                      ? m.activeCls
                      : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {loading ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Icon className="h-3 w-3" />
                  )}
                  {m.label}
                </button>
              );
            })}
          </div>
          {presets.length > 0 && (
            <button
              type="button"
              onClick={() => setShowPresetMap((v) => !v)}
              title="Vincular layouts de widgets do WR Skin aos Modos de Ambiente"
              className={`inline-flex cursor-pointer items-center rounded-lg border p-1 transition-colors ${
                showPresetMap
                  ? "border-purple-400/50 bg-purple-500/15 text-purple-300"
                  : "border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              }`}
            >
              <SlidersHorizontal className="h-3 w-3" />
            </button>
          )}
        </div>

        <div className="hidden h-5 w-px shrink-0 bg-[var(--border-subtle)] xl:block" />

        {/* WR Awake */}
        <div className="flex shrink-0 items-center gap-1.5">
          <span
            className={`inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider ${
              awake.active ? "text-amber-400" : "text-[var(--text-muted)]"
            }`}
          >
            <Coffee className="h-3 w-3" />
            Awake
          </span>
          <div className="flex items-center gap-0.5 rounded-xl bg-[var(--bg-subtle)] p-0.5">
            {AWAKE_PRESETS.map((p) => {
              const expectedLabel =
                p.minutes === null
                  ? "Indefinido"
                  : p.minutes >= 60 && p.minutes % 60 === 0
                    ? `${p.minutes / 60}h`
                    : `${p.minutes} min`;
              const isSelected =
                (!p.enabled && !awake.active) ||
                (p.enabled &&
                  awake.active &&
                  ((p.minutes === null && awake.expiresAtEpochMs === null) ||
                    (p.minutes !== null && awake.modeLabel === expectedLabel)));
              return (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => void handleSetAwake(p.enabled, p.minutes)}
                  className={`cursor-pointer rounded-lg px-1.5 py-1 text-[11px] font-semibold transition-colors ${
                    isSelected
                      ? p.enabled
                        ? "bg-amber-400 text-slate-950"
                        : "bg-[var(--bg-card)] text-[var(--text-primary)]"
                      : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {p.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="hidden h-5 w-px shrink-0 bg-[var(--border-subtle)] xl:block" />

        {/* WR Palette */}
        <button
          type="button"
          onClick={() => void invoke("toggle_wr_palette")}
          title={`Abrir WR Palette (${paletteHotkey})`}
          className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap text-[var(--text-primary)] transition-colors hover:border-[#22c55e]/50 hover:bg-[#22c55e]/15"
        >
          <Command className="h-3 w-3 text-[#4ade80]" />
          WR Palette
          <span className="rounded bg-black/25 px-1.5 py-0.5 font-mono text-[9.5px] text-[var(--text-muted)]">
            {paletteHotkey}
          </span>
        </button>
      </div>

      {modeError && (
        <p className="mt-2 rounded-lg border border-rose-500/25 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-300">
          {modeError}
        </p>
      )}

      {/* Optional Widget Preset Mapping per Environment */}
      {showPresetMap && presets.length > 0 && (
        <div className="mt-3 grid grid-cols-1 gap-2.5 border-t border-[var(--border-subtle)] pt-3 sm:grid-cols-3">
          {(
            [
              ["workWidgetPresetId", "Widgets no Modo Equilibrado"],
              ["gamerWidgetPresetId", "Widgets no Modo Gamer"],
              ["ecoWidgetPresetId", "Widgets no Modo Economia"],
            ] as const
          ).map(([field, label]) => (
            <label key={field} className="block space-y-1">
              <span className="text-[11px] font-medium text-[var(--text-muted)]">
                {label}
              </span>
              <select
                value={envCfg[field] ?? ""}
                onChange={(e) => void handleSavePresetLink(field, e.target.value)}
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none"
              >
                <option value="">Não alterar widgets</option>
                {presets.map((pr) => (
                  <option key={pr.id} value={pr.id}>
                    {pr.name}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
      )}
    </section>
  );
}
