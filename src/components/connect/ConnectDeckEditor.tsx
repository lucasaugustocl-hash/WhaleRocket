import { invoke } from "@tauri-apps/api/core";
import { LayoutGrid, Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";

interface ConnectDeckTile {
  id: string;
  label: string;
  action: string;
}

const DECK_ACTIONS: { id: string; label: string }[] = [
  { id: "lock", label: "Bloquear PC" },
  { id: "gamer_on", label: "Ativar Modo Gamer" },
  { id: "gamer_off", label: "Desativar Modo Gamer" },
  { id: "mute", label: "Mutar / Desmutar Áudio" },
  { id: "media_play", label: "Play / Pause Mídia" },
  { id: "clean", label: "Limpeza Rocket" },
  { id: "live_photo", label: "Print WR Live" },
  { id: "live_video", label: "Gravar Vídeo WR Live" },
];

export function ConnectDeckEditor() {
  const [tiles, setTiles] = useState<ConnectDeckTile[]>([]);
  const [newLabel, setNewLabel] = useState("");
  const [newAction, setNewAction] = useState("lock");
  const [savedHint, setSavedHint] = useState<string | null>(null);

  useEffect(() => {
    invoke<ConnectDeckTile[]>("get_connect_deck")
      .then((list) => setTiles(Array.isArray(list) ? list : []))
      .catch(() => {});
  }, []);

  const persist = async (next: ConnectDeckTile[]) => {
    setTiles(next);
    try {
      await invoke("save_connect_deck", { tiles: next });
      setSavedHint("Deck salvo!");
      window.setTimeout(() => setSavedHint(null), 1600);
    } catch {
      // ignore
    }
  };

  const addTile = () => {
    const label =
      newLabel.trim() ||
      DECK_ACTIONS.find((a) => a.id === newAction)?.label ||
      "Atalho";
    const tile: ConnectDeckTile = {
      id: `d-${Date.now()}`,
      label,
      action: newAction,
    };
    setNewLabel("");
    void persist([...tiles, tile]);
  };

  return (
    <section className="wr-glass-card rounded-2xl p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <LayoutGrid className="h-4 w-4 text-[var(--accent-green-text)]" />
          <div>
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
              Deck de Atalhos do WR Connect
            </h3>
            <p className="text-xs text-[var(--text-muted)]">
              Personalize os botões de ação rápida exibidos no aplicativo Android.
            </p>
          </div>
        </div>
        {savedHint && (
          <span className="text-xs font-semibold text-[var(--accent-green-text)]">
            {savedHint}
          </span>
        )}
      </div>

      <div className="mb-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {tiles.map((t) => (
          <div
            key={t.id}
            className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2"
          >
            <div className="min-w-0">
              <p className="break-words text-xs font-semibold leading-snug text-[var(--text-primary)]">
                {t.label}
              </p>
              <p className="text-[10.5px] text-[var(--text-muted)]">
                {DECK_ACTIONS.find((a) => a.id === t.action)?.label || t.action}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void persist(tiles.filter((x) => x.id !== t.id))}
              title="Remover botão"
              className="cursor-pointer rounded-lg p-1 text-[var(--text-muted)] hover:bg-rose-500/15 hover:text-rose-300"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded-xl bg-[var(--bg-subtle)] p-2.5">
        <input
          type="text"
          value={newLabel}
          onChange={(e) => setNewLabel(e.target.value)}
          placeholder="Rótulo do botão (opcional)"
          className="min-w-[160px] flex-1 rounded-lg bg-[var(--bg-input)] px-3 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none"
        />
        <select
          value={newAction}
          onChange={(e) => setNewAction(e.target.value)}
          className="rounded-lg bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none"
        >
          {DECK_ACTIONS.map((a) => (
            <option key={a.id} value={a.id}>
              {a.label}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={addTile}
          className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-[#22c55e] px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-[#4ade80]"
        >
          <Plus className="h-3.5 w-3.5" />
          Adicionar
        </button>
      </div>
    </section>
  );
}
