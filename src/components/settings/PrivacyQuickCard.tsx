import { invoke } from "@tauri-apps/api/core";
import {
  Activity,
  Camera,
  MapPin,
  Mic,
  Shield,
  SlidersHorizontal,
} from "lucide-react";

const PRIVACY_ITEMS = [
  { id: "webcam", label: "Câmera", desc: "Quais apps usam a webcam", icon: Camera, color: "text-sky-400 bg-sky-500/15" },
  { id: "microphone", label: "Microfone", desc: "Acesso ao microfone", icon: Mic, color: "text-[var(--accent-green-text)] bg-[#22c55e]/15" },
  { id: "location", label: "Localização", desc: "GPS e serviços de local", icon: MapPin, color: "text-amber-400 bg-amber-500/15" },
  { id: "general", label: "Geral & Anúncios", desc: "ID de anúncio e idioma", icon: Shield, color: "text-[var(--accent-purple-text)] bg-purple-500/15" },
  { id: "feedback", label: "Diagnóstico", desc: "Dados enviados ao Windows", icon: Activity, color: "text-rose-400 bg-rose-500/15" },
  { id: "background", label: "Diagn. de Apps", desc: "Atividade em segundo plano", icon: SlidersHorizontal, color: "text-teal-400 bg-teal-500/15" },
] as const;

export function PrivacyQuickCard() {
  return (
    <section className="wr-glass-card rounded-2xl p-5">
      <div className="mb-3 flex items-center gap-2">
        <Shield className="h-4 w-4 text-[var(--accent-green-text)]" />
        <div>
          <h3 className="text-sm font-semibold text-[var(--text-primary)]">
            Privacidade do Windows
          </h3>
          <p className="text-[11px] text-[var(--text-muted)]">
            Atalhos diretos para revisar permissões oficiais do sistema
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {PRIVACY_ITEMS.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() =>
                void invoke("open_windows_privacy_page", { page: item.id })
              }
              className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-2.5 text-left transition-colors hover:bg-[var(--bg-card-hover)]"
            >
              <span
                className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${item.color}`}
              >
                <Icon className="h-4 w-4" />
              </span>
              <span className="min-w-0">
                <span className="block text-xs font-semibold text-[var(--text-primary)]">
                  {item.label}
                </span>
                <span className="block text-[10.5px] leading-snug text-[var(--text-muted)]">
                  {item.desc}
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
