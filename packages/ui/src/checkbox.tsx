import type { InputHTMLAttributes, ReactNode } from 'react';

interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  label?: ReactNode;
}

export function Checkbox({ label, className = '', id, ...props }: CheckboxProps) {
  const inputId = id ?? (typeof label === 'string' ? label.replace(/\s+/g, '-') : undefined);
  const box = (
    <input
      id={inputId}
      type="checkbox"
      className="h-4 w-4 shrink-0 cursor-pointer accent-[var(--color-primary)]"
      {...props}
    />
  );
  if (label == null) return box;
  return (
    <label
      htmlFor={inputId}
      className={`inline-flex cursor-pointer select-none items-center gap-2 text-sm text-[var(--color-foreground)] ${className}`}
    >
      {box}
      {label}
    </label>
  );
}