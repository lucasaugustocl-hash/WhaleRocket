import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  Check,
  ClipboardCopy,
  Download,
  Headphones,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  Search,
  Speaker,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";

/* ============================================================================
 * 2. WR ÁUDIO TAB — Output Switcher + Master + Per-App Volume Mixer
 * ========================================================================== */

interface AudioOutputDevice {
  id: string;
  name: string;
  isDefault: boolean;
}

interface AudioAppSession {
  pid: number;
  name: string;
  volumePct: number;
  muted: boolean;
}

interface AudioMixerSnapshot {
  masterVolumePct: number;
  masterMuted: boolean;
  devices: AudioOutputDevice[];
  sessions: AudioAppSession[];
}

export function WrAudioTab() {
  const [mixer, setMixer] = useState<AudioMixerSnapshot | null>(null);
  const [loading, setLoading] = useState(true);

  const loadAudio = async () => {
    setLoading(true);
    try {
      const snap = await invoke<AudioMixerSnapshot>("list_audio_mixer_state");
      setMixer(snap);
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAudio();
  }, []);

  const handleMasterChange = (pct: number, muted: boolean) => {
    if (!mixer) return;
    setMixer({ ...mixer, masterVolumePct: pct, masterMuted: muted });
    invoke("set_master_audio", { volumePct: pct, muted }).catch(() => {});
  };

  const handleAppChange = (pid: number, pct: number, muted: boolean) => {
    if (!mixer) return;
    setMixer({
      ...mixer,
      sessions: mixer.sessions.map((s) =>
        s.pid === pid ? { ...s, volumePct: pct, muted } : s
      ),
    });
    invoke("set_app_audio", { pid, volumePct: pct, muted }).catch(() => {});
  };

  const handleSwitchDevice = async (deviceId: string) => {
    if (!mixer) return;
    setMixer({
      ...mixer,
      devices: mixer.devices.map((d) => ({
        ...d,
        isDefault: d.id === deviceId,
      })),
    });
    await invoke("set_default_audio_device", { deviceId }).catch(() => {});
    window.setTimeout(loadAudio, 350);
  };

  return (
    <div className="space-y-4">
      <div className="wr-glass-card flex flex-wrap items-center justify-between gap-4 rounded-2xl p-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() =>
              mixer &&
              handleMasterChange(mixer.masterVolumePct, !mixer.masterMuted)
            }
            className={`flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl ${
              mixer?.masterMuted
                ? "bg-rose-500/20 text-rose-300"
                : "bg-[#22c55e]/20 text-[#4ade80]"
            }`}
          >
            {mixer?.masterMuted ? (
              <VolumeX className="h-5 w-5" />
            ) : (
              <Volume2 className="h-5 w-5" />
            )}
          </button>
          <div>
            <h2 className="text-sm font-bold text-[var(--text-primary)]">
              Volume Principal (Master)
            </h2>
            <p className="text-xs text-[var(--text-muted)]">
              Troque de fone para caixa em 1 clique e controle cada app
            </p>
          </div>
        </div>

        <div className="flex min-w-[220px] flex-1 items-center gap-3 sm:max-w-xs">
          <input
            type="range"
            min={0}
            max={100}
            value={mixer?.masterVolumePct ?? 50}
            onChange={(e) =>
              mixer &&
              handleMasterChange(Number(e.target.value), mixer.masterMuted)
            }
            className="flex-1 accent-[#22c55e]"
          />
          <span className="w-10 text-right text-xs font-bold text-[var(--text-primary)] tabular-nums">
            {mixer?.masterVolumePct ?? 0}%
          </span>
          <button
            type="button"
            onClick={loadAudio}
            title="Atualizar lista de dispositivos e apps"
            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {/* Output Devices (1-click switch) */}
      <div className="wr-glass-card space-y-3 rounded-2xl p-4">
        <span className="text-xs font-bold text-[var(--text-primary)]">
          Saída de Áudio (1 clique para alternar)
        </span>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {(mixer?.devices ?? []).map((dev) => {
            const isHeadphone = /fone|headset|headphone|ear/i.test(dev.name);
            return (
              <button
                key={dev.id}
                type="button"
                onClick={() => handleSwitchDevice(dev.id)}
                className={`flex cursor-pointer items-center gap-2.5 rounded-xl p-3 text-left transition-colors ${
                  dev.isDefault
                    ? "bg-[#22c55e]/15 text-[var(--text-primary)] ring-1 ring-[#22c55e]/50"
                    : "bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-card-hover)]"
                }`}
              >
                {isHeadphone ? (
                  <Headphones
                    className={`h-4 w-4 shrink-0 ${
                      dev.isDefault ? "text-[#4ade80]" : ""
                    }`}
                  />
                ) : (
                  <Speaker
                    className={`h-4 w-4 shrink-0 ${
                      dev.isDefault ? "text-[#4ade80]" : ""
                    }`}
                  />
                )}
                <span className="min-w-0 flex-1 truncate text-xs font-semibold">
                  {dev.name}
                </span>
                {dev.isDefault && (
                  <span className="shrink-0 rounded-full bg-[#22c55e] px-2 py-0.5 text-[9px] font-extrabold text-slate-950">
                    Ativo
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Per-App Volume Mixer */}
      <div className="wr-glass-card space-y-3 rounded-2xl p-4">
        <div className="flex items-center justify-between">
          <span className="text-xs font-bold text-[var(--text-primary)]">
            Mixer por Aplicativo
          </span>
          <span className="text-[11px] text-[var(--text-muted)]">
            {mixer?.sessions.length ?? 0} app(s) com áudio ativo
          </span>
        </div>

        {!mixer || mixer.sessions.length === 0 ? (
          <p className="rounded-xl bg-[var(--bg-subtle)] px-4 py-6 text-center text-xs text-[var(--text-muted)]">
            Nenhum aplicativo reproduzindo áudio neste momento. Abra um jogo,
            Discord, Spotify ou navegador e clique em atualizar.
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
            {mixer.sessions.map((s) => (
              <div
                key={s.pid}
                className="flex items-center gap-3 rounded-xl bg-[var(--bg-subtle)] px-3 py-2.5"
              >
                <button
                  type="button"
                  onClick={() => handleAppChange(s.pid, s.volumePct, !s.muted)}
                  className={`flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg ${
                    s.muted
                      ? "bg-rose-500/20 text-rose-300"
                      : "bg-white/10 text-[var(--text-primary)]"
                  }`}
                >
                  {s.muted ? (
                    <VolumeX className="h-3.5 w-3.5" />
                  ) : (
                    <Volume2 className="h-3.5 w-3.5" />
                  )}
                </button>
                <span className="w-28 truncate text-xs font-bold capitalize text-[var(--text-primary)]">
                  {s.name}
                </span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={s.volumePct}
                  onChange={(e) =>
                    handleAppChange(s.pid, Number(e.target.value), s.muted)
                  }
                  className="min-w-0 flex-1 accent-purple-500"
                />
                <span className="w-9 text-right text-xs font-bold text-[var(--text-secondary)] tabular-nums">
                  {s.volumePct}%
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/* ============================================================================
 * 3. WR CLIPE TAB — Smart Clipboard History & Pinned Snippets
 * ========================================================================== */

interface ClipboardEntry {
  id: string;
  text: string;
  pinned: boolean;
  createdAtEpochMs: number;
}

export function WrClipboardTab() {
  const [items, setItems] = useState<ClipboardEntry[]>([]);
  const [query, setQuery] = useState("");
  const [newSnippet, setNewSnippet] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    invoke<ClipboardEntry[]>("get_clipboard_history")
      .then((list) => setItems(list))
      .catch(() => {});

    const unlisten = listen<ClipboardEntry[]>("wr-clipboard-updated", (ev) => {
      if (ev.payload) setItems(ev.payload);
    });
    return () => {
      unlisten.then((f) => f()).catch(() => {});
    };
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q
      ? items.filter((it) => it.text.toLowerCase().includes(q))
      : items;
    return [...list].sort((a, b) => Number(b.pinned) - Number(a.pinned));
  }, [items, query]);

  const handleCopy = async (entry: ClipboardEntry) => {
    await invoke("copy_clipboard_entry", { text: entry.text }).catch(() => {});
    setCopiedId(entry.id);
    window.setTimeout(() => setCopiedId((c) => (c === entry.id ? null : c)), 1400);
  };

  const handleAddPinned = async () => {
    if (!newSnippet.trim()) return;
    const updated = await invoke<ClipboardEntry[]>("add_pinned_snippet", {
      text: newSnippet.trim(),
    }).catch(() => items);
    setItems(updated);
    setNewSnippet("");
  };

  return (
    <div className="space-y-4">
      <div className="wr-glass-card grid grid-cols-1 gap-3 rounded-2xl p-4 lg:grid-cols-12">
        <div className="flex items-center gap-2 rounded-xl bg-[var(--bg-input)] px-3 py-2 lg:col-span-5">
          <Search className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar no histórico de Ctrl+C..."
            className="min-w-0 flex-1 bg-transparent text-xs text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]"
          />
        </div>

        <div className="flex items-center gap-2 lg:col-span-5">
          <input
            value={newSnippet}
            onChange={(e) => setNewSnippet(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") handleAddPinned();
            }}
            placeholder="Adicionar texto fixo (e-mail, PIX, comando)..."
            className="min-w-0 flex-1 rounded-xl bg-[var(--bg-input)] px-3 py-2 text-xs text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]"
          />
          <button
            type="button"
            onClick={handleAddPinned}
            className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-xl bg-[#22c55e] px-3 py-2 text-xs font-bold text-slate-950 hover:bg-[#4ade80]"
          >
            <Plus className="h-3.5 w-3.5" />
            Fixar
          </button>
        </div>

        <div className="flex items-center justify-end lg:col-span-2">
          <button
            type="button"
            onClick={() =>
              invoke<ClipboardEntry[]>("clear_unpinned_clipboard")
                .then(setItems)
                .catch(() => {})
            }
            className="w-full cursor-pointer rounded-xl bg-[var(--bg-subtle)] px-3 py-2 text-xs font-semibold text-[var(--text-secondary)] hover:bg-rose-500/20 hover:text-rose-300"
          >
            Limpar Recentes
          </button>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="wr-glass-card rounded-2xl p-8 text-center text-xs text-[var(--text-muted)]">
          Tudo o que você copiar com Ctrl+C aparece aqui automaticamente (com 0%
          de peso no PC). Você também pode fixar textos frequentes acima.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
          {filtered.map((entry) => (
            <div
              key={entry.id}
              className={`wr-glass-card flex items-start justify-between gap-2.5 rounded-2xl p-3.5 ${
                entry.pinned ? "ring-1 ring-[#22c55e]/40" : ""
              }`}
            >
              <button
                type="button"
                onClick={() => handleCopy(entry)}
                className="min-w-0 flex-1 cursor-pointer text-left"
              >
                <p className="line-clamp-3 break-words text-xs leading-relaxed text-[var(--text-primary)]">
                  {entry.text}
                </p>
                <span className="mt-1.5 inline-flex items-center gap-1 text-[10px] font-semibold text-[var(--text-muted)]">
                  {copiedId === entry.id ? (
                    <>
                      <Check className="h-3 w-3 text-[#4ade80]" />
                      <span className="text-[#4ade80]">Copiado!</span>
                    </>
                  ) : (
                    <>
                      <ClipboardCopy className="h-3 w-3" />
                      Clique para copiar
                    </>
                  )}
                </span>
              </button>

              <div className="flex shrink-0 flex-col gap-1">
                <button
                  type="button"
                  onClick={() =>
                    invoke<ClipboardEntry[]>("toggle_pin_clipboard_entry", {
                      id: entry.id,
                    })
                      .then(setItems)
                      .catch(() => {})
                  }
                  title={entry.pinned ? "Desafixar" : "Fixar item"}
                  className={`flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg ${
                    entry.pinned
                      ? "bg-[#22c55e]/20 text-[#4ade80]"
                      : "bg-[var(--bg-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {entry.pinned ? (
                    <Pin className="h-3.5 w-3.5" />
                  ) : (
                    <PinOff className="h-3.5 w-3.5" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    invoke<ClipboardEntry[]>("delete_clipboard_entry", {
                      id: entry.id,
                    })
                      .then(setItems)
                      .catch(() => {})
                  }
                  title="Excluir"
                  className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg bg-[var(--bg-subtle)] text-[var(--text-muted)] hover:bg-rose-500 hover:text-white"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* ============================================================================
 * 4. WR SYNC LOCAL TAB — Export & Import .wrprofile
 * ========================================================================== */

export function WrSyncTab() {
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const handleExport = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const frontendPayload = JSON.stringify({
        theme: localStorage.getItem("whalerocket_theme") || "dark",
        preferences: localStorage.getItem("whalerocket_preferences") || "",
      });
      const savedPath = await invoke<string | null>("export_wr_profile", {
        frontendJson: frontendPayload,
      });
      if (savedPath) {
        setFeedback(`Perfil exportado com sucesso em: ${savedPath}`);
      }
    } catch (e) {
      setFeedback(e instanceof Error ? e.message : "Erro ao exportar perfil.");
    } finally {
      setBusy(false);
    }
  };

  const handleImport = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const frontendRaw = await invoke<string | null>("import_wr_profile");
      if (frontendRaw) {
        try {
          const parsed = JSON.parse(frontendRaw) as {
            theme?: string;
            preferences?: string;
          };
          if (parsed.theme) {
            localStorage.setItem("whalerocket_theme", parsed.theme);
          }
          if (parsed.preferences) {
            localStorage.setItem("whalerocket_preferences", parsed.preferences);
          }
        } catch {
          // ignore
        }
        setFeedback(
          "Perfil importado! Recarregando para aplicar todas as suas configurações..."
        );
        window.setTimeout(() => window.location.reload(), 1100);
      }
    } catch (e) {
      setFeedback(e instanceof Error ? e.message : "Erro ao importar perfil.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div className="wr-glass-card flex flex-col justify-between gap-4 rounded-2xl p-5">
          <div>
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#22c55e]/20 text-[#4ade80]">
              <Download className="h-5 w-5" />
            </div>
            <h3 className="mt-3 text-base font-bold text-[var(--text-primary)]">
              Exportar Perfil (.wrprofile)
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">
              Salva em um único arquivo seu tema, alertas, Rocket Widgets e
              posições, playlists de wallpaper, lista de jogos do WR Gaming,
              layout do Overlay FPS e textos fixados do WR Clipe.
            </p>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={handleExport}
            className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#22c55e] px-4 py-2.5 text-xs font-bold text-slate-950 hover:bg-[#4ade80] disabled:opacity-50"
          >
            <Download className="h-4 w-4" />
            Exportar Meu Perfil
          </button>
        </div>

        <div className="wr-glass-card flex flex-col justify-between gap-4 rounded-2xl p-5">
          <div>
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-purple-500/20 text-purple-300">
              <Upload className="h-5 w-5" />
            </div>
            <h3 className="mt-3 text-base font-bold text-[var(--text-primary)]">
              Importar Perfil (.wrprofile)
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">
              Formatou o Windows ou trocou de PC? Carregue seu arquivo
              .wrprofile para restaurar toda a personalização do Whale Rocket em
              segundos.
            </p>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={handleImport}
            className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl bg-purple-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-purple-500 disabled:opacity-50"
          >
            <Upload className="h-4 w-4" />
            Importar Perfil Salvo
          </button>
        </div>
      </div>

      {feedback && (
        <div className="wr-glass-card rounded-2xl border border-[#22c55e]/35 px-4 py-3 text-xs font-semibold text-[#4ade80]">
          {feedback}
        </div>
      )}
    </div>
  );
}
