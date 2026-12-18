interface WrToggleSwitchProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  label?: string;
  size?: "sm" | "md";
  title?: string;
}

export function WrToggleSwitch({
  checked,
  onChange,
  disabled = false,
  label,
  size = "md",
  title,
}: WrToggleSwitchProps) {
  const isSm = size === "sm";
  const trackCls = isSm ? "h-5 w-9" : "h-6 w-11";
  const thumbCls = isSm ? "h-3.5 w-3.5" : "h-4 w-4";
  const translateCls = checked
    ? isSm
      ? "translate-x-[18px]"
      : "translate-x-[22px]"
    : "translate-x-[3px]";

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      title={title}
      onClick={() => !disabled && onChange(!checked)}
      className="inline-flex shrink-0 cursor-pointer items-center gap-2 select-none disabled:cursor-not-allowed disabled:opacity-50"
    >
      {label && (
        <span
          className={`text-xs font-semibold transition-colors ${
            checked
              ? "text-[var(--text-primary)]"
              : "text-[var(--text-muted)]"
          }`}
        >
          {label}
        </span>
      )}
      <span
        className={`relative inline-flex shrink-0 items-center rounded-full border transition-all duration-200 ${trackCls} ${
          checked
            ? "border-[#22c55e] bg-[#22c55e] shadow-[0_0_12px_rgba(34,197,94,0.38)]"
            : "border-[var(--border-strong)] bg-[var(--bg-subtle)]"
        }`}
      >
        <span
          className={`inline-block rounded-full bg-white shadow-sm transition-transform duration-200 ${thumbCls} ${translateCls}`}
        />
      </span>
    </button>
  );
}
