import { CONNECT_LEVELS, type ConnectLevel } from "../types/connect";

/** Escolha do nível de um celular: usada na aprovação e na lista de pareados. */
export function ConnectLevelPicker({ value, onChange }: { value: ConnectLevel; onChange: (level: ConnectLevel) => void }) {
  return (
    <div className="space-y-1">
      <div className="inline-flex rounded-lg border border-[var(--border-strong)] p-0.5" role="radiogroup" aria-label="Nível de acesso">
        {CONNECT_LEVELS.map((l) => (
          <button
            key={l.id}
            type="button"
            role="radio"
            aria-checked={value === l.id}
            onClick={() => onChange(l.id)}
            className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
              value === l.id ? "bg-purple-600 text-white" : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            }`}
          >
            {l.label}
          </button>
        ))}
      </div>
      <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">{CONNECT_LEVELS.find((l) => l.id === value)?.hint}</p>
    </div>
  );
}
