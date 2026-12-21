import { getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import pkg from "../../package.json";
import { UpdateSettingsCard } from "../components/settings/UpdateSettingsCard";
import type { EstadoAtualizacao } from "../hooks/useAtualizacao";
import { AutomationsSettingsCard } from "../components/settings/AutomationsSettingsCard";
import { HotkeysSettingsCard } from "../components/settings/HotkeysSettingsCard";
import {
  Activity,
  Bell,
  Check,
  Cpu,
  Plus,
  Power,
  Rocket,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import whaleLogoDark from "../assets/whale-logo-dark.png";
import whaleLogoLight from "../assets/whale-logo-light.png";
import { ModuleWhaleEmblem } from "../components/ModuleWhaleEmblem";
import type { AppTheme } from "../components/Sidebar";
import type {
  AppPreferences,
  AutoCleanSchedule,
  GlassMode,
} from "../types/settings";

interface SettingsProps {
  theme: AppTheme;
  onThemeChange: (theme: AppTheme) => void;
  prefs: AppPreferences;
  onUpdatePrefs: (patch: Partial<AppPreferences>) => void;
  update: EstadoAtualizacao;
}

interface ThemeOption {
  id: AppTheme;
  label: string;
  group: "pro" | "creative";
  swatches: [string, string];
}

const THEME_OPTIONS: ThemeOption[] = [
  { id: "dark", label: "Preto Fosco", group: "pro", swatches: ["#111118", "#22c55e"] },
  { id: "professional", label: "Profissional", group: "pro", swatches: ["#1a1e26", "#94a3b8"] },
  { id: "carbon", label: "Carbono & Ouro", group: "pro", swatches: ["#1a1714", "#f59e0b"] },
  { id: "emerald", label: "Esmeralda Noturno", group: "pro", swatches: ["#072620", "#10b981"] },
  { id: "light", label: "Claro Gelo", group: "pro", swatches: ["#d6deea", "#16a34a"] },
  { id: "purple", label: "Roxo Oficial", group: "creative", swatches: ["#2b0d47", "#a855f7"] },
  { id: "ocean", label: "Azul Ocean", group: "creative", swatches: ["#041530", "#38bdf8"] },
  { id: "futuristic", label: "Holográfico HUD", group: "creative", swatches: ["#1b1f29", "#ffffff"] },
  { id: "sunset", label: "Cyber Sunset", group: "creative", swatches: ["#240f2e", "#f472b6"] },
  { id: "aurora", label: "Aurora Boreal", group: "creative", swatches: ["#092234", "#2dd4bf"] },
];

const GLASS_OPTIONS: { id: GlassMode; label: string }[] = [
  { id: "high", label: "Mais Transparente" },
  { id: "balanced", label: "Equilibrado" },
  { id: "solid", label: "Sólido" },
];

export function Settings({
  theme,
  onThemeChange,
  prefs,
  onUpdatePrefs,
  update,
}: SettingsProps) {
  const activeLogo = theme === "light" ? whaleLogoLight : whaleLogoDark;
  const [autoStart, setAutoStart] = useState(false);
  const [savingAutoStart, setSavingAutoStart] = useState(false);
  const [newAppInput, setNewAppInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [appVersion, setAppVersion] = useState(pkg.version);

  useEffect(() => {
    invoke<boolean>("get_auto_start")
      .then(setAutoStart)
      .catch(() => {});
    getVersion()
      .then((v) => {
        if (v) setAppVersion(v);
      })
      .catch(() => {});
  }, []);

  const handleToggleAutoStart = async () => {
    const next = !autoStart;
    setSavingAutoStart(true);
    setError(null);
    try {
      await invoke("set_auto_start", { enabled: next });
      setAutoStart(next);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Não foi possível alterar a inicialização automática."
      );
    } finally {
      setSavingAutoStart(false);
    }
  };

  return (
    <div className="space-y-5 pb-6">
      <header className="flex items-center gap-3.5">
        <ModuleWhaleEmblem module="settings" theme={theme} />
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-[var(--text-primary)]">
            Configurações
          </h2>
          <p className="mt-1 text-xs text-[var(--text-muted)]">
            Personalize o tema, o estilo visual e as preferências do Whale
            Rocket.
          </p>
        </div>
      </header>

      {error && (
        <div className="rounded-xl border border-rose-500/25 bg-rose-500/10 px-4 py-3 text-xs text-[var(--status-danger)]">
          {error}
        </div>
      )}

      {/* Enhanced Appearance & Themes Section */}
      <section className="wr-glass-card rounded-2xl p-5">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[var(--bg-subtle)] text-[var(--accent-green-text)]">
              <Sparkles className="h-4 w-4" />
            </span>
            <div>
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                Aparência & Temas
              </h3>
              <p className="text-[11px] text-[var(--text-muted)]">
                Escolha o estilo visual e o nível de transparência da janela
              </p>
            </div>
          </div>

          <div className="inline-flex rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-1">
            {GLASS_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => onUpdatePrefs({ glassMode: opt.id })}
                className={`cursor-pointer rounded-lg px-3 py-1.5 text-[11px] font-medium transition-colors ${
                  prefs.glassMode === opt.id
                    ? "bg-[var(--bg-card-hover)] font-semibold text-[var(--text-primary)] shadow-sm ring-1 ring-[var(--border-strong)]"
                    : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-4">
          {(
            [
              { key: "pro", title: "Clássicos & Profissionais" },
              { key: "creative", title: "Criativos & Atmosféricos" },
            ] as const
          ).map((group) => (
            <div key={group.key}>
              <p className="mb-2 text-[10.5px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
                {group.title}
              </p>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
                {THEME_OPTIONS.filter((t) => t.group === group.key).map((opt) => {
                  const selected = theme === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onThemeChange(opt.id)}
                      className={`group flex cursor-pointer items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left transition-all ${
                        selected
                          ? "border-[var(--accent-green-text)] bg-[var(--bg-card-active)]"
                          : "border-[var(--border-subtle)] bg-[var(--bg-subtle)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-card-hover)]"
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="flex shrink-0 items-center -space-x-1">
                          <span
                            className="h-3.5 w-3.5 rounded-full ring-1 ring-white/25"
                            style={{ backgroundColor: opt.swatches[0] }}
                          />
                          <span
                            className="h-3.5 w-3.5 rounded-full ring-1 ring-white/25"
                            style={{ backgroundColor: opt.swatches[1] }}
                          />
                        </span>
                        <span className="truncate text-xs font-medium text-[var(--text-primary)]">
                          {opt.label}
                        </span>
                      </div>
                      {selected && (
                        <Check className="h-3.5 w-3.5 shrink-0 text-[var(--accent-green-text)]" />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </section>

      <UpdateSettingsCard prefs={prefs} onUpdatePrefs={onUpdatePrefs} update={update} />

      {/* System & Behavior (without Admin toggle) */}
      <section className="wr-glass-card rounded-2xl p-5">
        <div className="mb-4 flex items-center gap-2">
          <Power className="h-4 w-4 text-[var(--accent-purple-text)]" />
          <h3 className="text-sm font-semibold text-[var(--text-primary)]">
            Sistema & Inicialização
          </h3>
        </div>

        <div className="space-y-3">
          <div className="flex items-center justify-between gap-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-4 py-3.5">
            <div>
              <p className="text-sm font-medium text-[var(--text-primary)]">
                Iniciar junto com o Windows
              </p>
              <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                Abre o Whale Rocket automaticamente ao fazer login no
                computador.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={autoStart}
              disabled={savingAutoStart}
              onClick={handleToggleAutoStart}
              className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors disabled:opacity-50 ${
                autoStart ? "bg-[#22c55e]" : "bg-[var(--border-strong)]"
              }`}
            >
              <span
                className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                  autoStart ? "translate-x-6" : "translate-x-1"
                }`}
              />
            </button>
          </div>

          <div className="flex items-center justify-between gap-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-4 py-3.5">
            <div>
              <p className="text-sm font-medium text-[var(--text-primary)]">
                Manter na bandeja do Windows ao fechar
              </p>
              <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                Ao fechar a janela (X), mantém o app em segundo plano na bandeja
                com telemetria rápida. Minimizar mantém normalmente na barra de
                tarefas.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={prefs.minimizeToTray}
              onClick={() =>
                onUpdatePrefs({ minimizeToTray: !prefs.minimizeToTray })
              }
              className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                prefs.minimizeToTray
                  ? "bg-[#22c55e]"
                  : "bg-[var(--border-strong)]"
              }`}
            >
              <span
                className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                  prefs.minimizeToTray ? "translate-x-6" : "translate-x-1"
                }`}
              />
            </button>
          </div>
        </div>
      </section>

      {/* Smart Alerts, Scheduled Auto Cleanup & Auto Game/Work Profiles */}
      <section className="wr-glass-card rounded-2xl p-5">
        <div className="mb-4 flex items-center gap-2">
          <Bell className="h-4 w-4 text-[var(--accent-green-text)]" />
          <h3 className="text-sm font-semibold text-[var(--text-primary)]">
            Alertas Inteligentes & Automação
          </h3>
        </div>

        <div className="space-y-3">
          {/* High Temperature Alerts — Separate Compact CPU & GPU Controls */}
          <div className="space-y-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-4 py-3.5">
            <div>
              <p className="text-sm font-medium text-[var(--text-primary)]">
                Alertas de Temperatura Alta
              </p>
              <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                Mostra um aviso discreto quando o processador ou a placa de
                vídeo ultrapassarem o limite escolhido.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-2 pt-0.5 lg:grid-cols-2">
              {/* CPU Temp Control */}
              <div className="flex items-center justify-between gap-2 rounded-lg bg-[var(--bg-subtle)] px-3 py-2">
                <span className="text-xs font-semibold text-[var(--text-primary)]">
                  CPU
                </span>
                <div className="flex items-center gap-2">
                  <div className="flex items-center rounded-md bg-[var(--bg-card)] p-0.5 text-[11px]">
                    {([80, 85, 90] as const).map((deg) => (
                      <button
                        key={deg}
                        type="button"
                        onClick={() =>
                          onUpdatePrefs({ cpuTempAlertThresholdC: deg })
                        }
                        className={`cursor-pointer rounded px-1.5 py-0.5 font-medium transition-colors ${
                          prefs.cpuTempAlertThresholdC === deg
                            ? "bg-[var(--bg-card-hover)] text-[var(--text-primary)]"
                            : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                        }`}
                      >
                        {deg}°C
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={prefs.cpuTempAlertEnabled}
                    onClick={() =>
                      onUpdatePrefs({
                        cpuTempAlertEnabled: !prefs.cpuTempAlertEnabled,
                      })
                    }
                    className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                      prefs.cpuTempAlertEnabled
                        ? "bg-[#22c55e]"
                        : "bg-[var(--border-strong)]"
                    }`}
                  >
                    <span
                      className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                        prefs.cpuTempAlertEnabled
                          ? "translate-x-4.5"
                          : "translate-x-0.5"
                      }`}
                    />
                  </button>
                </div>
              </div>

              {/* GPU Temp Control */}
              <div className="flex items-center justify-between gap-2 rounded-lg bg-[var(--bg-subtle)] px-3 py-2">
                <span className="text-xs font-semibold text-[var(--text-primary)]">
                  GPU
                </span>
                <div className="flex items-center gap-2">
                  <div className="flex items-center rounded-md bg-[var(--bg-card)] p-0.5 text-[11px]">
                    {([75, 80, 85, 90] as const).map((deg) => (
                      <button
                        key={deg}
                        type="button"
                        onClick={() =>
                          onUpdatePrefs({ gpuTempAlertThresholdC: deg })
                        }
                        className={`cursor-pointer rounded px-1.5 py-0.5 font-medium transition-colors ${
                          prefs.gpuTempAlertThresholdC === deg
                            ? "bg-[var(--bg-card-hover)] text-[var(--text-primary)]"
                            : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                        }`}
                      >
                        {deg}°C
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={prefs.gpuTempAlertEnabled}
                    onClick={() =>
                      onUpdatePrefs({
                        gpuTempAlertEnabled: !prefs.gpuTempAlertEnabled,
                      })
                    }
                    className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                      prefs.gpuTempAlertEnabled
                        ? "bg-[#22c55e]"
                        : "bg-[var(--border-strong)]"
                    }`}
                  >
                    <span
                      className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                        prefs.gpuTempAlertEnabled
                          ? "translate-x-4.5"
                          : "translate-x-0.5"
                      }`}
                    />
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Low Disk Space Alert */}
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-4 py-3.5">
            <div>
              <p className="text-sm font-medium text-[var(--text-primary)]">
                Alerta de Pouco Espaço em Disco
              </p>
              <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                Avisa quando o disco principal ficar abaixo do percentual livre
                definido.
              </p>
            </div>
            <div className="flex items-center gap-3">
              <div className="flex items-center rounded-lg bg-[var(--bg-subtle)] p-0.5 text-xs">
                {([10, 15, 20] as const).map((pct) => (
                  <button
                    key={pct}
                    type="button"
                    onClick={() => onUpdatePrefs({ diskAlertMinFreePct: pct })}
                    className={`cursor-pointer rounded-md px-2 py-1 font-medium transition-colors ${
                      prefs.diskAlertMinFreePct === pct
                        ? "bg-[var(--bg-card-hover)] text-[var(--text-primary)]"
                        : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {pct}%
                  </button>
                ))}
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={prefs.diskAlertEnabled}
                onClick={() =>
                  onUpdatePrefs({ diskAlertEnabled: !prefs.diskAlertEnabled })
                }
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                  prefs.diskAlertEnabled
                    ? "bg-[#22c55e]"
                    : "bg-[var(--border-strong)]"
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                    prefs.diskAlertEnabled ? "translate-x-6" : "translate-x-1"
                  }`}
                />
              </button>
            </div>
          </div>

          {/* Scheduled Auto Rocket Cleanup */}
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-4 py-3.5">
            <div>
              <p className="text-sm font-medium text-[var(--text-primary)]">
                Limpeza Rocket Automática
              </p>
              <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                Remove arquivos temporários e libera memória automaticamente sem
                interromper o seu uso.
              </p>
            </div>
            <div className="flex items-center rounded-lg bg-[var(--bg-subtle)] p-0.5 text-xs">
              {(
                [
                  { id: "off", label: "Desativada" },
                  { id: "weekly", label: "Semanal" },
                  { id: "startup", label: "Ao abrir" },
                ] as { id: AutoCleanSchedule; label: string }[]
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onUpdatePrefs({ autoCleanSchedule: opt.id })}
                  className={`cursor-pointer rounded-md px-2.5 py-1 font-medium transition-colors ${
                    prefs.autoCleanSchedule === opt.id
                      ? "bg-[var(--bg-card-hover)] text-[var(--text-primary)]"
                      : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Auto Rocket Profile (Game / Heavy Work Mode) */}
          <div className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-4 py-3.5">
            <div className="flex items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-1.5">
                  <Rocket className="h-3.5 w-3.5 text-[var(--accent-purple-text)]" />
                  <p className="text-sm font-medium text-[var(--text-primary)]">
                    Modo Rocket Automático (Jogos e Programas Pesados)
                  </p>
                </div>
                <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                  Coloca a energia em melhor desempenho quando um dos programas
                  abaixo for aberto e devolve como estava ao fechar.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={prefs.autoRocketEnabled}
                onClick={() =>
                  onUpdatePrefs({
                    autoRocketEnabled: !prefs.autoRocketEnabled,
                  })
                }
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                  prefs.autoRocketEnabled
                    ? "bg-[#22c55e]"
                    : "bg-[var(--border-strong)]"
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                    prefs.autoRocketEnabled ? "translate-x-6" : "translate-x-1"
                  }`}
                />
              </button>
            </div>

            {prefs.autoRocketEnabled && (
              <div className="space-y-2.5 border-t border-[var(--border-subtle)] pt-3">
                <div className="flex flex-wrap gap-1.5">
                  {prefs.autoRocketApps.map((appName) => (
                    <span
                      key={appName}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)]"
                    >
                      {appName}
                      <button
                        type="button"
                        title="Remover da lista"
                        onClick={() =>
                          onUpdatePrefs({
                            autoRocketApps: prefs.autoRocketApps.filter(
                              (a) => a !== appName
                            ),
                          })
                        }
                        className="cursor-pointer text-[var(--text-muted)] hover:text-[var(--status-danger)]"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>

                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={newAppInput}
                    onChange={(e) => setNewAppInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && newAppInput.trim()) {
                        const clean = newAppInput.trim().toLowerCase();
                        if (!prefs.autoRocketApps.includes(clean)) {
                          onUpdatePrefs({
                            autoRocketApps: [...prefs.autoRocketApps, clean],
                          });
                        }
                        setNewAppInput("");
                      }
                    }}
                    placeholder="Ex.: cyberpunk2077.exe ou photoshop.exe"
                    className="flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-purple-500/50 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const clean = newAppInput.trim().toLowerCase();
                      if (clean && !prefs.autoRocketApps.includes(clean)) {
                        onUpdatePrefs({
                          autoRocketApps: [...prefs.autoRocketApps, clean],
                        });
                      }
                      setNewAppInput("");
                    }}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-[#22c55e] px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-[#4ade80]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Adicionar
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Global Configurable Keyboard Hotkeys */}
      <HotkeysSettingsCard />

      {/* Automated Rules ("When X happens, do Y") */}
      <AutomationsSettingsCard />

      {/* Engine & About */}
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="wr-glass-card rounded-2xl p-5">
          <div className="mb-4 flex items-center gap-2">
            <Activity className="h-4 w-4 text-[var(--accent-purple-text)]" />
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
              Motor Nativo
            </h3>
          </div>

          <div className="divide-y divide-[var(--border-subtle)] text-xs">
            <div className="flex items-center justify-between py-2.5 first:pt-0">
              <span className="text-[var(--text-muted)]">Status do Motor</span>
              <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--accent-green-text)]">
                <ShieldCheck className="h-3.5 w-3.5" />
                Ativo • 100% Local
              </span>
            </div>
            <div className="flex items-center justify-between py-2.5">
              <span className="text-[var(--text-muted)]">Núcleo de Sistema</span>
              <span className="font-medium text-[var(--text-primary)]">
                Rust + Tauri v2
              </span>
            </div>
            <div className="flex items-center justify-between py-2.5">
              <span className="text-[var(--text-muted)]">Efeito de Janela</span>
              <span className="font-medium text-[var(--text-primary)]">
                Windows Acrylic Glass (DWM)
              </span>
            </div>
            <div className="flex items-center justify-between py-2.5 last:pb-0">
              <span className="text-[var(--text-muted)]">Consumo</span>
              <span className="font-medium text-[var(--text-primary)]">
                Baixo impacto em RAM e CPU
              </span>
            </div>
          </div>
        </div>

        <div className="wr-glass-card flex flex-col justify-between rounded-2xl p-5">
          <div className="flex items-center gap-3.5">
            <img
              src={activeLogo}
              alt="Whale Rocket"
              className="h-12 w-12 object-contain"
            />
            <div>
              <h3 className="text-base font-semibold text-[var(--text-primary)]">
                Whale Rocket Suite
              </h3>
              <p className="text-xs text-[var(--text-muted)]">
                Versão {appVersion} Beta • Otimizador & Raio-X para Windows
              </p>
            </div>
          </div>

          <div className="mt-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3.5 text-xs text-[var(--text-secondary)]">
            <div className="flex items-center gap-2 font-medium text-[var(--text-primary)]">
              <Cpu className="h-3.5 w-3.5 text-[var(--accent-purple-text)]" />
              <span>Privacidade e Segurança</span>
            </div>
            <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-muted)]">
              Todas as leituras de telemetria, hardware, inicialização e limpeza
              são executadas localmente no seu computador, sem envio de dados
              externos.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
