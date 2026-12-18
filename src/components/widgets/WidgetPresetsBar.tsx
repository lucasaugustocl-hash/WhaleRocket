import { invoke } from "@tauri-apps/api/core";
import { Bookmark, CalendarClock, Globe, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import type { WidgetsStoreConfig } from "../../types/widgets";

interface WidgetPresetsBarProps {
  config: WidgetsStoreConfig;
  onConfigChange: (next: WidgetsStoreConfig) => void;
  onPatchConfig: (patch: Partial<WidgetsStoreConfig>) => void;
}

const WORLD_TZ_OPTIONS = [
  { id: "Europe/Lisbon", label: "Lisboa" },
  { id: "America/New_York", label: "Nova York" },
  { id: "Europe/London", label: "Londres" },
  { id: "Asia/Tokyo", label: "Tóquio" },
  { id: "America/Los_Angeles", label: "Los Angeles" },
  { id: "America/Argentina/Buenos_Aires", label: "Buenos Aires" },
];

export function WidgetPresetsBar({
  config,
  onConfigChange,
  onPatchConfig,
}: WidgetPresetsBarProps) {
  const [presetName, setPresetName] = useState("");
  const [busy, setBusy] = useState(false);

  const presets = config.layoutPresets ?? [];

  const handleSavePreset = async () => {
    const clean = presetName.trim();
    if (!clean) return;
    setBusy(true);
    try {
      const updated = await invoke<WidgetsStoreConfig>(
        "save_widget_layout_preset",
        { name: clean }
      );
      onConfigChange(updated);
      setPresetName("");
    } catch {
      // ignore
    } finally {
      setBusy(false);
    }
  };

  const handleApplyPreset = async (presetId: string) => {
    setBusy(true);
    try {
      const updated = await invoke<WidgetsStoreConfig>(
        "apply_widget_layout_preset",
        { presetId }
      );
      onConfigChange(updated);
    } catch {
      // ignore
    } finally {
      setBusy(false);
    }
  };

  const handleDeletePreset = async (presetId: string) => {
    setBusy(true);
    try {
      const updated = await invoke<WidgetsStoreConfig>(
        "delete_widget_layout_preset",
        { presetId }
      );
      onConfigChange(updated);
    } catch {
      // ignore
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-4 grid grid-cols-1 gap-3 border-t border-[var(--border-subtle)] pt-4 lg:grid-cols-3">
      {/* Perfis de Layout */}
      <div className="space-y-2">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--text-muted)]">
          <Bookmark className="h-3.5 w-3.5 text-[var(--accent-green-text)]" />
          <span>Perfis de Layout</span>
        </div>
        <div className="flex items-center gap-1.5">
          <input
            type="text"
            value={presetName}
            onChange={(e) => setPresetName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void handleSavePreset();
            }}
            placeholder="Ex.: Trabalho, Gamer..."
            className="min-w-0 flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
          />
          <button
            type="button"
            disabled={busy || !presetName.trim()}
            onClick={() => void handleSavePreset()}
            className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-[#22c55e] px-2.5 py-1.5 text-[11px] font-bold text-slate-950 hover:bg-[#4ade80] disabled:opacity-40"
          >
            <Plus className="h-3 w-3" />
            Salvar
          </button>
        </div>
        {presets.length > 0 && (
          <div className="flex flex-wrap gap-1.5 pt-0.5">
            {presets.map((p) => (
              <div
                key={p.id}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2 py-1 text-[11px]"
              >
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleApplyPreset(p.id)}
                  className="cursor-pointer font-semibold text-[var(--text-primary)] hover:text-[var(--accent-green-text)]"
                >
                  {p.name}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleDeletePreset(p.id)}
                  title="Excluir perfil"
                  className="cursor-pointer text-[var(--text-muted)] hover:text-rose-400"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Relógio Mundial */}
      <div className="space-y-2">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--text-muted)]">
          <Globe className="h-3.5 w-3.5 text-purple-400" />
          <span>Fuso do Relógio Mundial</span>
        </div>
        <select
          value={config.worldClockTz || "Europe/Lisbon"}
          onChange={(e) => onPatchConfig({ worldClockTz: e.target.value })}
          className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] focus:outline-none"
        >
          {WORLD_TZ_OPTIONS.map((tz) => (
            <option key={tz.id} value={tz.id}>
              {tz.label} ({tz.id})
            </option>
          ))}
        </select>
      </div>

      {/* Contagem Regressiva */}
      <div className="space-y-2">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--text-muted)]">
          <CalendarClock className="h-3.5 w-3.5 text-purple-400" />
          <span>Meta da Contagem Regressiva</span>
        </div>
        <div className="flex items-center gap-1.5">
          <input
            type="text"
            value={config.countdownTitle ?? "Próxima Meta"}
            onChange={(e) => onPatchConfig({ countdownTitle: e.target.value })}
            placeholder="Título da meta"
            className="min-w-0 flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] focus:outline-none"
          />
          <input
            type="date"
            value={config.countdownDate ?? "2026-12-31"}
            onChange={(e) => onPatchConfig({ countdownDate: e.target.value })}
            className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2 py-1.5 text-xs text-[var(--text-primary)] focus:outline-none"
          />
        </div>
      </div>
    </div>
  );
}
