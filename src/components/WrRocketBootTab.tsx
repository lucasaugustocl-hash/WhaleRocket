import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  Check,
  Film,
  Play,
  Rocket,
  RotateCcw,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { useEffect, useState } from "react";
import type { RocketBootConfig } from "./RocketBootWindow";
import { WrToggleSwitch } from "./WrToggleSwitch";

const DEFAULT_CFG: RocketBootConfig = {
  enabled: false,
  preset: "whale-launch",
  welcomeText: "Bem-vindo ao seu PC",
  subtitleText: "Whale Rocket Suite",
  durationSec: 3,
  customMediaPath: null,
  quietWindowsBoot: false,
};

const BOOT_PRESETS = [
  {
    id: "whale-launch",
    name: "Whale Rocket Launch",
    desc: "Logo oficial com aura neon verde/roxo e barra de ignição.",
    previewBg:
      "radial-gradient(circle at 50% 30%, rgba(34,197,94,0.35), rgba(147,51,234,0.25) 55%, #060811 100%)",
    bar: "linear-gradient(90deg,#22c55e,#a855f7)",
  },
  {
    id: "cyber-sonar",
    name: "Cyber Sonar Pulse",
    desc: "Ondas concêntricas de radar futurista com visual HUD.",
    previewBg:
      "radial-gradient(circle at 50% 50%, rgba(6,182,212,0.35), #040914 75%)",
    bar: "linear-gradient(90deg,#06b6d4,#22c55e)",
  },
  {
    id: "liquid-aurora",
    name: "Liquid Glass Aurora",
    desc: "Luzes fluidas esmeralda e violeta estilo vidro líquido.",
    previewBg:
      "radial-gradient(circle at 20% 25%, #0ea5e9 0%, #0f172a 55%, #3b0764 100%)",
    bar: "linear-gradient(90deg,#38bdf8,#a855f7)",
  },
  {
    id: "minimal-oled",
    name: "Minimal Pro OLED",
    desc: "Preto absoluto OLED, tipografia limpa e barra ultrafina.",
    previewBg: "#000000",
    bar: "#ffffff",
  },
  {
    id: "gamer-hyperdrive",
    name: "Gamer Hyperdrive",
    desc: "Efeito estelar warp-speed em 60 FPS com brilho neon.",
    previewBg:
      "radial-gradient(circle at 50% 50%, rgba(168,85,247,0.35), #05070e 75%)",
    bar: "linear-gradient(90deg,#22c55e,#c084fc)",
  },
  {
    id: "custom-media",
    name: "Mídia Personalizada",
    desc: "Use seu próprio vídeo (.mp4/.webm), GIF ou imagem.",
    previewBg:
      "linear-gradient(135deg, rgba(34,197,94,0.18), rgba(59,130,246,0.18), #0b0f19)",
    bar: "linear-gradient(90deg,#22c55e,#38bdf8)",
  },
] as const;

export function WrRocketBootTab() {
  const [cfg, setCfg] = useState<RocketBootConfig>(DEFAULT_CFG);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyQuiet, setBusyQuiet] = useState(false);

  useEffect(() => {
    invoke<RocketBootConfig>("get_rocket_boot_config")
      .then((c) => c && setCfg(c))
      .catch(() => {});
    const unlisten = listen<RocketBootConfig>("wr-boot-config-updated", (ev) => {
      if (ev.payload) setCfg(ev.payload);
    });
    return () => {
      unlisten.then((f) => f()).catch(() => {});
    };
  }, []);

  const savePatch = async (patch: Partial<RocketBootConfig>) => {
    const next = { ...cfg, ...patch };
    setCfg(next);
    try {
      const saved = await invoke<RocketBootConfig>("save_rocket_boot_config", {
        config: next,
      });
      setCfg(saved);
    } catch {
      // ignore
    }
  };

  const handlePickMedia = async () => {
    try {
      const picked = await invoke<string | null>("pick_rocket_boot_media");
      if (picked) {
        await savePatch({ preset: "custom-media", customMediaPath: picked });
        setNotice("Mídia personalizada salva para o Rocket Boot!");
        window.setTimeout(() => setNotice(null), 3000);
      }
    } catch {
      // ignore
    }
  };

  const handleToggleQuietBoot = async (next: boolean) => {
    setBusyQuiet(true);
    setNotice(null);
    try {
      const updated = await invoke<RocketBootConfig>("set_quiet_windows_boot", {
        enabled: next,
      });
      setCfg(updated);
      setNotice(
        next
          ? "Boot silencioso do Windows ativado com segurança."
          : "Boot padrão do Windows restaurado."
      );
      window.setTimeout(() => setNotice(null), 3500);
    } catch (err) {
      setNotice(
        typeof err === "string" ? err : "Não foi possível alterar esta opção."
      );
    } finally {
      setBusyQuiet(false);
    }
  };

  const handleReset = async () => {
    try {
      const def = await invoke<RocketBootConfig>("reset_rocket_boot_defaults");
      setCfg(def);
      setNotice("Rocket Boot restaurado para o padrão original.");
      window.setTimeout(() => setNotice(null), 3000);
    } catch {
      // ignore
    }
  };

  return (
    <div className="space-y-5 pb-6">
      {/* Top Action Bar */}
      <section className="wr-glass-card flex flex-wrap items-center justify-between gap-4 rounded-2xl p-5">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#22c55e]/15 text-[#4ade80]">
            <Rocket className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
              Ativar Rocket Boot ao iniciar o Windows
            </h3>
            <p className="text-xs text-[var(--text-muted)]">
              Exibe sua animação personalizada em tela cheia (60 FPS) assim que o PC liga.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => void invoke("preview_rocket_boot")}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-purple-600 px-4 py-2 text-xs font-bold text-white transition-colors hover:bg-purple-500"
          >
            <Play className="h-3.5 w-3.5" />
            Testar em Tela Cheia
          </button>

          <button
            type="button"
            onClick={() => void handleReset()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2 text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Restaurar Padrão
          </button>
        </div>
      </section>

      {/* Global Compatibility & Security Banner */}
      <div className="flex items-center gap-2.5 rounded-2xl border border-[#22c55e]/25 bg-[#22c55e]/8 px-4 py-3">
        <ShieldCheck className="h-4 w-4 shrink-0 text-[#4ade80]" />
        <p className="text-xs text-[var(--text-primary)]">
          <strong>Windows 10 e 11:</strong> a animação roda depois que você entra no Windows e não altera a inicialização do PC. Somente o <strong>Boot Silencioso</strong>, abaixo, muda uma opção de inicialização do Windows.
        </p>
      </div>

      {notice && (
        <div className="rounded-xl border border-sky-400/35 bg-sky-500/12 px-4 py-2.5 text-xs font-medium text-sky-300">
          {notice}
        </div>
      )}

      {/* Animation Presets Gallery */}
      <section className="space-y-3">
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-purple-400" />
          <h3 className="text-sm font-semibold text-[var(--text-primary)]">
            Modelos de Animação
          </h3>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {BOOT_PRESETS.map((p) => {
            const active = cfg.preset === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => void savePatch({ preset: p.id })}
                className={`wr-glass-card group flex cursor-pointer flex-col overflow-hidden rounded-2xl border text-left transition-all ${
                  active
                    ? "border-[#22c55e]/60 ring-1 ring-[#22c55e]/40"
                    : "border-[var(--border-subtle)] hover:border-purple-400/40"
                }`}
              >
                {/* Live Mini Preview */}
                <div
                  className="relative flex h-28 w-full flex-col items-center justify-center overflow-hidden p-3"
                  style={{ background: p.previewBg }}
                >
                  {p.id === "cyber-sonar" && (
                    <div className="pointer-events-none absolute h-20 w-20 rounded-full border border-cyan-400/40 animate-ping" />
                  )}
                  <span className="relative z-10 text-xs font-bold text-white drop-shadow">
                    {cfg.welcomeText || "Bem-vindo ao seu PC"}
                  </span>
                  <div className="relative z-10 mt-2.5 h-1 w-24 overflow-hidden rounded-full bg-white/20">
                    <div
                      className="h-full w-2/3 rounded-full"
                      style={{ background: p.bar }}
                    />
                  </div>
                  {active && (
                    <span className="absolute right-2 top-2 inline-flex items-center gap-1 rounded-full bg-[#22c55e] px-2 py-0.5 text-[10px] font-bold text-slate-950">
                      <Check className="h-3 w-3" />
                      Ativo
                    </span>
                  )}
                </div>

                <div className="p-3.5">
                  <p className="text-xs font-semibold text-[var(--text-primary)]">
                    {p.name}
                  </p>
                  <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                    {p.desc}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Customization Controls */}
      <section className="wr-glass-card grid grid-cols-1 gap-4 rounded-2xl p-5 md:grid-cols-2">
        <div className="space-y-3">
          <label className="block space-y-1">
            <span className="text-xs font-semibold text-[var(--text-primary)]">
              Texto de Boas-Vindas
            </span>
            <input
              type="text"
              value={cfg.welcomeText}
              onChange={(e) => setCfg({ ...cfg, welcomeText: e.target.value })}
              onBlur={() => void savePatch({ welcomeText: cfg.welcomeText })}
              placeholder="Ex.: Bem-vindo de volta"
              className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2 text-xs text-[var(--text-primary)] outline-none focus:border-[#22c55e]/50"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-semibold text-[var(--text-primary)]">
              Subtítulo (Opcional)
            </span>
            <input
              type="text"
              value={cfg.subtitleText}
              onChange={(e) => setCfg({ ...cfg, subtitleText: e.target.value })}
              onBlur={() => void savePatch({ subtitleText: cfg.subtitleText })}
              placeholder="Ex.: Whale Rocket Suite"
              className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2 text-xs text-[var(--text-primary)] outline-none focus:border-[#22c55e]/50"
            />
          </label>
        </div>

        <div className="space-y-3">
          <div className="space-y-1.5">
            <span className="text-xs font-semibold text-[var(--text-primary)]">
              Duração da Animação
            </span>
            <div className="flex items-center gap-1.5">
              {[2, 3, 4, 5].map((sec) => (
                <button
                  key={sec}
                  type="button"
                  onClick={() => void savePatch({ durationSec: sec })}
                  className={`flex-1 cursor-pointer rounded-xl py-2 text-xs font-semibold transition-colors ${
                    cfg.durationSec === sec
                      ? "bg-[#22c55e] text-slate-950"
                      : "bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {sec}s
                </button>
              ))}
            </div>
          </div>

          {cfg.preset === "custom-media" && (
            <div className="space-y-1.5">
              <span className="text-xs font-semibold text-[var(--text-primary)]">
                Arquivo de Vídeo / GIF / Imagem
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handlePickMedia()}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-purple-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-purple-500"
                >
                  <Film className="h-3.5 w-3.5" />
                  Escolher Arquivo
                </button>
                <span className="truncate text-[11px] text-[var(--text-muted)]">
                  {cfg.customMediaPath
                    ? cfg.customMediaPath.split(/[\\/]/).pop()
                    : "Nenhum arquivo selecionado"}
                </span>
              </div>
            </div>
          )}

          <div className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3.5 py-2.5">
            <div>
              <p className="text-xs font-semibold text-[var(--text-primary)]">
                Boot Silencioso do Windows (Quiet Boot)
              </p>
              <p className="text-[11px] text-[var(--text-muted)]">
                Oculta o logo do Windows enquanto o PC liga. Pode ser desligado aqui e é desfeito ao desinstalar. Se o disco usa BitLocker, guarde a chave de recuperação antes.
              </p>
            </div>
            <WrToggleSwitch
              checked={cfg.quietWindowsBoot}
              disabled={busyQuiet}
              onChange={(next) => void handleToggleQuietBoot(next)}
              title="Ativar ou desativar Boot Silencioso do Windows"
            />
          </div>
        </div>
      </section>
    </div>
  );
}
