import { invoke } from "@tauri-apps/api/core";
import { Gauge, Loader2, MonitorUp } from "lucide-react";
import { useEffect, useState } from "react";
import type { HardwareSpecs } from "../../types/hardware";

interface FpsMeasurement {
  avgFps: number;
  onePctLow: number;
  game: string;
  gamerMode: boolean;
}

const STORE = "wr_fps_compare";
type Compare = { on?: FpsMeasurement; off?: FpsMeasurement };

// A leitura de hardware é pesada: uma por abertura do app (ou depois de ir ajustar a tela).
let specsCache: Promise<HardwareSpecs> | null = null;
const readSpecs = () => (specsCache ??= invoke<HardwareSpecs>("get_hardware_specs"));

function loadCompare(): Compare {
  try {
    return JSON.parse(localStorage.getItem(STORE) ?? "{}") as Compare;
  } catch {
    return {};
  }
}

/** Dois ganhos que dependem da pessoa: taxa do monitor e conferir se o modo ajuda mesmo. */
export function GamingBoostInsights() {
  const [slow, setSlow] = useState<{ name: string; now: number; max: number }[]>([]);
  const [compare, setCompare] = useState<Compare>(loadCompare);
  const [measuring, setMeasuring] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    readSpecs()
      .then((specs) =>
        setSlow(
          (specs?.monitors ?? [])
            .filter((m) => (m.maxRefreshRateHz ?? 0) > m.refreshRateHz + 1)
            .map((m) => ({ name: m.name, now: m.refreshRateHz, max: m.maxRefreshRateHz ?? 0 }))
        )
      )
      .catch(() => {
        specsCache = null;
      });
  }, []);

  const measure = async () => {
    setMeasuring(true);
    setError(null);
    try {
      const r = await invoke<FpsMeasurement>("measure_game_fps");
      // Lê de novo: a pessoa pode ter trocado de tela enquanto media.
      const next = { ...loadCompare(), [r.gamerMode ? "on" : "off"]: r };
      localStorage.setItem(STORE, JSON.stringify(next));
      setCompare(next);
    } catch (e) {
      setError(typeof e === "string" ? e : "Não foi possível medir o FPS.");
    } finally {
      setMeasuring(false);
    }
  };

  return (
    <div className="space-y-4">
      {slow.map((m) => (
        <div key={m.name} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-400/35 bg-amber-500/10 p-4">
          <p className="text-xs text-[var(--text-primary)]">
            <strong>{m.name}</strong> está em <strong>{m.now} Hz</strong> e suporta até <strong>{m.max} Hz</strong>. Aumentar deixa jogos e
            janelas mais fluidos.
          </p>
          <button
            type="button"
            onClick={() => {
              specsCache = null;
              void invoke("open_display_settings").catch(() => {});
            }}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-amber-400 px-3.5 py-2 text-xs font-bold text-slate-950"
          >
            <MonitorUp className="h-3.5 w-3.5" />
            Ajustar tela
          </button>
        </div>
      ))}

      <div className="wr-glass-card space-y-3 rounded-2xl p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-[var(--text-primary)]">O Modo Gamer ajuda no seu jogo?</h3>
            <p className="text-[11px] text-[var(--text-muted)]">
              Meça uma vez com o modo ligado e outra desligado, na mesma cena. Depois de clicar, volte ao jogo: são 10 s de espera e 30 s
              medindo.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void measure()}
            disabled={measuring}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-purple-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-purple-500 disabled:opacity-60"
          >
            {measuring ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Gauge className="h-3.5 w-3.5" />}
            {measuring ? "Medindo…" : "Medir FPS"}
          </button>
        </div>
        <div className="grid grid-cols-2 gap-2.5">
          {([["off", "Sem Modo Gamer"], ["on", "Com Modo Gamer"]] as const).map(([key, label]) => {
            const r = compare[key];
            return (
              <div key={key} className="rounded-xl bg-[var(--bg-subtle)] p-3">
                <p className="text-[11px] font-semibold text-[var(--text-muted)]">{label}</p>
                <p className="text-lg font-bold text-[var(--text-primary)]">{r ? `${Math.round(r.avgFps)} FPS` : "—"}</p>
                <p className="text-[11px] text-[var(--text-muted)]">
                  {r ? `1% low ${Math.round(r.onePctLow)} • ${r.game}` : "ainda não medido"}
                </p>
              </div>
            );
          })}
        </div>
        {error && <p className="text-xs font-medium text-[var(--status-danger)]">{error}</p>}
      </div>
    </div>
  );
}
