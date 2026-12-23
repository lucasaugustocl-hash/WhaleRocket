import { invoke } from "@tauri-apps/api/core";
import { Plus, Trash2, Zap } from "lucide-react";
import { useEffect, useState } from "react";
import { WrToggleSwitch } from "../WrToggleSwitch";

export interface AutomationActions {
  envMode?: string | null;
  awakeMinutes?: number | null;
  pauseWallpaper?: boolean | null;
}

export interface AutomationRule {
  id: string;
  name: string;
  enabled: boolean;
  triggerType: "app_running" | "battery_below" | "after_hour";
  triggerValue: string;
  actions: AutomationActions;
}

const PRESETS: Omit<AutomationRule, "id">[] = [
  {
    name: "OBS / Live → Pausar wallpaper",
    enabled: true,
    triggerType: "app_running",
    triggerValue: "obs64",
    actions: { pauseWallpaper: true, envMode: "balanced" },
  },
  {
    name: "Valorant → Modo Gamer",
    enabled: true,
    triggerType: "app_running",
    triggerValue: "valorant",
    actions: { envMode: "gamer", pauseWallpaper: true },
  },
  {
    name: "Bateria ≤ 20% → Modo Economia",
    enabled: true,
    triggerType: "battery_below",
    triggerValue: "20",
    actions: { envMode: "eco", pauseWallpaper: true },
  },
];

function triggerLabel(r: AutomationRule): string {
  if (r.triggerType === "app_running") return `Quando "${r.triggerValue}" abrir`;
  if (r.triggerType === "battery_below") return `Bateria ≤ ${r.triggerValue}%`;
  return `Após as ${r.triggerValue}h`;
}

function actionLabel(a: AutomationActions): string {
  const parts: string[] = [];
  if (a.envMode === "gamer") parts.push("Modo Gamer");
  if (a.envMode === "eco") parts.push("Economia");
  if (a.envMode === "balanced") parts.push("Equilibrado");
  if (a.pauseWallpaper === true) parts.push("Pausar wallpaper");
  if (a.pauseWallpaper === false) parts.push("Retomar wallpaper");
  return parts.length ? parts.join(" • ") : "Nenhuma ação";
}

export function AutomationsSettingsCard() {
  const [rules, setRules] = useState<AutomationRule[]>([]);
  const [name, setName] = useState("");
  const [triggerType, setTriggerType] =
    useState<AutomationRule["triggerType"]>("app_running");
  const [triggerValue, setTriggerValue] = useState("");
  const [envMode, setEnvMode] = useState("gamer");
  const [pauseWallpaper, setPauseWallpaper] = useState(true);
  const [savedHint, setSavedHint] = useState<string | null>(null);

  useEffect(() => {
    invoke<AutomationRule[]>("get_automation_rules")
      .then((list) => setRules(Array.isArray(list) ? list : []))
      .catch(() => {});
  }, []);

  const persist = async (next: AutomationRule[]) => {
    setRules(next);
    try {
      await invoke("save_automation_rules", { rules: next });
      setSavedHint("Regras salvas!");
      window.setTimeout(() => setSavedHint(null), 1600);
    } catch {
      // ignore
    }
  };

  const addRule = () => {
    const val = triggerValue.trim();
    if (!val) return;
    const rule: AutomationRule = {
      id: `rule-${Date.now()}`,
      name: name.trim() || `Regra: ${val}`,
      enabled: true,
      triggerType,
      triggerValue: val,
      actions: {
        envMode: envMode || null,
        pauseWallpaper,
      },
    };
    setName("");
    setTriggerValue("");
    void persist([...rules, rule]);
  };

  return (
    <section className="wr-glass-card rounded-2xl p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Zap className="h-4 w-4 text-[var(--accent-green-text)]" />
          <div>
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
              Regras Automáticas (Quando X acontecer, faça Y)
            </h3>
            <p className="text-xs text-[var(--text-muted)]">
              0% CPU quando nenhuma regra estiver ativa. Combine aplicativos, bateria e horário com modos de ambiente e wallpaper.
            </p>
          </div>
        </div>
        {savedHint && (
          <span className="text-xs font-semibold text-[var(--accent-green-text)]">
            {savedHint}
          </span>
        )}
      </div>

      {/* Quick Presets */}
      <div className="mb-3 flex flex-wrap items-center gap-1.5">
        <span className="mr-1 text-[10.5px] font-semibold text-[var(--text-muted)]">
          Modelos:
        </span>
        {PRESETS.map((p) => (
          <button
            key={p.name}
            type="button"
            onClick={() =>
              void persist([...rules, { ...p, id: `rule-${Date.now()}` }])
            }
            className="cursor-pointer rounded-full bg-[var(--bg-subtle)] px-2.5 py-1 text-[11px] font-semibold text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-card-hover)] hover:text-[var(--text-primary)]"
          >
            + {p.name}
          </button>
        ))}
      </div>

      {/* Existing Rules */}
      <div className="mb-4 space-y-2">
        {rules.length === 0 ? (
          <p className="rounded-xl bg-[var(--bg-subtle)] px-4 py-3 text-xs text-[var(--text-muted)]">
            Nenhuma regra configurada ainda. Escolha um modelo acima ou crie uma regra personalizada abaixo.
          </p>
        ) : (
          rules.map((r) => (
            <div
              key={r.id}
              className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-4 py-2.5"
            >
              <div className="min-w-0 flex-1">
                <p className="break-words text-sm font-medium leading-snug text-[var(--text-primary)]">
                  {r.name}
                </p>
                <p className="text-[11px] text-[var(--text-muted)]">
                  {triggerLabel(r)} → {actionLabel(r.actions)}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    void persist(rules.filter((it) => it.id !== r.id))
                  }
                  title="Remover regra"
                  className="cursor-pointer rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-rose-500/15 hover:text-rose-300"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
                <WrToggleSwitch
                  checked={r.enabled}
                  onChange={(next) =>
                    void persist(
                      rules.map((it) =>
                        it.id === r.id ? { ...it, enabled: next } : it
                      )
                    )
                  }
                />
              </div>
            </div>
          ))
        )}
      </div>

      {/* Create Custom Rule */}
      <div className="grid grid-cols-1 gap-2 rounded-xl bg-[var(--bg-subtle)] p-3 sm:grid-cols-4">
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Nome (opcional)"
          className="rounded-lg bg-[var(--bg-input)] px-3 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none"
        />
        <select
          value={triggerType}
          onChange={(e) =>
            setTriggerType(e.target.value as AutomationRule["triggerType"])
          }
          className="rounded-lg bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none"
        >
          <option value="app_running">Quando app abrir</option>
          <option value="battery_below">Bateria abaixo de (%)</option>
          <option value="after_hour">Após horário (hora)</option>
        </select>
        <input
          type="text"
          value={triggerValue}
          onChange={(e) => setTriggerValue(e.target.value)}
          placeholder={
            triggerType === "app_running"
              ? "Ex.: obs64, valorant"
              : triggerType === "battery_below"
              ? "Ex.: 20"
              : "Ex.: 22"
          }
          className="rounded-lg bg-[var(--bg-input)] px-3 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none"
        />
        <div className="flex items-center gap-1.5">
          <select
            value={envMode}
            onChange={(e) => setEnvMode(e.target.value)}
            className="min-w-0 flex-1 rounded-lg bg-[var(--bg-input)] px-2 py-1.5 text-xs text-[var(--text-primary)] outline-none"
          >
            <option value="gamer">Gamer</option>
            <option value="balanced">Equilibrado</option>
            <option value="eco">Economia</option>
            <option value="">Manter modo</option>
          </select>
          <button
            type="button"
            onClick={() => setPauseWallpaper((v) => !v)}
            title="Pausar wallpaper ao ativar"
            className={`cursor-pointer rounded-lg px-2 py-1.5 text-[10px] font-semibold ${
              pauseWallpaper
                ? "bg-[#22c55e]/20 text-[var(--accent-green-text)]"
                : "bg-[var(--bg-input)] text-[var(--text-muted)]"
            }`}
          >
            WP
          </button>
          <button
            type="button"
            onClick={addRule}
            className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-[#22c55e] px-2.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-[#4ade80]"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </section>
  );
}
