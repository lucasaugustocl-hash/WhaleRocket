import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { AlertTriangle, CheckCircle2, Keyboard, RefreshCw, RotateCcw } from "lucide-react";
import { useEffect, useState } from "react";

interface HotkeyRegStatus {
  key: string;
  combo: string;
  registered: boolean;
  errorCode: number;
  usingFallback: boolean;
}

export interface HotkeysConfig {
  toggleVideoRecord: string;
  capturePhoto: string;
  toggleGamingOverlay: string;
  cycleOverlayLayout: string;
  cycleOverlayPosition: string;
  togglePalette: string;
}

const DEFAULT_HOTKEYS: HotkeysConfig = {
  toggleVideoRecord: "Ctrl+Alt+F9",
  capturePhoto: "Ctrl+Alt+F8",
  toggleGamingOverlay: "AltGr+F12",
  cycleOverlayLayout: "AltGr+F11",
  cycleOverlayPosition: "AltGr+F7",
  togglePalette: "Ctrl+Alt+Space",
};

const KNOWN_MARKET_CONFLICTS: Record<string, string> = {
  "ALT+SPACE": "Gemini / PowerToys Run / Menu do Windows",
  "ALT+Z": "NVIDIA GeForce Experience",
  "ALT+F9": "NVIDIA ShadowPlay (Gravação)",
  "ALT+F10": "NVIDIA Instant Replay",
  "ALT+R": "AMD Software Adrenalin",
  "CTRL+SHIFT+O": "AMD Overlay de Métricas",
  "CTRL+SHIFT+E": "AMD Gravação",
  "ALT+F4": "Fechar janela do Windows",
};

const HOTKEY_FIELDS: {
  key: keyof HotkeysConfig;
  label: string;
  desc: string;
}[] = [
  {
    key: "togglePalette",
    label: "Abrir / Fechar WR Palette (Área de Transferência)",
    desc: "Abre o histórico completo da área de transferência com busca, filtros, prévia e itens fixados.",
  },
  {
    key: "toggleVideoRecord",
    label: "Iniciar / Parar Gravação de Vídeo",
    desc: "Inicia gravação rápida da tela principal e salva automaticamente em Vídeos ao pressionar novamente.",
  },
  {
    key: "capturePhoto",
    label: "Captura Rápida de Foto (WR Live)",
    desc: "Abre imediatamente o overlay de captura de foto em qualquer tela.",
  },
  {
    key: "toggleGamingOverlay",
    label: "Mostrar / Ocultar WR Overlay",
    desc: "Alterna o HUD de FPS, temperaturas e clocks durante os jogos.",
  },
  {
    key: "cycleOverlayLayout",
    label: "Trocar Modelo do WR Overlay no Jogo",
    desc: "Alterna ao vivo entre Vertical, Barra Horizontal e Minimalista sem sair do jogo.",
  },
  {
    key: "cycleOverlayPosition",
    label: "Trocar Posição do WR Overlay no Jogo",
    desc: "Move o HUD entre os cantos da tela (Topo Esq., Topo Dir., Base Dir., Base Esq., Centro) sem sair do jogo.",
  },
];

function formatKeyEventToCombo(e: KeyboardEvent): string | null {
  if (
    e.key === "Control" ||
    e.key === "Alt" ||
    e.key === "Shift" ||
    e.key === "Meta"
  ) {
    return null;
  }

  let mainKey = "";
  if (/^F([1-9]|1[0-2])$/i.test(e.key)) {
    mainKey = e.key.toUpperCase();
  } else if (/^[a-z0-9]$/i.test(e.key)) {
    mainKey = e.key.toUpperCase();
  } else if (e.key === "PrintScreen") {
    mainKey = "PrintScreen";
  } else if (e.key === "Insert") {
    mainKey = "Insert";
  } else if (e.key === "Delete") {
    mainKey = "Delete";
  } else if (e.key === "Home") {
    mainKey = "Home";
  } else if (e.key === "End") {
    mainKey = "End";
  } else if (e.key === "PageUp") {
    mainKey = "PageUp";
  } else if (e.key === "PageDown") {
    mainKey = "PageDown";
  } else if (e.key === " ") {
    mainKey = "Space";
  } else {
    return null;
  }

  const parts: string[] = [];
  const isAltGr = e.getModifierState("AltGraph");
  if (isAltGr) {
    parts.push("AltGr");
  } else {
    if (e.ctrlKey) parts.push("Ctrl");
    if (e.altKey) parts.push("Alt");
  }
  if (e.shiftKey) parts.push("Shift");

  // Require at least one modifier unless it's a Function key (F1-F12) or PrintScreen
  if (parts.length === 0 && !/^F([1-9]|1[0-2])$/.test(mainKey) && mainKey !== "PrintScreen") {
    return null;
  }

  parts.push(mainKey);
  return parts.join("+");
}

export function HotkeysSettingsCard() {
  const [hotkeys, setHotkeys] = useState<HotkeysConfig>(DEFAULT_HOTKEYS);
  const [recordingKey, setRecordingKey] = useState<keyof HotkeysConfig | null>(null);
  const [savedHint, setSavedHint] = useState<string | null>(null);
  const [conflictWarn, setConflictWarn] = useState<string | null>(null);
  const [statuses, setStatuses] = useState<Record<string, HotkeyRegStatus>>({});
  const [testingStatus, setTestingStatus] = useState(false);

  const applyStatuses = (list: HotkeyRegStatus[]) => {
    const map: Record<string, HotkeyRegStatus> = {};
    for (const s of list) map[s.key] = s;
    setStatuses(map);
  };

  useEffect(() => {
    invoke<HotkeysConfig>("get_hotkeys_config")
      .then((cfg) => {
        if (cfg) setHotkeys(cfg);
      })
      .catch(() => {});
    invoke<HotkeyRegStatus[]>("get_hotkeys_status")
      .then((list) => {
        if (Array.isArray(list)) applyStatuses(list);
      })
      .catch(() => {});
    const unlisten = listen<HotkeyRegStatus[]>(
      "wr-hotkeys-status-updated",
      (ev) => {
        if (Array.isArray(ev.payload)) applyStatuses(ev.payload);
      }
    );
    return () => {
      unlisten.then((fn) => fn()).catch(() => {});
    };
  }, []);

  const handleTestHotkeys = async () => {
    setTestingStatus(true);
    try {
      const list = await invoke<HotkeyRegStatus[]>("get_hotkeys_status");
      if (Array.isArray(list)) {
        applyStatuses(list);
        const conflicts = list.filter((s) => !s.registered && s.combo);
        if (conflicts.length > 0) {
          setConflictWarn(
            `Conflito detectado em: ${conflicts
              .map((c) => c.combo)
              .join(", ")}. Outro app já usa esse atalho — recomendamos trocar.`
          );
        } else {
          setConflictWarn(null);
          setSavedHint("Todos os atalhos estão livres e ativos!");
          window.setTimeout(() => setSavedHint(null), 2400);
        }
      }
    } catch {
      // ignore
    } finally {
      setTestingStatus(false);
    }
  };

  const persist = async (next: HotkeysConfig) => {
    setHotkeys(next);
    try {
      await invoke("save_hotkeys_config", { config: next });
      setSavedHint("Atalhos salvos!");
      window.setTimeout(() => setSavedHint(null), 1800);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    if (!recordingKey) return;
    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") {
        setRecordingKey(null);
        return;
      }
      const combo = formatKeyEventToCombo(e);
      if (!combo) return;

      const norm = combo.toUpperCase();
      // Block duplicate shortcut inside Whale Rocket
      const duplicate = HOTKEY_FIELDS.find(
        (f) => f.key !== recordingKey && hotkeys[f.key].toUpperCase() === norm
      );
      if (duplicate) {
        setConflictWarn(
          `O atalho ${combo} já está atribuído a outra ação do Whale Rocket. Escolha outra combinação.`
        );
        setRecordingKey(null);
        return;
      }

      // Warn if shortcut conflicts with popular market tools
      const marketTool = KNOWN_MARKET_CONFLICTS[norm];
      if (marketTool) {
        setConflictWarn(
          `Atenção: ${combo} conflita com ${marketTool}. Recomendamos usar combinações com Ctrl+Alt.`
        );
        setRecordingKey(null);
        return;
      }

      setConflictWarn(null);
      const next = { ...hotkeys, [recordingKey]: combo };
      setRecordingKey(null);
      void persist(next);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [recordingKey, hotkeys]);

  return (
    <section className="wr-glass-card rounded-2xl p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Keyboard className="h-4 w-4 text-[var(--accent-green-text)]" />
          <div>
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
              Atalhos Globais do Teclado
            </h3>
            <p className="text-xs text-[var(--text-muted)]">
              Clique em um atalho e pressione a nova combinação (padrão livre de conflitos: Ctrl+Alt+...). Pressione Esc para cancelar.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {savedHint && (
            <span className="text-xs font-semibold text-[var(--accent-green-text)]">
              {savedHint}
            </span>
          )}
          <button
            type="button"
            onClick={() => void handleTestHotkeys()}
            disabled={testingStatus}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-[11px] font-semibold text-[var(--text-secondary)] hover:bg-[var(--bg-card-hover)] hover:text-[var(--text-primary)] disabled:opacity-50"
          >
            <RefreshCw className={`h-3 w-3 ${testingStatus ? "animate-spin" : ""}`} />
            Testar atalhos
          </button>
          <button
            type="button"
            onClick={() => {
              setConflictWarn(null);
              void persist(DEFAULT_HOTKEYS);
            }}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-[11px] font-semibold text-[var(--text-secondary)] hover:bg-[var(--bg-card-hover)] hover:text-[var(--text-primary)]"
          >
            <RotateCcw className="h-3 w-3" />
            Restaurar Padrões
          </button>
        </div>
      </div>

      {conflictWarn && (
        <div className="mb-3 rounded-xl border border-amber-400/35 bg-amber-500/12 px-3.5 py-2 text-xs font-medium text-amber-300">
          {conflictWarn}
        </div>
      )}

      <div className="space-y-2.5">
        {HOTKEY_FIELDS.map((field) => {
          const isRec = recordingKey === field.key;
          return (
            <div
              key={field.key}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-4 py-3"
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm font-medium text-[var(--text-primary)]">
                    {field.label}
                  </p>
                  {statuses[field.key] &&
                    (statuses[field.key].registered ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-[#22c55e]/15 px-1.5 py-0.5 text-[9.5px] font-semibold text-[var(--accent-green-text)]">
                        <CheckCircle2 className="h-2.5 w-2.5" />
                        Livre
                      </span>
                    ) : (
                      <span
                        title={`Código Win32: ${statuses[field.key].errorCode}`}
                        className="inline-flex items-center gap-1 rounded-full bg-amber-500/20 px-1.5 py-0.5 text-[9.5px] font-semibold text-amber-300"
                      >
                        <AlertTriangle className="h-2.5 w-2.5" />
                        Conflito
                      </span>
                    ))}
                </div>
                <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                  {field.desc}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRecordingKey(isRec ? null : field.key)}
                className={`min-w-[132px] cursor-pointer rounded-lg border px-3 py-1.5 text-center font-mono text-xs font-bold transition-all ${
                  isRec
                    ? "border-[#22c55e] bg-[#22c55e]/20 text-[#4ade80] shadow-[0_0_12px_rgba(34,197,94,0.3)]"
                    : "border-[var(--border-strong)] bg-[var(--bg-subtle)] text-[var(--text-primary)] hover:border-purple-400/50"
                }`}
              >
                {isRec ? "Pressione teclas..." : hotkeys[field.key]}
              </button>
            </div>
          );
        })}
      </div>
    </section>
  );
}
