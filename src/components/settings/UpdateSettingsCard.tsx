import { openUrl } from "@tauri-apps/plugin-opener";
import { Download, Loader2, RefreshCw } from "lucide-react";
import type { EstadoAtualizacao } from "../../hooks/useAtualizacao";
import type { AppPreferences } from "../../types/settings";

interface Props {
  prefs: AppPreferences;
  onUpdatePrefs: (patch: Partial<AppPreferences>) => void;
  update: EstadoAtualizacao;
}

export function UpdateSettingsCard({ prefs, onUpdatePrefs, update }: Props) {
  const ocupado = update.fase === "verificando" || update.fase === "baixando";
  const ligado = prefs.updateCheckEnabled;
  return (
    <section className="wr-glass-card rounded-2xl p-5">
      <div className="mb-4 flex items-center gap-2">
        <Download className="h-4 w-4 text-[var(--accent-purple-text)]" />
        <h3 className="text-sm font-semibold text-[var(--text-primary)]">Atualizações</h3>
      </div>

      <div className="space-y-3">
        <div className="flex items-center justify-between gap-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-4 py-3.5">
          <div>
            <p className="text-sm font-medium text-[var(--text-primary)]">
              Procurar novas versões automaticamente
            </p>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              Ao abrir e depois uma vez por dia, o app pergunta ao GitHub se saiu versão nova. Só isso é
              enviado: o endereço IP do seu PC e o nome do app. Nada é instalado sem você clicar, e nunca com
              jogo em tela cheia.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={ligado}
            onClick={() => onUpdatePrefs({ updateCheckEnabled: !ligado })}
            className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
              ligado ? "bg-[#22c55e]" : "bg-[var(--border-strong)]"
            }`}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                ligado ? "translate-x-6" : "translate-x-1"
              }`}
            />
          </button>
        </div>

        <div className="flex items-center justify-between gap-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-4 py-3.5">
          <div className="min-w-0">
            <p className="text-sm font-medium text-[var(--text-primary)]">
              {update.nova
                ? `Versão ${update.nova.versao} disponível`
                : update.emDia
                  ? "Você está na versão mais recente"
                  : "Verificar agora"}
            </p>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              {update.fase === "verificando" && "Consultando o GitHub..."}
              {update.fase === "baixando" && "Baixando e conferindo o SHA256 do instalador..."}
              {(update.fase === "erro" || update.fase === "aberto") && update.mensagem}
              {update.fase === "parado" &&
                (update.nova
                  ? "O instalador é baixado do GitHub e conferido pelo SHA256 antes de abrir."
                  : "A consulta manual funciona mesmo com a verificação automática desligada.")}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {update.nova && (
              <>
                <button
                  type="button"
                  onClick={() => void openUrl(update.nova!.pagina).catch(() => {})}
                  className="cursor-pointer rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  Ver novidades
                </button>
                <button
                  type="button"
                  disabled={ocupado}
                  onClick={() => void update.baixar()}
                  className="cursor-pointer rounded-lg bg-[#22c55e] px-3 py-1.5 text-xs font-semibold text-black disabled:opacity-60"
                >
                  Baixar e instalar
                </button>
              </>
            )}
            <button
              type="button"
              disabled={ocupado}
              onClick={() => void update.verificar()}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-60"
            >
              {update.fase === "verificando" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              Verificar
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
