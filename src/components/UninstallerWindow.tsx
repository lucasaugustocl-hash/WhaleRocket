import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { CheckCircle2, Trash2, X } from "lucide-react";
import { useState } from "react";
import whaleLogoFull from "../assets/whale-logo-full.png";

export function UninstallerWindow() {
  const [removeUserData, setRemoveUserData] = useState(true);
  const [step, setStep] = useState<"confirm" | "removing" | "done">("confirm");
  const [error, setError] = useState<string | null>(null);

  const handleDrag = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button === 0 && !(e.target as HTMLElement).closest("button")) {
      getCurrentWindow()
        .startDragging()
        .catch(() => {});
    }
  };

  const handleClose = () => {
    getCurrentWindow()
      .close()
      .catch(() => {});
  };

  const handleUninstall = async () => {
    setError(null);
    setStep("removing");
    try {
      await invoke("run_full_uninstall", { removeUserData });
      setStep("done");
    } catch (err) {
      setStep("confirm");
      setError(
        typeof err === "string"
          ? err
          : err instanceof Error
            ? err.message
            : "Não foi possível concluir a desinstalação."
      );
    }
  };

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden border border-white/15 bg-[#0c0a14]/65 text-white select-none">
      {/* Draggable Header */}
      <div
        onMouseDown={handleDrag}
        className="flex h-11 shrink-0 cursor-move items-center justify-between border-b border-white/10 px-4"
      >
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-300">
          <span>Desinstalador</span>
          <span className="rounded-full border border-rose-500/35 bg-rose-500/15 px-2 py-0.5 text-[10px] font-bold text-rose-300">
            v0.11.15 BETA
          </span>
        </div>
        <button
          type="button"
          onClick={handleClose}
          disabled={step === "removing"}
          className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg text-slate-400 hover:bg-rose-500/80 hover:text-white disabled:opacity-40"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {step === "confirm" && (
        <div className="flex flex-1 flex-col justify-between p-6">
          <div className="space-y-4">
            <img
              src={whaleLogoFull}
              alt="Whale Rocket Suite"
              draggable={false}
              className="h-11 w-auto object-contain"
            />
            <div>
              <h2 className="text-base font-semibold text-white">
                Remover Whale Rocket Suite?
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-slate-300">
                Todos os arquivos da pasta de instalação, atalhos (Área de
                Trabalho e Menu Iniciar) e registros do Windows serão removidos.
              </p>
            </div>

            <label className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-white/10 bg-white/[0.05] px-3.5 py-2.5 text-xs text-slate-200 hover:bg-white/[0.08]">
              <input
                type="checkbox"
                checked={removeUserData}
                onChange={(e) => setRemoveUserData(e.target.checked)}
                className="h-4 w-4 cursor-pointer accent-rose-500"
              />
              <span>
                Remover também configurações, cache local e arquivos temporários
              </span>
            </label>

            {error && (
              <div className="rounded-xl border border-rose-500/35 bg-rose-500/15 px-3 py-2 text-xs text-rose-300">
                {error}
              </div>
            )}
          </div>

          <div className="flex items-center justify-end gap-2.5 border-t border-white/10 pt-4">
            <button
              type="button"
              onClick={handleClose}
              className="cursor-pointer rounded-xl border border-white/15 bg-white/[0.07] px-4 py-2 text-xs font-semibold text-slate-200 hover:bg-white/15"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={handleUninstall}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-rose-500 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-600"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Desinstalar Completamente
            </button>
          </div>
        </div>
      )}

      {step === "removing" && (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
          <div className="h-9 w-9 animate-spin rounded-full border-2 border-white/15 border-t-rose-400" />
          <p className="text-sm font-semibold text-white">
            Removendo arquivos e resíduos...
          </p>
          <p className="text-xs text-slate-400">
            Limpando atalhos, registros, cache local e pasta de instalação.
          </p>
        </div>
      )}

      {step === "done" && (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
          <CheckCircle2 className="h-11 w-11 text-[#4ade80]" />
          <p className="text-base font-semibold text-white">
            Whale Rocket Suite removido!
          </p>
          <p className="text-xs text-slate-300">
            Todos os arquivos e resíduos foram excluídos com sucesso.
          </p>
        </div>
      )}
    </div>
  );
}
