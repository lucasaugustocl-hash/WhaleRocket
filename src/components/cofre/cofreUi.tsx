import { useMemo } from "react";
import {
  DEFAULT_PASSWORD_OPTIONS,
  estimateStrength,
  type PasswordOptions,
} from "../../lib/password";
import { WrToggleSwitch } from "../WrToggleSwitch";

export const BTN_PRIMARY =
  "inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-[#22c55e] px-3.5 py-2 text-xs font-bold text-slate-950 transition-colors hover:bg-[#4ade80] disabled:cursor-not-allowed disabled:opacity-50";
export const BTN_SECONDARY =
  "inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3.5 py-2 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-card-hover)] disabled:cursor-not-allowed disabled:opacity-50";
export const BTN_DANGER =
  "inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-rose-400/35 bg-rose-500/15 px-3.5 py-2 text-xs font-semibold text-rose-300 transition-colors hover:bg-rose-500/25 disabled:cursor-not-allowed disabled:opacity-50";
export const INPUT =
  "w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none transition-colors placeholder:text-[var(--text-muted)] focus:border-[#22c55e]/60";
export const LABEL = "mb-1 block text-[11px] font-semibold text-[var(--text-muted)]";

const STRENGTH_COLORS = ["#f43f5e", "#f97316", "#f59e0b", "#84cc16", "#22c55e"];

/** Barra de força da senha (5 segmentos). */
export function StrengthMeter({ password }: { password: string }) {
  const s = useMemo(() => estimateStrength(password), [password]);
  if (!password) return null;
  return (
    <div className="mt-1.5">
      <div className="flex gap-1">
        {[0, 1, 2, 3, 4].map((i) => (
          <span
            key={i}
            style={{ backgroundColor: i <= s.level ? STRENGTH_COLORS[s.level] : undefined }}
            className={`h-1.5 flex-1 rounded-full ${i <= s.level ? "" : "bg-[var(--bg-subtle)]"}`}
          />
        ))}
      </div>
      <div className="mt-1 text-[11px] text-[var(--text-muted)]">
        Senha {s.label.toLowerCase()} • ~{s.bits} bits
      </div>
    </div>
  );
}

/** Opções do gerador (tamanho e tipos de caractere). */
export function GeneratorControls({
  opts,
  onChange,
}: {
  opts: PasswordOptions;
  onChange: (next: PasswordOptions) => void;
}) {
  const set = (patch: Partial<PasswordOptions>) => onChange({ ...opts, ...patch });
  // Impede desligar todos os tipos ao mesmo tempo.
  const toggle = (key: "lower" | "upper" | "digits" | "symbols", value: boolean) => {
    const next = { ...opts, [key]: value };
    if (!next.lower && !next.upper && !next.digits && !next.symbols) return;
    onChange(next);
  };
  return (
    <div className="space-y-3">
      <div>
        <div className="mb-1 flex items-center justify-between text-[11px] font-semibold text-[var(--text-muted)]">
          <span>Tamanho</span>
          <span className="tabular-nums text-[var(--text-primary)]">{opts.length} caracteres</span>
        </div>
        <input
          type="range"
          min={8}
          max={64}
          value={opts.length}
          onChange={(e) => set({ length: Number(e.target.value) })}
          className="w-full accent-[#22c55e]"
        />
      </div>
      <div className="grid grid-cols-2 gap-x-6 gap-y-2.5">
        <WrToggleSwitch size="sm" checked={opts.lower} onChange={(v) => toggle("lower", v)} label="Minúsculas (a-z)" />
        <WrToggleSwitch size="sm" checked={opts.upper} onChange={(v) => toggle("upper", v)} label="Maiúsculas (A-Z)" />
        <WrToggleSwitch size="sm" checked={opts.digits} onChange={(v) => toggle("digits", v)} label="Números (0-9)" />
        <WrToggleSwitch size="sm" checked={opts.symbols} onChange={(v) => toggle("symbols", v)} label="Símbolos (!@#)" />
        <WrToggleSwitch
          size="sm"
          checked={opts.avoidAmbiguous}
          onChange={(v) => set({ avoidAmbiguous: v })}
          label="Evitar confusos (l, 1, O, 0)"
        />
      </div>
    </div>
  );
}

export { DEFAULT_PASSWORD_OPTIONS };
