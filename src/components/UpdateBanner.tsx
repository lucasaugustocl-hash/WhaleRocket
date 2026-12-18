import { Download, Loader2, X } from "lucide-react";
import type { EstadoAtualizacao } from "../hooks/useAtualizacao";

/** Faixa discreta no topo avisando que há versão nova no GitHub. */
export function UpdateBanner({ update }: { update: EstadoAtualizacao }) {
  if (!update.nova || !update.mostrarAviso || update.fase === "aberto") return null;
  const baixando = update.fase === "baixando";
  return (
    <div
      role="status"
      className="flex shrink-0 items-center gap-3 border-b border-[var(--border-subtle)] bg-[var(--bg-card)] px-4 py-2 text-xs text-[var(--text-secondary)]"
    >
      <Download className="h-4 w-4 shrink-0 text-[#22c55e]" />
      <span className="min-w-0 flex-1 truncate">
        <strong className="text-[var(--text-primary)]">
          Nova versão {update.nova.versao} disponível.
        </strong>{" "}
        {update.fase === "erro" ? update.mensagem : "Você escolhe quando instalar."}
      </span>
      <button
        type="button"
        disabled={baixando}
        onClick={() => void update.baixar()}
        className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[#22c55e] px-3 py-1.5 font-semibold text-black transition-opacity hover:opacity-90 disabled:opacity-60"
      >
        {baixando && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
        {baixando ? "Baixando e conferindo..." : "Baixar e instalar"}
      </button>
      <button
        type="button"
        title="Agora não"
        aria-label="Dispensar aviso"
        disabled={baixando}
        onClick={update.dispensar}
        className="cursor-pointer rounded-md p-1 text-[var(--text-muted)] transition-colors hover:bg-white/10 hover:text-[var(--text-primary)] disabled:opacity-50"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
