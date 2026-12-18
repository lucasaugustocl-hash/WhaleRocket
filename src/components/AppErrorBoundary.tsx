import { AlertTriangle, RefreshCw } from "lucide-react";
import React from "react";
import whaleRocketLogo from "../assets/whale-rocket-logo.png";

interface AppErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  AppErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: "" };
  }

  static getDerivedStateFromError(error: Error): AppErrorBoundaryState {
    return {
      hasError: true,
      message:
        error?.message ||
        "Ocorreu um erro inesperado ao renderizar este módulo.",
    };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex h-screen w-screen items-center justify-center bg-[#0d0c12]/90 p-6 text-white select-none">
          <div className="wr-glass-card flex w-full max-w-md flex-col items-center rounded-2xl border border-white/15 p-6 text-center">
            <img
              src={whaleRocketLogo}
              alt="Whale Rocket Suite"
              className="mb-3 h-12 w-12 object-contain opacity-90"
            />
            <div className="mb-2 inline-flex items-center gap-1.5 rounded-full bg-rose-500/15 px-3 py-1 text-xs font-semibold text-rose-300">
              <AlertTriangle className="h-3.5 w-3.5" />
              Proteção de Estabilidade
            </div>
            <h2 className="text-base font-semibold text-white">
              Algo inesperado aconteceu
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
              O Whale Rocket detectou uma falha inesperada na interface. Clique
              abaixo para recarregar o aplicativo com segurança.
            </p>
            {this.state.message && (
              <p className="mt-3 w-full truncate rounded-lg bg-black/30 px-3 py-2 font-mono text-[10px] text-slate-400">
                {this.state.message}
              </p>
            )}
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-5 inline-flex cursor-pointer items-center gap-2 rounded-xl bg-[#22c55e] px-5 py-2.5 text-xs font-semibold text-slate-950 transition-colors hover:bg-[#4ade80]"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Recarregar Aplicativo
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
