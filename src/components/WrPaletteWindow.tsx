import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  Calculator,
  Camera,
  Clipboard,
  Coffee,
  Command,
  Cpu,
  Gamepad2,
  Leaf,
  Lock,
  Moon,
  Pin,
  Power,
  RefreshCw,
  RotateCcw,
  Scale,
  Search,
  Settings,
  Terminal,
  Trash2,
  Video,
  Zap,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

interface ClipboardEntry {
  id: string;
  text: string;
  preview: string;
  pinned: boolean;
  timestampMs: number;
}

interface PaletteItem {
  id: string;
  title: string;
  subtitle: string;
  category: string;
  keywords: string;
  icon: typeof Zap;
  accent: string;
  run: () => Promise<void> | void;
}

function tryEvalMath(raw: string): string | null {
  const cleaned = raw.trim().replace(/^=\s*/, "").replace(/,/g, ".");
  if (!cleaned) return null;
  if (!/[+\-*/%^()]/.test(cleaned)) return null;
  if (!/^[0-9+\-*/%^().\s]+$/.test(cleaned)) return null;
  try {
    const jsExpr = cleaned.replace(/\^/g, "**");
    // eslint-disable-next-line no-new-func
    const val = Function(`"use strict"; return (${jsExpr});`)();
    if (typeof val === "number" && Number.isFinite(val)) {
      const rounded = Math.round(val * 1000000) / 1000000;
      return rounded.toLocaleString("pt-BR", { maximumFractionDigits: 6 });
    }
  } catch {
    return null;
  }
  return null;
}

export function WrPaletteWindow() {
  const [modeTab, setModeTab] = useState<"commands" | "clipe">("commands");
  const [query, setQuery] = useState("");
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [clipHistory, setClipHistory] = useState<ClipboardEntry[]>([]);
  const [feedback, setFeedback] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const applySavedTheme = () => {
    try {
      const saved = localStorage.getItem("wr_theme") || "dark";
      const glass = localStorage.getItem("wr_glass_mode") || "balanced";
      document.documentElement.dataset.theme = saved;
      document.documentElement.dataset.glass = glass;
    } catch {
      document.documentElement.dataset.theme = "dark";
    }
  };

  const refreshClipboard = () => {
    invoke<ClipboardEntry[]>("get_clipboard_history")
      .then((list) => setClipHistory(Array.isArray(list) ? list : []))
      .catch(() => {});
  };

  useEffect(() => {
    applySavedTheme();
    refreshClipboard();
    window.setTimeout(() => inputRef.current?.focus(), 40);

    const unlistenOpen = listen("wr-palette-opened", () => {
      setQuery("");
      setSelectedIdx(0);
      setFeedback(null);
      applySavedTheme();
      refreshClipboard();
      window.setTimeout(() => inputRef.current?.focus(), 30);
    });

    const unlistenTheme = listen<{ theme: string; glassMode?: string }>(
      "wr-theme-changed",
      (ev) => {
        if (ev.payload?.theme) {
          document.documentElement.dataset.theme = ev.payload.theme;
        }
        if (ev.payload?.glassMode) {
          document.documentElement.dataset.glass = ev.payload.glassMode;
        }
      }
    );

    return () => {
      unlistenOpen.then((fn) => fn());
      unlistenTheme.then((fn) => fn());
    };
  }, []);

  const hidePalette = () => {
    invoke("hide_wr_palette").catch(() => {});
  };

  const baseCommands = useMemo<PaletteItem[]>(
    () => [
      {
        id: "env-balanced",
        title: "Modo de Ambiente: Equilibrado",
        subtitle: "Plano Equilibrado do Windows + retoma Wallpaper",
        category: "Ambiente",
        keywords: "modo ambiente equilibrado trabalho produtividade balanced",
        icon: Scale,
        accent: "text-sky-400",
        run: async () => {
          await invoke("apply_environment_mode", { mode: "balanced" });
          hidePalette();
        },
      },
      {
        id: "env-gamer",
        title: "Modo de Ambiente: Gamer",
        subtitle: "Ativa Melhor Desempenho + Boost de RAM + WR Gamer",
        category: "Ambiente",
        keywords: "modo ambiente gamer jogo fps boost desempenho",
        icon: Gamepad2,
        accent: "text-purple-400",
        run: async () => {
          await invoke("apply_environment_mode", { mode: "gamer" });
          hidePalette();
        },
      },
      {
        id: "env-eco",
        title: "Modo de Ambiente: Economia",
        subtitle: "Melhor Eficiência de energia + pausa Rocket Wallpaper",
        category: "Ambiente",
        keywords: "modo ambiente economia bateria energia eco silencioso",
        icon: Leaf,
        accent: "text-emerald-400",
        run: async () => {
          await invoke("apply_environment_mode", { mode: "eco" });
          hidePalette();
        },
      },
      {
        id: "awake-60",
        title: "WR Awake: Manter PC Acordado (1 hora)",
        subtitle: "Impede suspensão e bloqueio de tela por 60 minutos",
        category: "WR Awake",
        keywords: "awake acordado tela ligada cafe suspensao 1h 60m",
        icon: Coffee,
        accent: "text-amber-400",
        run: async () => {
          await invoke("set_awake_mode", {
            enabled: true,
            durationMinutes: 60,
            keepScreenOn: true,
          });
          hidePalette();
        },
      },
      {
        id: "awake-forever",
        title: "WR Awake: Manter Acordado (Indefinido)",
        subtitle: "Mantém sistema e tela ativos até você desativar",
        category: "WR Awake",
        keywords: "awake acordado infinito indefinido sempre ligado",
        icon: Coffee,
        accent: "text-amber-300",
        run: async () => {
          await invoke("set_awake_mode", {
            enabled: true,
            durationMinutes: null,
            keepScreenOn: true,
          });
          hidePalette();
        },
      },
      {
        id: "awake-off",
        title: "WR Awake: Desativar",
        subtitle: "Restaura o gerenciamento normal de suspensão do Windows",
        category: "WR Awake",
        keywords: "awake desativar desligar parar suspensao normal",
        icon: Moon,
        accent: "text-slate-300",
        run: async () => {
          await invoke("set_awake_mode", {
            enabled: false,
            durationMinutes: null,
            keepScreenOn: false,
          });
          hidePalette();
        },
      },
      {
        id: "clean-ram",
        title: "Liberar Memória RAM Agora",
        subtitle: "Otimiza working sets e libera memória ociosa do sistema",
        category: "Otimização",
        keywords: "ram memoria limpar liberar boost otimizar",
        icon: Cpu,
        accent: "text-emerald-400",
        run: async () => {
          await invoke("clean_ram");
          await invoke("show_custom_tray_toast", {
            message: "Memória RAM otimizada via WR Palette!",
          });
          hidePalette();
        },
      },
      {
        id: "flush-dns",
        title: "Limpar Cache DNS",
        subtitle: "Executa flush DNS para renovar conexões de rede",
        category: "Otimização",
        keywords: "dns rede internet flush cache ping",
        icon: RefreshCw,
        accent: "text-cyan-400",
        run: async () => {
          await invoke("flush_dns_cache");
          await invoke("show_custom_tray_toast", {
            message: "Cache DNS limpo com sucesso!",
          });
          hidePalette();
        },
      },
      {
        id: "live-photo",
        title: "WR Live: Capturar Foto",
        subtitle: "Abre o overlay instantâneo de captura de tela",
        category: "Captura",
        keywords: "foto print screenshot captura live imagem",
        icon: Camera,
        accent: "text-pink-400",
        run: async () => {
          hidePalette();
          await invoke("open_live_overlay", { mode: "photo" });
        },
      },
      {
        id: "live-video",
        title: "WR Live: Gravar Vídeo",
        subtitle: "Abre o estúdio de gravação de tela em alta fluidez",
        category: "Captura",
        keywords: "video gravar tela captura live rec",
        icon: Video,
        accent: "text-rose-400",
        run: async () => {
          hidePalette();
          await invoke("open_live_overlay", { mode: "video" });
        },
      },
      {
        id: "win-update",
        title: "Abrir Windows Update",
        subtitle: "Verifica atualizações oficiais de drivers e segurança",
        category: "WR Update",
        keywords: "update upapps driver atualizacao windows seguranca",
        icon: RefreshCw,
        accent: "text-blue-400",
        run: async () => {
          await invoke("open_windows_update");
          hidePalette();
        },
      },
      {
        id: "win-calc",
        title: "Abrir Calculadora do Windows",
        subtitle: "Inicia a calculadora nativa do sistema",
        category: "Utilitários",
        keywords: "calculadora calc matematica",
        icon: Calculator,
        accent: "text-indigo-400",
        run: async () => {
          await invoke("open_windows_utility", { tool: "calc" });
          hidePalette();
        },
      },
      {
        id: "win-term",
        title: "Abrir Terminal / PowerShell",
        subtitle: "Inicia o Windows Terminal ou PowerShell",
        category: "Utilitários",
        keywords: "terminal powershell cmd prompt console",
        icon: Terminal,
        accent: "text-teal-400",
        run: async () => {
          await invoke("open_windows_utility", { tool: "terminal" });
          hidePalette();
        },
      },
      {
        id: "win-taskmgr",
        title: "Abrir Gerenciador de Tarefas",
        subtitle: "Inspecione processos e desempenho no Windows",
        category: "Utilitários",
        keywords: "gerenciador tarefas taskmgr processos cpu",
        icon: Zap,
        accent: "text-amber-400",
        run: async () => {
          await invoke("open_windows_utility", { tool: "taskmgr" });
          hidePalette();
        },
      },
      {
        id: "win-settings",
        title: "Abrir Configurações do Windows",
        subtitle: "Acessa o painel de configurações do sistema",
        category: "Utilitários",
        keywords: "configuracoes windows settings painel",
        icon: Settings,
        accent: "text-slate-300",
        run: async () => {
          await invoke("open_windows_utility", { tool: "settings" });
          hidePalette();
        },
      },
      {
        id: "pwr-lock",
        title: "Bloquear Tela (Win+L)",
        subtitle: "Bloqueia imediatamente a sessão do Windows",
        category: "Energia",
        keywords: "bloquear lock tela senha sair",
        icon: Lock,
        accent: "text-sky-300",
        run: async () => {
          hidePalette();
          await invoke("run_windows_power_action", { action: "lock" });
        },
      },
      {
        id: "pwr-sleep",
        title: "Suspender Computador",
        subtitle: "Coloca o PC em modo de suspensão",
        category: "Energia",
        keywords: "suspender sleep dormir energia",
        icon: Moon,
        accent: "text-indigo-300",
        run: async () => {
          hidePalette();
          await invoke("run_windows_power_action", { action: "sleep" });
        },
      },
      {
        id: "pwr-restart",
        title: "Reiniciar Computador",
        subtitle: "Reinicia o Windows com segurança",
        category: "Energia",
        keywords: "reiniciar restart reboot",
        icon: RotateCcw,
        accent: "text-amber-400",
        run: async () => {
          hidePalette();
          await invoke("run_windows_power_action", { action: "restart" });
        },
      },
      {
        id: "pwr-shutdown",
        title: "Desligar Computador",
        subtitle: "Encerra o sistema com segurança",
        category: "Energia",
        keywords: "desligar shutdown power off",
        icon: Power,
        accent: "text-red-400",
        run: async () => {
          hidePalette();
          await invoke("run_windows_power_action", { action: "shutdown" });
        },
      },
    ],
    []
  );

  const commandItems = useMemo<PaletteItem[]>(() => {
    const q = query.trim().toLowerCase();
    const list: PaletteItem[] = [];

    const mathResult = tryEvalMath(query);
    if (mathResult) {
      list.push({
        id: "calc-inline",
        title: `= ${mathResult}`,
        subtitle: "Pressione Enter para copiar o resultado para a área de transferência",
        category: "Cálculo",
        keywords: "",
        icon: Calculator,
        accent: "text-[#4ade80]",
        run: async () => {
          try {
            await navigator.clipboard.writeText(mathResult);
          } catch {
            // fallback
          }
          setFeedback(`Copiado: ${mathResult}`);
          window.setTimeout(() => hidePalette(), 450);
        },
      });
    }

    const filteredCmds = q
      ? baseCommands.filter(
          (c) =>
            c.title.toLowerCase().includes(q) ||
            c.subtitle.toLowerCase().includes(q) ||
            c.category.toLowerCase().includes(q) ||
            c.keywords.toLowerCase().includes(q)
        )
      : baseCommands.slice(0, 8);
    list.push(...filteredCmds);

    if (q.length >= 2 && clipHistory.length > 0) {
      const matchedClips = clipHistory
        .filter((c) => c.text.toLowerCase().includes(q))
        .slice(0, 4);
      for (const clip of matchedClips) {
        list.push({
          id: `clip-${clip.id}`,
          title: clip.preview || clip.text.slice(0, 64),
          subtitle: "WR Clipe — Enter para copiar de volta",
          category: "WR Clipe",
          keywords: "",
          icon: Clipboard,
          accent: "text-purple-300",
          run: async () => {
            await invoke("copy_clipboard_entry", { id: clip.id });
            hidePalette();
          },
        });
      }
    }

    return list;
  }, [query, baseCommands, clipHistory]);

  const filteredClips = useMemo(() => {
    const q = query.trim().toLowerCase();
    const sorted = [...clipHistory].sort(
      (a, b) => Number(b.pinned) - Number(a.pinned)
    );
    if (!q) return sorted;
    return sorted.filter((c) => c.text.toLowerCase().includes(q));
  }, [clipHistory, query]);

  const activeCount =
    modeTab === "commands" ? commandItems.length : filteredClips.length;

  useEffect(() => {
    setSelectedIdx(0);
  }, [query, modeTab]);

  const handleCopyClip = async (entry: ClipboardEntry) => {
    try {
      await invoke("copy_clipboard_entry", { id: entry.id });
      setFeedback("Copiado para a área de transferência!");
      window.setTimeout(() => hidePalette(), 320);
    } catch {
      hidePalette();
    }
  };

  const handlePinClip = async (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    try {
      const updated = await invoke<ClipboardEntry[]>(
        "toggle_pin_clipboard_entry",
        { id }
      );
      if (Array.isArray(updated)) setClipHistory(updated);
    } catch {
      // ignore
    }
  };

  const handleDeleteClip = async (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    try {
      const updated = await invoke<ClipboardEntry[]>("delete_clipboard_entry", {
        id,
      });
      if (Array.isArray(updated)) setClipHistory(updated);
    } catch {
      // ignore
    }
  };

  return (
    <div
      className="flex h-screen w-screen flex-col overflow-hidden rounded-2xl border border-white/15 bg-[#0b0e16]/95 text-white shadow-2xl select-none"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          hidePalette();
        } else if (e.key === "Tab") {
          e.preventDefault();
          setModeTab((t) => (t === "commands" ? "clipe" : "commands"));
        } else if (e.key === "ArrowDown") {
          e.preventDefault();
          setSelectedIdx((prev) => (activeCount ? (prev + 1) % activeCount : 0));
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          setSelectedIdx((prev) =>
            activeCount ? (prev - 1 + activeCount) % activeCount : 0
          );
        } else if (e.key === "Enter") {
          e.preventDefault();
          if (modeTab === "commands") {
            const item = commandItems[selectedIdx];
            if (item) void item.run();
          } else {
            const clip = filteredClips[selectedIdx];
            if (clip) void handleCopyClip(clip);
          }
        }
      }}
    >
      {/* Search Bar + Unified WR Palette / WR Clipe Tabs */}
      <div className="flex items-center gap-2.5 border-b border-white/10 px-4 py-3">
        <Search className="h-4 w-4 shrink-0 text-[#4ade80]" />
        <input
          ref={inputRef}
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={
            modeTab === "commands"
              ? "Comando, modo, = 150*12 ou texto do WR Clipe..."
              : "Filtrar histórico do WR Clipe..."
          }
          className="w-full bg-transparent text-[14px] font-medium text-white placeholder-white/40 outline-none"
          autoFocus
        />
        <div className="flex shrink-0 items-center gap-0.5 rounded-lg bg-white/8 p-0.5">
          <button
            type="button"
            onClick={() => setModeTab("commands")}
            className={`inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold transition-colors ${
              modeTab === "commands"
                ? "bg-[#22c55e] text-slate-950"
                : "text-white/65 hover:text-white"
            }`}
          >
            <Command className="h-3 w-3" />
            Palette
          </button>
          <button
            type="button"
            onClick={() => setModeTab("clipe")}
            className={`inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold transition-colors ${
              modeTab === "clipe"
                ? "bg-purple-600 text-white"
                : "text-white/65 hover:text-white"
            }`}
          >
            <Clipboard className="h-3 w-3" />
            Clipe ({clipHistory.length})
          </button>
        </div>
      </div>

      {/* Results */}
      <div className="flex-1 space-y-1 overflow-y-auto p-2">
        {feedback && (
          <div className="rounded-xl bg-[#22c55e]/20 px-3 py-2 text-center text-xs font-semibold text-[#4ade80]">
            {feedback}
          </div>
        )}

        {modeTab === "commands" ? (
          commandItems.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center text-center text-white/45">
              <Search className="mb-2 h-6 w-6 opacity-50" />
              <p className="text-xs font-medium">
                Nenhum comando encontrado para "{query}"
              </p>
            </div>
          ) : (
            commandItems.map((item, idx) => {
              const Icon = item.icon;
              const active = idx === selectedIdx;
              return (
                <button
                  key={item.id}
                  type="button"
                  onMouseEnter={() => setSelectedIdx(idx)}
                  onClick={() => void item.run()}
                  className={`flex w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors ${
                    active
                      ? "bg-white/12 ring-1 ring-[#22c55e]/45"
                      : "hover:bg-white/6"
                  }`}
                >
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white/8">
                    <Icon className={`h-4 w-4 ${item.accent}`} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-semibold text-white">
                      {item.title}
                    </p>
                    <p className="truncate text-[11px] text-white/55">
                      {item.subtitle}
                    </p>
                  </div>
                  <span className="shrink-0 rounded-md bg-white/8 px-2 py-0.5 text-[10px] font-semibold text-white/60">
                    {item.category}
                  </span>
                </button>
              );
            })
          )
        ) : filteredClips.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center text-center text-white/45">
            <Clipboard className="mb-2 h-6 w-6 opacity-50" />
            <p className="text-xs font-medium">
              Nenhum item no histórico do WR Clipe ainda.
            </p>
            <p className="mt-1 text-[11px] opacity-70">
              Copie qualquer texto no Windows (Ctrl+C) e ele aparecerá aqui.
            </p>
          </div>
        ) : (
          filteredClips.map((entry, idx) => {
            const active = idx === selectedIdx;
            return (
              <div
                key={entry.id}
                onMouseEnter={() => setSelectedIdx(idx)}
                onClick={() => void handleCopyClip(entry)}
                className={`flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2.5 text-left transition-colors ${
                  active
                    ? "bg-white/12 ring-1 ring-purple-400/50"
                    : "hover:bg-white/6"
                }`}
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[12.5px] font-medium text-white">
                    {entry.preview || entry.text}
                  </p>
                  <p className="mt-0.5 text-[10px] text-white/45">
                    {entry.pinned ? "Fixado • " : ""}
                    {entry.text.length} caracteres • Enter para copiar
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={(e) => void handlePinClip(e, entry.id)}
                    title={entry.pinned ? "Desafixar" : "Fixar"}
                    className={`cursor-pointer rounded-lg p-1.5 transition-colors ${
                      entry.pinned
                        ? "bg-amber-400/20 text-amber-300"
                        : "text-white/45 hover:bg-white/10 hover:text-white"
                    }`}
                  >
                    <Pin className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => void handleDeleteClip(e, entry.id)}
                    title="Remover"
                    className="cursor-pointer rounded-lg p-1.5 text-white/45 transition-colors hover:bg-rose-500/20 hover:text-rose-300"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Footer Hints */}
      <div className="flex items-center justify-between border-t border-white/10 bg-black/25 px-4 py-2 text-[10px] text-white/45">
        <div className="flex items-center gap-3">
          <span>Tab Alternar Palette/Clipe</span>
          <span>↑↓ Navegar</span>
          <span>↵ Executar/Copiar</span>
          <span>Esc Fechar</span>
        </div>
        <span>WR Palette + WR Clipe</span>
      </div>
    </div>
  );
}
