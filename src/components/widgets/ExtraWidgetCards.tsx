import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  Activity,
  Calculator,
  CalendarClock,
  ClipboardList,
  Coffee,
  Copy,
  FileText,
  FolderOpen,
  Gamepad2,
  Leaf,
  Lock,
  Moon,
  Music2,
  Pause,
  Pencil,
  Play,
  Power,
  RefreshCw,
  RotateCw,
  Scale,
  Settings,
  SkipBack,
  SkipForward,
  Terminal,
  Trash2,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import type {
  CurrencySnapshot,
  WidgetId,
  WidgetsStoreConfig,
  WidgetSurfacePalette,
} from "../../types/widgets";
import { clockText, formatLeft, sizeText } from "./widgetLogic";

interface ExtraWidgetProps {
  widgetId: WidgetId;
  palette: WidgetSurfacePalette;
  config: WidgetsStoreConfig;
  baseCardStyle: CSSProperties;
  innerSurfaceStyle: CSSProperties;
  interactive: boolean;
  variant?: string;
  onUpdateConfig?: (next: WidgetsStoreConfig) => void;
}

interface ClipboardItemLite {
  id: string;
  text: string;
  pinned: boolean;
}

/* 1. ENERGIA DO WINDOWS (Desligar, Reiniciar, Suspender, Hibernar, Bloquear + Timer) */
function PowerControlsWidget({
  palette,
  baseCardStyle,
  innerSurfaceStyle,
  interactive,
}: ExtraWidgetProps) {
  const [confirmAction, setConfirmAction] = useState<"shutdown" | "restart" | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  // A hora marcada fica guardada: o "Cancelar" continua ali se o widget for reaberto.
  const [shutdownAt, setShutdownAt] = useState(() => {
    const at = interactive ? Number(localStorage.getItem("wr-shutdown-at")) : 0;
    return at > Date.now() ? at : 0;
  });
  const [choosing, setChoosing] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!shutdownAt) return;
    const id = window.setInterval(() => {
      setNow(Date.now());
      if (Date.now() >= shutdownAt) setShutdownAt(0);
    }, 1000);
    return () => clearInterval(id);
  }, [shutdownAt]);

  useEffect(() => {
    if (!confirmAction) return;
    const t = window.setTimeout(() => setConfirmAction(null), 4000);
    return () => clearTimeout(t);
  }, [confirmAction]);

  const execPower = async (
    action: "lock" | "sleep" | "hibernate" | "shutdown" | "restart" | "cancel_shutdown",
    delayMinutes?: number
  ) => {
    if (!interactive) return;
    if ((action === "shutdown" || action === "restart") && !delayMinutes && confirmAction !== action) {
      setConfirmAction(action);
      return;
    }
    setConfirmAction(null);
    try {
      const msg = await invoke<string>("run_windows_power_action", {
        action,
        delayMinutes: delayMinutes ?? null,
      });
      if (action === "shutdown" && delayMinutes) {
        const at = Date.now() + delayMinutes * 60_000;
        localStorage.setItem("wr-shutdown-at", String(at));
        setNow(Date.now());
        setShutdownAt(at);
        setChoosing(false);
      }
      if (action === "cancel_shutdown") {
        localStorage.removeItem("wr-shutdown-at");
        setShutdownAt(0);
      }
      setStatusMsg(msg);
      window.setTimeout(() => setStatusMsg(null), 2600);
    } catch (e) {
      setStatusMsg(String(e));
      window.setTimeout(() => setStatusMsg(null), 4000);
    }
  };

  if (shutdownAt || choosing) {
    return (
      <div
        style={baseCardStyle}
        className="flex h-full w-full flex-col justify-between gap-2 overflow-hidden rounded-[24px] p-3.5 select-none"
      >
        <div className="flex items-center justify-between gap-2 px-0.5">
          <span className="text-[11px] font-bold">{shutdownAt ? "Desligando em" : "Desligar em quanto tempo?"}</span>
          <span style={{ color: palette.accentText }} className="truncate text-[10px] font-semibold" title={statusMsg ?? undefined}>
            {statusMsg}
          </span>
        </div>
        {shutdownAt ? (
          <div className="text-center">
            <p className="text-4xl font-black leading-none tabular-nums">
              {formatLeft((shutdownAt - now) / 1000)}
            </p>
            <p style={{ color: palette.muted }} className="mt-1 text-[10.5px] font-semibold">
              O PC desliga às {clockText(shutdownAt)}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-3 gap-1.5">
            {[30, 60, 120].map((min) => (
              <button
                key={min}
                type="button"
                onClick={() => void execPower("shutdown", min)}
                style={{ ...innerSurfaceStyle, color: palette.text }}
                className="cursor-pointer rounded-xl py-3 text-[11px] font-bold active:scale-95"
              >
                {min < 60 ? `${min} min` : `${min / 60} h`}
              </button>
            ))}
          </div>
        )}
        <button
          type="button"
          onClick={() => (shutdownAt ? void execPower("cancel_shutdown") : setChoosing(false))}
          style={{ backgroundColor: palette.accent, color: "#052e16" }}
          className="cursor-pointer rounded-xl py-2 text-[11px] font-extrabold active:scale-95"
        >
          {shutdownAt ? "Cancelar desligamento" : "Voltar"}
        </button>
      </div>
    );
  }

  return (
    <div
      style={baseCardStyle}
      className="flex h-full w-full flex-col justify-between gap-2 overflow-hidden rounded-[24px] p-3.5 select-none"
    >
      <div className="flex items-center justify-between px-0.5">
        <span className="text-[11px] font-bold">Energia do Windows</span>
        <span style={{ color: palette.accentText }} className="truncate text-[10px] font-semibold">
          {statusMsg ?? (confirmAction ? "Clique novamente p/ confirmar" : "Protegido")}
        </span>
      </div>

      <div className="grid grid-cols-3 gap-1.5">
        <button
          type="button"
          onClick={() => void execPower("shutdown")}
          style={{
            backgroundColor: confirmAction === "shutdown" ? "#e11d48" : palette.surface,
            borderColor: confirmAction === "shutdown" ? "#fb7185" : palette.border,
            color: confirmAction === "shutdown" ? "#ffffff" : palette.text,
          }}
          className="flex cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border py-2 text-[10px] font-bold transition-all active:scale-95"
        >
          <Power className="h-3.5 w-3.5" style={{ color: confirmAction === "shutdown" ? "#fff" : "#fb7185" }} />
          <span>{confirmAction === "shutdown" ? "Confirmar?" : "Desligar"}</span>
        </button>

        <button
          type="button"
          onClick={() => void execPower("restart")}
          style={{
            backgroundColor: confirmAction === "restart" ? "#d97706" : palette.surface,
            borderColor: confirmAction === "restart" ? "#fbbf24" : palette.border,
            color: confirmAction === "restart" ? "#ffffff" : palette.text,
          }}
          className="flex cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border py-2 text-[10px] font-bold transition-all active:scale-95"
        >
          <RotateCw className="h-3.5 w-3.5" style={{ color: confirmAction === "restart" ? "#fff" : "#c084fc" }} />
          <span>{confirmAction === "restart" ? "Confirmar?" : "Reiniciar"}</span>
        </button>

        <button
          type="button"
          onClick={() => void execPower("sleep")}
          style={{ ...innerSurfaceStyle, borderColor: palette.border, color: palette.text }}
          className="flex cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border py-2 text-[10px] font-bold transition-all hover:brightness-115 active:scale-95"
        >
          <Moon className="h-3.5 w-3.5" style={{ color: palette.accentText }} />
          <span>Suspender</span>
        </button>

        <button
          type="button"
          onClick={() => void execPower("hibernate")}
          style={{ ...innerSurfaceStyle, borderColor: palette.border, color: palette.text }}
          className="flex cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border py-2 text-[10px] font-bold transition-all hover:brightness-115 active:scale-95"
        >
          <Moon className="h-3.5 w-3.5" style={{ color: "#c084fc" }} />
          <span>Hibernar</span>
        </button>

        <button
          type="button"
          onClick={() => void execPower("lock")}
          style={{ ...innerSurfaceStyle, borderColor: palette.border, color: palette.text }}
          className="flex cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border py-2 text-[10px] font-bold transition-all hover:brightness-115 active:scale-95"
        >
          <Lock className="h-3.5 w-3.5" style={{ color: palette.accentText }} />
          <span>Bloquear</span>
        </button>

        <button
          type="button"
          onClick={() => interactive && setChoosing(true)}
          style={{ ...innerSurfaceStyle, borderColor: palette.border, color: palette.text }}
          className="flex cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border py-2 text-[10px] font-bold transition-all hover:brightness-115 active:scale-95"
        >
          <CalendarClock className="h-3.5 w-3.5" style={{ color: "#c084fc" }} />
          <span>Agendar</span>
        </button>
      </div>
    </div>
  );
}

/* 2. CALCULADORA EMBUTIDA NA ÁREA DE TRABALHO */
function CalculatorWidget({
  palette,
  baseCardStyle,
  innerSurfaceStyle,
  interactive,
}: ExtraWidgetProps) {
  const [display, setDisplay] = useState("0");
  const [acc, setAcc] = useState<number | null>(null);
  const [op, setOp] = useState<string | null>(null);
  const [fresh, setFresh] = useState(true);
  const [copied, setCopied] = useState(false);

  const inputDigit = (d: string) => {
    if (!interactive) return;
    if (fresh) {
      setDisplay(d === "." ? "0." : d);
      setFresh(false);
    } else {
      if (d === "." && display.includes(".")) return;
      setDisplay(display.length >= 12 ? display : display + d);
    }
  };

  const compute = (a: number, b: number, oper: string): number => {
    switch (oper) {
      case "+":
        return a + b;
      case "-":
        return a - b;
      case "×":
        return a * b;
      case "÷":
        return b === 0 ? 0 : a / b;
      default:
        return b;
    }
  };

  const handleOp = (nextOp: string) => {
    if (!interactive) return;
    const cur = parseFloat(display) || 0;
    if (acc !== null && op && !fresh) {
      const res = compute(acc, cur, op);
      const formatted = Number(res.toFixed(6)).toString();
      setDisplay(formatted);
      setAcc(res);
    } else {
      setAcc(cur);
    }
    setOp(nextOp);
    setFresh(true);
  };

  const handleEq = () => {
    if (!interactive || acc === null || !op) return;
    const cur = parseFloat(display) || 0;
    const res = compute(acc, cur, op);
    setDisplay(Number(res.toFixed(6)).toString());
    setAcc(null);
    setOp(null);
    setFresh(true);
  };

  const handleClear = () => {
    if (!interactive) return;
    setDisplay("0");
    setAcc(null);
    setOp(null);
    setFresh(true);
  };

  const handlePercent = () => {
    if (!interactive) return;
    const cur = parseFloat(display) || 0;
    setDisplay(Number((cur / 100).toFixed(6)).toString());
    setFresh(true);
  };

  const handleBackspace = () => {
    if (!interactive || fresh) return;
    setDisplay(display.length <= 1 ? "0" : display.slice(0, -1));
  };

  const copyDisplay = () => {
    if (!interactive) return;
    navigator.clipboard?.writeText(display).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1200);
  };

  useEffect(() => {
    if (!interactive) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key >= "0" && e.key <= "9") inputDigit(e.key);
      else if (e.key === "." || e.key === ",") inputDigit(".");
      else if (e.key === "+") handleOp("+");
      else if (e.key === "-") handleOp("-");
      else if (e.key === "*") handleOp("×");
      else if (e.key === "/") {
        e.preventDefault();
        handleOp("÷");
      } else if (e.key === "%") handlePercent();
      else if (e.key === "Enter" || e.key === "=") handleEq();
      else if (e.key === "Backspace") handleBackspace();
      else if (e.key === "Escape") handleClear();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const rows: { label: string; kind: "num" | "op" | "fn" | "eq"; span?: number; onClick: () => void }[] = [
    { label: "C", kind: "fn", onClick: handleClear },
    { label: "⌫", kind: "fn", onClick: handleBackspace },
    { label: "%", kind: "fn", onClick: handlePercent },
    { label: "÷", kind: "op", onClick: () => handleOp("÷") },
    { label: "7", kind: "num", onClick: () => inputDigit("7") },
    { label: "8", kind: "num", onClick: () => inputDigit("8") },
    { label: "9", kind: "num", onClick: () => inputDigit("9") },
    { label: "×", kind: "op", onClick: () => handleOp("×") },
    { label: "4", kind: "num", onClick: () => inputDigit("4") },
    { label: "5", kind: "num", onClick: () => inputDigit("5") },
    { label: "6", kind: "num", onClick: () => inputDigit("6") },
    { label: "-", kind: "op", onClick: () => handleOp("-") },
    { label: "1", kind: "num", onClick: () => inputDigit("1") },
    { label: "2", kind: "num", onClick: () => inputDigit("2") },
    { label: "3", kind: "num", onClick: () => inputDigit("3") },
    { label: "+", kind: "op", onClick: () => handleOp("+") },
    { label: "0", kind: "num", span: 2, onClick: () => inputDigit("0") },
    { label: ".", kind: "num", onClick: () => inputDigit(".") },
    { label: "=", kind: "eq", onClick: handleEq },
  ];

  return (
    <div
      style={baseCardStyle}
      className="flex h-full w-full flex-col justify-between gap-2 overflow-hidden rounded-[24px] p-3.5 select-none"
    >
      <div className="flex items-center justify-between px-0.5">
        <div className="flex items-center gap-1.5">
          <Calculator className="h-3.5 w-3.5" style={{ color: palette.accentText }} />
          <span className="text-[11px] font-bold">Calculadora</span>
        </div>
        <button
          type="button"
          onClick={copyDisplay}
          title="Copiar resultado"
          style={{ color: palette.muted }}
          className="inline-flex cursor-pointer items-center gap-1 text-[10px] font-semibold hover:opacity-100"
        >
          <Copy className="h-3 w-3" />
          {copied ? "Copiado!" : "Copiar"}
        </button>
      </div>

      <div
        style={{ ...innerSurfaceStyle, borderColor: palette.border }}
        className="flex flex-col items-end justify-center rounded-xl border px-3 py-2"
      >
        <span style={{ color: palette.muted }} className="h-3.5 text-[10px] tabular-nums">
          {acc !== null && op ? `${acc} ${op}` : ""}
        </span>
        <span className="w-full truncate text-right text-2xl font-black leading-tight tabular-nums">
          {display}
        </span>
      </div>

      <div className="grid flex-1 grid-cols-4 gap-1.5">
        {rows.map((btn, idx) => (
          <button
            key={idx}
            type="button"
            onClick={btn.onClick}
            style={
              btn.kind === "eq"
                ? { backgroundColor: palette.accent, color: "#052e16" }
                : btn.kind === "op"
                  ? { backgroundColor: "rgba(168, 85, 247, 0.22)", color: "#d8b4fe" }
                  : { backgroundColor: palette.surface, color: btn.kind === "fn" ? palette.muted : palette.text }
            }
            className={`cursor-pointer rounded-xl text-xs font-bold transition-transform hover:brightness-115 active:scale-95 ${
              btn.span === 2 ? "col-span-2" : ""
            }`}
          >
            {btn.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/* 3. UTILITÁRIOS DO WINDOWS (6 atalhos em 1 clique) */
function WinToolsWidget({
  palette,
  baseCardStyle,
  interactive,
}: ExtraWidgetProps) {
  const [busy, setBusy] = useState<string | null>(null);
  const [trash, setTrash] = useState<{ items: number; bytes: number } | null>(null);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    if (!trash && !note) return;
    const t = window.setTimeout(() => {
      setTrash(null);
      setNote(null);
    }, 5000);
    return () => clearTimeout(t);
  }, [trash, note]);

  const tools = [
    { id: "taskmgr", label: "Tarefas", icon: Activity, fg: palette.accentText },
    { id: "explorer", label: "Arquivos", icon: FolderOpen, fg: "#c084fc" },
    { id: "settings", label: "Config.", icon: Settings, fg: palette.accentText },
    { id: "notepad", label: "Notas", icon: FileText, fg: "#c084fc" },
    { id: "terminal", label: "Terminal", icon: Terminal, fg: palette.accentText },
    { id: "trash", label: "Lixeira", icon: Trash2, fg: "#c084fc" },
  ];

  const runTrash = async () => {
    try {
      if (!trash) {
        const info = await invoke<{ items: number; bytes: number }>("get_recycle_bin_info");
        if (info.items === 0) setNote("A Lixeira já está vazia");
        else setTrash(info);
        return;
      }
      setTrash(null);
      await invoke("empty_recycle_bin");
      setNote("Lixeira esvaziada");
    } catch (e) {
      setTrash(null);
      setNote(String(e));
    }
  };

  const runTool = async (id: string) => {
    if (!interactive) return;
    if (id === "trash") return runTrash();
    setTrash(null);
    setBusy(id);
    try {
      await invoke("open_windows_utility", { tool: id });
    } catch {
      // ignore
    } finally {
      window.setTimeout(() => setBusy(null), 500);
    }
  };

  return (
    <div
      style={baseCardStyle}
      className="flex h-full w-full flex-col gap-2 overflow-hidden rounded-[24px] p-3.5 select-none"
    >
      <div className="flex items-center justify-between px-0.5">
        <span className="text-[11px] font-bold">Utilitários do Windows</span>
        <span style={{ color: trash ? "#fb7185" : palette.muted }} className="truncate text-[10px] font-semibold">
          {trash
            ? `Apagar ${trash.items} ${trash.items === 1 ? "item" : "itens"} (${sizeText(trash.bytes)})?`
            : (note ?? "Atalhos")}
        </span>
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-3 grid-rows-2 gap-1.5">
        {tools.map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => void runTool(t.id)}
              style={{
                backgroundColor: t.id === "trash" && trash ? "#e11d48" : palette.surface,
                borderColor: palette.border,
                color: t.id === "trash" && trash ? "#ffffff" : palette.text,
              }}
              className="flex min-h-0 min-w-0 cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border px-1.5 py-1.5 text-center transition-all hover:brightness-115 active:scale-95"
            >
              <Icon className="h-4 w-4 shrink-0" style={{ color: t.id === "trash" && trash ? "#ffffff" : t.fg }} />
              <span className="w-full truncate text-[10px] font-bold leading-none">
                {busy === t.id ? "OK!" : t.id === "trash" && trash ? "Apagar?" : t.label}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/* 4. WR CLIPE NA ÁREA DE TRABALHO */
function ClipboardWidget({
  palette,
  baseCardStyle,
  innerSurfaceStyle,
  interactive,
}: ExtraWidgetProps) {
  const [items, setItems] = useState<ClipboardItemLite[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    invoke<ClipboardItemLite[]>("get_clipboard_history")
      .then((list) => setItems((list ?? []).slice(0, 4)))
      .catch(() => {});

    const unlisten = listen<ClipboardItemLite[]>("wr-clipboard-updated", (ev) => {
      if (Array.isArray(ev.payload)) {
        setItems(ev.payload.slice(0, 4));
      }
    });
    return () => {
      unlisten.then((fn) => fn()).catch(() => {});
    };
  }, []);

  const copyBack = async (it: ClipboardItemLite) => {
    if (!interactive) return;
    try {
      await invoke("copy_clipboard_entry", { text: it.text });
      setCopiedId(it.id);
      window.setTimeout(() => setCopiedId(null), 1100);
    } catch {
      // ignore
    }
  };

  return (
    <div
      style={baseCardStyle}
      className="flex h-full w-full flex-col gap-2 overflow-hidden rounded-[24px] p-3.5 select-none"
    >
      <div className="flex items-center justify-between px-0.5">
        <div className="flex items-center gap-1.5">
          <ClipboardList className="h-3.5 w-3.5" style={{ color: palette.accentText }} />
          <span className="text-[11px] font-bold">WR Clipe</span>
        </div>
        <span style={{ color: palette.muted }} className="text-[10px]">
          Clique p/ copiar
        </span>
      </div>

      {items.length === 0 ? (
        <div
          style={{ ...innerSurfaceStyle, color: palette.muted }}
          className="flex flex-1 items-center justify-center rounded-xl text-center text-[11px]"
        >
          Copie qualquer texto para aparecer aqui
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-hidden">
          {items.map((it) => (
            <button
              key={it.id}
              type="button"
              onClick={() => void copyBack(it)}
              style={{
                backgroundColor: palette.surface,
                borderColor: palette.border,
                color: palette.text,
              }}
              className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 text-left text-[11px] transition-all hover:brightness-115 active:scale-[0.98]"
            >
              <span className="truncate">{it.text}</span>
              <span
                style={{ color: copiedId === it.id ? palette.accentText : palette.muted }}
                className="shrink-0 text-[9.5px] font-bold"
              >
                {copiedId === it.id ? "Copiado!" : "Copiar"}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/* 5. CONTROLE DE MÍDIA / MÚSICA (SMTC + SendInput ExtendedKey) */
function MediaControlsWidget({
  palette,
  baseCardStyle,
  innerSurfaceStyle,
  interactive,
  variant,
}: ExtraWidgetProps) {
  const [playing, setPlaying] = useState(false);
  const [title, setTitle] = useState("Mídia do PC");
  const [artist, setArtist] = useState("Spotify, YouTube & Apps");
  const [art, setArt] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ pos: number; dur: number } | null>(null);
  const artKey = useRef("");

  const refreshMedia = () => {
    if (!interactive) return;
    invoke<{
      hasSession: boolean;
      title: string;
      artist: string;
      isPlaying: boolean;
      positionMs?: number;
      durationMs?: number;
      art?: string | null;
    }>("get_current_media_info", { knownKey: artKey.current })
      .then((info) => {
        if (info?.hasSession) {
          setPlaying(info.isPlaying);
          setTitle(info.title || "Reproduzindo mídia");
          setArtist(info.artist || "Windows Media");
          setProgress(info.durationMs ? { pos: info.positionMs ?? 0, dur: info.durationMs } : null);
          const key = `${info.title}|${info.artist}`;
          if (info.art) {
            artKey.current = key;
            setArt(info.art);
          } else if (artKey.current !== key) {
            artKey.current = "";
            setArt(null);
          }
        } else {
          setPlaying(false);
          setTitle("Nenhuma mídia ativa");
          setArtist("Spotify, YouTube & Apps");
          setProgress(null);
          artKey.current = "";
          setArt(null);
        }
      })
      .catch(() => {});
  };

  useEffect(() => {
    if (!interactive) return;
    refreshMedia();
    const id = window.setInterval(refreshMedia, 4000);
    return () => clearInterval(id);
  }, [interactive]);

  const sendKey = async (action: "prev" | "play_pause" | "next") => {
    if (!interactive) return;
    if (action === "play_pause") setPlaying((p) => !p);
    await invoke("send_media_key", { action }).catch(() => {});
    window.setTimeout(refreshMedia, 450);
  };

  const cover = (icon: string) =>
    art ? (
      <img src={art} alt="" className="h-full w-full rounded-[inherit] object-cover" />
    ) : (
      <Music2 className={icon} style={{ color: playing ? palette.accentText : "#c084fc" }} />
    );
  const bar = progress && (
    <div style={{ backgroundColor: palette.surfaceStrong }} className="h-1 w-full shrink-0 overflow-hidden rounded-full">
      <div
        style={{ width: `${Math.min(100, (progress.pos / progress.dur) * 100)}%`, backgroundColor: palette.accent }}
        className="h-full rounded-full"
      />
    </div>
  );

  if (variant === "card-center") {
    return (
      <div
        style={baseCardStyle}
        className="flex h-full w-full flex-col items-center justify-between rounded-[24px] p-4 text-center select-none"
      >
        <div
          style={innerSurfaceStyle}
          className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-2xl"
        >
          {cover("h-5 w-5")}
        </div>
        <div className="w-full min-w-0">
          <p className="truncate text-xs font-bold" title={title}>
            {title}
          </p>
          <p style={{ color: palette.muted }} className="truncate text-[10px]" title={artist}>
            {artist}
          </p>
        </div>
        {bar}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void sendKey("prev")}
            style={{ ...innerSurfaceStyle, color: palette.text }}
            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl transition-transform hover:brightness-115 active:scale-90"
          >
            <SkipBack className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => void sendKey("play_pause")}
            style={{ backgroundColor: palette.accent, color: "#052e16" }}
            className="flex h-9 w-12 cursor-pointer items-center justify-center rounded-xl transition-transform hover:brightness-110 active:scale-90"
          >
            {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={() => void sendKey("next")}
            style={{ ...innerSurfaceStyle, color: palette.text }}
            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl transition-transform hover:brightness-115 active:scale-90"
          >
            <SkipForward className="h-4 w-4" />
          </button>
        </div>
      </div>
    );
  }

  if (variant === "pill") {
    return (
      <div
        style={baseCardStyle}
        className="flex h-full w-full items-center justify-between gap-2 rounded-full px-4 py-2 select-none"
      >
        <div className="flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-full">{cover("h-4 w-4")}</div>
        <p className="min-w-0 flex-1 truncate text-xs font-bold" title={`${title} — ${artist}`}>
          {title}
        </p>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => void sendKey("prev")}
            style={{ color: palette.text }}
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full hover:bg-white/10"
          >
            <SkipBack className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => void sendKey("play_pause")}
            style={{ backgroundColor: palette.accent, color: "#052e16" }}
            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full"
          >
            {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            onClick={() => void sendKey("next")}
            style={{ color: palette.text }}
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full hover:bg-white/10"
          >
            <SkipForward className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      style={baseCardStyle}
      className="flex h-full w-full flex-col justify-center gap-2 rounded-[24px] px-4 py-3 select-none"
    >
      <div className="flex w-full items-center justify-between gap-3">
      <div className="flex min-w-0 items-center gap-2.5">
        <div
          style={innerSurfaceStyle}
          className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-xl"
        >
          {cover("h-5 w-5")}
        </div>
        <div className="min-w-0">
          <p className="truncate text-xs font-bold" title={title}>
            {title}
          </p>
          <p style={{ color: palette.muted }} className="truncate text-[10px]" title={artist}>
            {artist}
          </p>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          onClick={() => void sendKey("prev")}
          style={{ ...innerSurfaceStyle, color: palette.text }}
          className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl transition-transform hover:brightness-115 active:scale-90"
          title="Anterior"
        >
          <SkipBack className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => void sendKey("play_pause")}
          style={{ backgroundColor: palette.accent, color: "#052e16" }}
          className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-xl transition-transform hover:brightness-110 active:scale-90"
          title="Play / Pause"
        >
          {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
        </button>
        <button
          type="button"
          onClick={() => void sendKey("next")}
          style={{ ...innerSurfaceStyle, color: palette.text }}
          className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl transition-transform hover:brightness-115 active:scale-90"
          title="Próxima"
        >
          <SkipForward className="h-4 w-4" />
        </button>
      </div>
      </div>
      {bar}
    </div>
  );
}

/* 6. COTAÇÕES (USD / EUR / BTC EM BRL) */
function CurrencyWidget({
  palette,
  baseCardStyle,
  innerSurfaceStyle,
  interactive,
}: ExtraWidgetProps) {
  const [snap, setSnap] = useState<CurrencySnapshot | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [failed, setFailed] = useState(false);

  const load = async (force = false) => {
    setRefreshing(true);
    try {
      const data = await invoke<CurrencySnapshot>("fetch_currency_rates", {
        forceRefresh: force,
      });
      setSnap(data);
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setRefreshing(false);
    }
  };

  useEffect(() => {
    if (!interactive) return; // a prévia da galeria usa valores de exemplo
    void load(false);
    const id = window.setInterval(() => void load(false), 15 * 60 * 1000);
    return () => clearInterval(id);
  }, []);

  const quotes =
    snap?.quotes ??
    (interactive
      ? []
      : [
          { code: "USD", label: "Dólar", bidBrl: 5.95, pctChange: 0.2 },
          { code: "EUR", label: "Euro", bidBrl: 6.51, pctChange: 0.1 },
          { code: "BTC", label: "Bitcoin", bidBrl: 363000, pctChange: 1.4 },
        ]);

  const formatBrl = (code: string, val: number) => {
    if (code === "BTC") {
      return `R$ ${Math.round(val).toLocaleString("pt-BR")}`;
    }
    return `R$ ${val.toFixed(2).replace(".", ",")}`;
  };

  return (
    <div
      style={baseCardStyle}
      className="flex h-full w-full flex-col justify-between gap-2 rounded-[24px] p-3.5 select-none"
    >
      <div className="flex items-center justify-between px-0.5">
        <span className="truncate text-[11px] font-bold">
          {failed && snap ? `Sem internet · lidas às ${clockText(snap.fetchedAtEpochMs)}` : "Cotações Hoje"}
        </span>
        <button
          type="button"
          disabled={!interactive || refreshing}
          onClick={() => void load(true)}
          style={{ color: palette.muted }}
          className="cursor-pointer hover:opacity-100 disabled:opacity-50"
          title="Atualizar cotações"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
        </button>
      </div>

      {quotes.length === 0 && (
        <p style={{ color: palette.muted }} className="flex flex-1 items-center justify-center text-center text-[11px]">
          {failed ? "Sem resposta. Toque em ↻ para tentar de novo." : "Buscando cotações..."}
        </p>
      )}
      <div className="flex flex-col gap-1.5">
        {quotes.slice(0, 3).map((q) => {
          const up = q.pctChange >= 0;
          return (
            <div
              key={q.code}
              style={innerSurfaceStyle}
              className="flex items-center justify-between rounded-xl px-2.5 py-1.5"
            >
              <div className="flex items-center gap-2">
                <span style={{ color: palette.accentText }} className="text-[10.5px] font-extrabold">
                  {q.code}
                </span>
                <span style={{ color: palette.muted }} className="text-[10px]">
                  {q.label}
                </span>
              </div>
              <div className="flex items-center gap-2 tabular-nums">
                <span className="text-xs font-bold">{formatBrl(q.code, q.bidBrl)}</span>
                <span
                  className={`inline-flex items-center gap-0.5 text-[10px] font-bold ${
                    up ? "text-emerald-400" : "text-rose-400"
                  }`}
                >
                  {up ? <TrendingUp className="h-3 w-3" /> : <TrendingDown className="h-3 w-3" />}
                  {up ? "+" : ""}
                  {q.pctChange.toFixed(1)}%
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* 7. CONTAGEM REGRESSIVA / META (Com edição rápida direto no widget) */
function CountdownWidget({
  palette,
  config,
  baseCardStyle,
  innerSurfaceStyle,
  interactive,
  onUpdateConfig,
}: ExtraWidgetProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [editing, setEditing] = useState(false);
  const [draftTitle, setDraftTitle] = useState(config.countdownTitle?.trim() || "Próxima Meta");
  const [draftDate, setDraftDate] = useState(config.countdownDate?.trim() || "2026-12-31");

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (!editing) {
      setDraftTitle(config.countdownTitle?.trim() || "Próxima Meta");
      setDraftDate(config.countdownDate?.trim() || "2026-12-31");
    }
  }, [config.countdownTitle, config.countdownDate, editing]);

  const title = config.countdownTitle?.trim() || "Próxima Meta";
  const targetStr = config.countdownDate?.trim() || "2026-12-31";
  const targetMs = new Date(`${targetStr}T00:00:00`).getTime();
  const diffMs = Number.isFinite(targetMs) ? Math.max(0, targetMs - nowMs) : 0;
  const days = Math.floor(diffMs / (1000 * 60 * 60 * 24));
  const hours = Math.floor((diffMs / (1000 * 60 * 60)) % 24);
  const mins = Math.floor((diffMs / (1000 * 60)) % 60);

  const handleSave = () => {
    const cleanTitle = draftTitle.trim() || "Próxima Meta";
    const cleanDate = draftDate.trim() || "2026-12-31";
    const nextCfg: WidgetsStoreConfig = {
      ...config,
      countdownTitle: cleanTitle,
      countdownDate: cleanDate,
    };
    if (onUpdateConfig) {
      onUpdateConfig(nextCfg);
    } else {
      invoke("save_widgets_config", { config: nextCfg }).catch(() => {});
    }
    setEditing(false);
  };

  if (editing) {
    return (
      <div
        style={baseCardStyle}
        className="flex h-full w-full flex-col justify-between gap-2 rounded-[24px] p-3.5 select-none"
      >
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-bold">Configurar Meta</span>
          <button
            type="button"
            onClick={() => setEditing(false)}
            style={{ color: palette.muted }}
            className="cursor-pointer text-[10px] font-semibold hover:opacity-100"
          >
            Cancelar
          </button>
        </div>
        <div className="flex flex-col gap-1.5">
          <input
            type="text"
            value={draftTitle}
            onChange={(e) => setDraftTitle(e.target.value)}
            placeholder="Nome da meta..."
            style={{
              backgroundColor: palette.surface,
              borderColor: palette.border,
              color: palette.text,
            }}
            className="w-full rounded-lg border px-2.5 py-1 text-[11px] outline-none"
          />
          <div className="flex items-center gap-1.5">
            <input
              type="date"
              value={draftDate}
              onChange={(e) => setDraftDate(e.target.value)}
              style={{
                backgroundColor: palette.surface,
                borderColor: palette.border,
                color: palette.text,
              }}
              className="min-w-0 flex-1 rounded-lg border px-2 py-1 text-[11px] outline-none"
            />
            <button
              type="button"
              onClick={handleSave}
              style={{ backgroundColor: palette.accent, color: "#052e16" }}
              className="cursor-pointer rounded-lg px-3 py-1 text-[11px] font-extrabold active:scale-95"
            >
              Salvar
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      style={baseCardStyle}
      className="flex h-full w-full flex-col justify-between gap-2 rounded-[24px] p-4 select-none"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <CalendarClock className="h-4 w-4 shrink-0" style={{ color: "#c084fc" }} />
          <span className="truncate text-xs font-bold">{title}</span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <span style={{ color: palette.muted }} className="text-[10px] tabular-nums">
            {targetStr.split("-").reverse().join("/")}
          </span>
          {interactive && (
            <button
              type="button"
              onClick={() => setEditing(true)}
              title="Editar meta e data"
              style={{ ...innerSurfaceStyle, color: palette.accentText }}
              className="flex h-5 w-5 cursor-pointer items-center justify-center rounded-md transition-transform hover:brightness-115 active:scale-90"
            >
              <Pencil className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-3 gap-2">
        {[
          { val: days, lbl: "Dias", accent: true },
          { val: hours, lbl: "Horas", accent: false },
          { val: mins, lbl: "Min", accent: false },
        ].map((b) => (
          <div
            key={b.lbl}
            style={innerSurfaceStyle}
            className="flex flex-col items-center justify-center rounded-xl py-2"
          >
            <span
              style={b.accent ? { color: palette.accentText } : undefined}
              className="text-xl font-black leading-none tabular-nums"
            >
              {String(b.val).padStart(2, "0")}
            </span>
            <span style={{ color: palette.muted }} className="mt-1 text-[9.5px] font-semibold">
              {b.lbl}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

/* 8. CENTRAL WR OVERLAY (GAMER HUD PAD) */
function GamerHudPadWidget({
  palette,
  baseCardStyle,
  innerSurfaceStyle,
  interactive,
}: ExtraWidgetProps) {
  const [overlayOn, setOverlayOn] = useState(false);
  const [overlayPos, setOverlayPos] = useState("top-left");
  const [gamingCfg, setGamingCfg] = useState<Record<string, unknown> | null>(null);
  useEffect(() => {
    invoke<{ overlay?: { enabled?: boolean; position?: string } } & Record<string, unknown>>(
      "get_gaming_config"
    )
      .then((c) => {
        if (c) {
          setGamingCfg(c);
          setOverlayOn(Boolean(c.overlay?.enabled));
          if (c.overlay?.position) setOverlayPos(c.overlay.position);
        }
      })
      .catch(() => {});

    const uCfg = listen<{ overlay?: { enabled?: boolean; position?: string } } & Record<string, unknown>>(
      "wr-gaming-config-updated",
      (ev) => {
        if (ev.payload) {
          setGamingCfg(ev.payload);
          setOverlayOn(Boolean(ev.payload.overlay?.enabled));
          if (ev.payload.overlay?.position) setOverlayPos(ev.payload.overlay.position);
        }
      }
    );
    return () => {
      uCfg.then((f) => f()).catch(() => {});
    };
  }, []);

  const toggleOverlay = async () => {
    if (!interactive) return;
    const next = !overlayOn;
    setOverlayOn(next);
    try {
      await invoke("toggle_gaming_overlay", { enabled: next });
    } catch {
      setOverlayOn(!next);
    }
  };

  const changePos = async (pos: string) => {
    if (!interactive || !gamingCfg) return;
    setOverlayPos(pos);
    const prevOverlay = (gamingCfg.overlay as Record<string, unknown>) ?? {};
    try {
      await invoke("save_gaming_config", {
        config: { ...gamingCfg, overlay: { ...prevOverlay, position: pos } },
      });
    } catch {
      // ignore
    }
  };

  const positions = [
    { id: "top-left", label: "↖ Esq" },
    { id: "top-right", label: "↗ Dir" },
    { id: "bottom-left", label: "↙ Esq" },
    { id: "bottom-right", label: "↘ Dir" },
  ];

  return (
    <div
      style={baseCardStyle}
      className="flex h-full w-full flex-col justify-between gap-2 overflow-hidden rounded-[24px] p-3.5 select-none"
    >
      <div className="flex items-center justify-between px-0.5">
        <span className="text-[11px] font-bold">WR Overlay</span>
        <span
          style={{ color: overlayOn ? palette.accentText : palette.muted }}
          className="text-[10px] font-bold"
        >
          {overlayOn ? "HUD Ativo" : "HUD Oculto"}
        </span>
      </div>

      <div className="grid grid-cols-1 gap-1.5">
        <button
          type="button"
          onClick={() => void toggleOverlay()}
          style={{
            backgroundColor: overlayOn ? palette.accent : palette.surface,
            borderColor: palette.border,
            color: overlayOn ? "#052e16" : palette.text,
          }}
          className="cursor-pointer rounded-xl border py-2 text-[11px] font-extrabold transition-all active:scale-95"
        >
          {overlayOn ? "Ocultar Overlay" : "Ligar Overlay"}
        </button>

      </div>

      <div className="space-y-1">
        <div className="flex items-center justify-between px-0.5 text-[9.5px]" style={{ color: palette.muted }}>
          <span>Posição do Overlay</span>
        </div>
        <div className="grid grid-cols-4 gap-1">
          {positions.map((p) => {
            const sel = overlayPos === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => void changePos(p.id)}
                style={
                  sel
                    ? { backgroundColor: palette.accent, color: "#052e16" }
                    : { ...innerSurfaceStyle, color: palette.text }
                }
                className="cursor-pointer rounded-lg py-1 text-[9.5px] font-bold transition-colors"
              >
                {p.label}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/* 9. MODOS DE AMBIENTE & WR AWAKE */
function EnvModesWidget({
  palette,
  baseCardStyle,
  innerSurfaceStyle,
  interactive,
  variant,
}: ExtraWidgetProps) {
  const [activeMode, setActiveMode] = useState("balanced");
  const [awakeOn, setAwakeOn] = useState(false);

  useEffect(() => {
    if (!interactive) return;
    invoke<{ activeMode?: string }>("get_environment_config")
      .then((c) => c?.activeMode && setActiveMode(c.activeMode))
      .catch(() => {});
    invoke<{ active?: boolean }>("get_awake_status")
      .then((a) => a && setAwakeOn(Boolean(a.active)))
      .catch(() => {});

    const uEnv = listen<{ activeMode?: string }>("wr-environment-updated", (ev) => {
      if (ev.payload?.activeMode) setActiveMode(ev.payload.activeMode);
    });
    const uAwake = listen<{ active?: boolean }>("wr-awake-updated", (ev) => {
      if (ev.payload) setAwakeOn(Boolean(ev.payload.active));
    });
    // Ligar/desligar o Modo Gamer (WR Gaming, atalho, detecção automática) também muda o ambiente.
    const uSess = listen<{ active?: boolean }>("wr-gaming-session-updated", (ev) => {
      if (!ev.payload) return;
      if (ev.payload.active) {
        setActiveMode("gamer");
      } else {
        invoke<{ activeMode?: string }>("get_environment_config")
          .then((c) => c?.activeMode && setActiveMode(c.activeMode))
          .catch(() => {});
      }
    });
    const refreshEnv = () => {
      invoke<{ activeMode?: string }>("get_environment_config")
        .then((c) => c?.activeMode && setActiveMode(c.activeMode))
        .catch(() => {});
    };
    window.addEventListener("focus", refreshEnv);
    document.addEventListener("visibilitychange", refreshEnv);
    return () => {
      window.removeEventListener("focus", refreshEnv);
      document.removeEventListener("visibilitychange", refreshEnv);
      uEnv.then((f) => f()).catch(() => {});
      uAwake.then((f) => f()).catch(() => {});
      uSess.then((f) => f()).catch(() => {});
    };
  }, [interactive]);

  const applyMode = async (mode: string) => {
    if (!interactive) return;
    setActiveMode(mode);
    await invoke("apply_environment_mode", { mode }).catch(() => {});
  };

  const toggleAwake = async () => {
    if (!interactive) return;
    const next = !awakeOn;
    setAwakeOn(next);
    await invoke("set_awake_mode", {
      enabled: next,
      durationMinutes: next ? 60 : null,
      keepScreenOn: true,
    }).catch(() => {});
  };

  const modes = [
    { id: "balanced", label: "Equilibrado", icon: Scale },
    { id: "gamer", label: "Gamer", icon: Gamepad2 },
    { id: "eco", label: "Economia", icon: Leaf },
  ] as const;

  if (variant === "minimal") {
    return (
      <div
        style={baseCardStyle}
        className="flex h-full w-full items-center justify-between gap-1.5 rounded-[22px] px-3 py-2 select-none"
      >
        {modes.map((m) => {
          const Icon = m.icon;
          const active = activeMode === m.id || (m.id === "balanced" && activeMode === "work");
          return (
            <button
              key={m.id}
              type="button"
              onClick={() => void applyMode(m.id)}
              style={
                active
                  ? { backgroundColor: palette.accent, color: "#052e16" }
                  : { ...innerSurfaceStyle, color: palette.text }
              }
              className="flex flex-1 cursor-pointer items-center justify-center gap-1 rounded-xl py-2 text-[10.5px] font-bold transition-colors"
            >
              <Icon className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{m.label}</span>
            </button>
          );
        })}
      </div>
    );
  }

  if (variant === "cards") {
    return (
      <div
        style={baseCardStyle}
        className="flex h-full w-full flex-col justify-between gap-2 rounded-[24px] p-3.5 select-none"
      >
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-bold">Modos de Ambiente</span>
          <button
            type="button"
            onClick={() => void toggleAwake()}
            style={
              awakeOn
                ? { backgroundColor: "#f59e0b", color: "#0f172a" }
                : { ...innerSurfaceStyle, color: palette.muted }
            }
            className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-0.5 text-[10px] font-bold"
          >
            <Coffee className="h-3 w-3" />
            {awakeOn ? "Awake ON" : "Awake"}
          </button>
        </div>
        <div className="grid flex-1 grid-cols-3 gap-2">
          {modes.map((m) => {
            const Icon = m.icon;
            const active = activeMode === m.id || (m.id === "balanced" && activeMode === "work");
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => void applyMode(m.id)}
                style={
                  active
                    ? { backgroundColor: palette.accent, color: "#052e16" }
                    : { ...innerSurfaceStyle, color: palette.text }
                }
                className="flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-2xl p-2 text-[10.5px] font-bold transition-transform active:scale-95"
              >
                <Icon className="h-4 w-4" />
                <span>{m.label}</span>
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div
      style={baseCardStyle}
      className="flex h-full w-full flex-col justify-between gap-2 rounded-[24px] p-3.5 select-none"
    >
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-bold">Ambiente do PC</span>
        <button
          type="button"
          onClick={() => void toggleAwake()}
          style={
            awakeOn
              ? { backgroundColor: "#f59e0b", color: "#0f172a" }
              : { ...innerSurfaceStyle, color: palette.muted }
          }
          className="inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-bold"
        >
          <Coffee className="h-3 w-3" />
          {awakeOn ? "Awake 1h" : "Awake Off"}
        </button>
      </div>
      <div className="flex items-center gap-1.5">
        {modes.map((m) => {
          const Icon = m.icon;
          const active = activeMode === m.id || (m.id === "balanced" && activeMode === "work");
          return (
            <button
              key={m.id}
              type="button"
              onClick={() => void applyMode(m.id)}
              style={
                active
                  ? { backgroundColor: palette.accent, color: "#052e16" }
                  : { ...innerSurfaceStyle, color: palette.text }
              }
              className="flex flex-1 cursor-pointer items-center justify-center gap-1 rounded-full py-2 text-[10.5px] font-bold transition-colors"
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{m.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function ExtraWidgetRenderer(props: ExtraWidgetProps) {
  switch (props.widgetId) {
    case "power-controls":
      return <PowerControlsWidget {...props} />;
    case "calculator-card":
      return <CalculatorWidget {...props} />;
    case "win-tools":
      return <WinToolsWidget {...props} />;
    case "clipboard-card":
      return <ClipboardWidget {...props} />;
    case "media-controls":
      return <MediaControlsWidget {...props} />;
    case "currency-card":
      return <CurrencyWidget {...props} />;
    case "countdown-card":
      return <CountdownWidget {...props} />;
    case "gamer-hud-pad":
      return <GamerHudPadWidget {...props} />;
    case "env-modes":
      return <EnvModesWidget {...props} />;
    default:
      return null;
  }
}
