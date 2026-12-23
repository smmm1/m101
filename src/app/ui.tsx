import { useEffect, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type Ref, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { Search, X } from 'lucide-react';

/** The one quiet heading style used for section titles and table column headers. */
export const HEADING_CLASS = 'text-[11px] font-medium uppercase tracking-[0.12em] text-ink-muted/80';

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

const buttonVariants: Record<ButtonVariant, string> = {
  primary: 'bg-ink text-white shadow-none hover:bg-black active:scale-[0.99]',
  secondary: 'border border-line bg-surface text-ink hover:bg-surface-muted',
  ghost: 'text-ink-muted hover:bg-surface-muted hover:text-ink',
  danger: 'bg-danger text-white hover:opacity-90',
};

export function Button({
  variant = 'secondary',
  className = '',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant }) {
  return (
    <button
      {...props}
      className={`inline-flex items-center justify-center gap-2 rounded-md px-3.5 py-2 text-sm font-medium transition press disabled:cursor-not-allowed disabled:opacity-50 ${buttonVariants[variant]} ${className}`}
    />
  );
}

const fieldClass =
  'w-full rounded-md border border-line bg-surface px-3 py-2 text-sm text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20';

export function Input({ ref, className = '', ...props }: InputHTMLAttributes<HTMLInputElement> & { ref?: Ref<HTMLInputElement> }) {
  return <input {...props} ref={ref} className={`${fieldClass} ${className}`} />;
}

export function Select(props: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={`${fieldClass} ${props.className ?? ''}`} />;
}

export function Textarea(props: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={`${fieldClass} min-h-20 ${props.className ?? ''}`} />;
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-sm font-medium text-ink">{label}</span>
      {children}
      {hint && <span className="text-xs text-ink-muted">{hint}</span>}
    </label>
  );
}

const badgeTone = {
  neutral: 'border border-line text-ink-muted',
  accent: 'border border-ink text-ink',
  success: 'border border-success/30 text-success',
  warn: 'border border-warn/30 text-warn',
  danger: 'border border-danger/30 text-danger',
} as const;

export function Badge({ tone = 'neutral', children }: { tone?: keyof typeof badgeTone; children: ReactNode }) {
  return <span className={`pop-in inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${badgeTone[tone]}`}>{children}</span>;
}

export function Card({ className = '', children }: { className?: string; children: ReactNode }) {
  return (
    <div className={`rounded-xl border border-line bg-surface ${className}`}>
      {children}
    </div>
  );
}

/** Search box with a leading icon, used in page filter rows. */
export function SearchField({
  value,
  onChange,
  placeholder,
  className = '',
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  className?: string;
}) {
  return (
    <div className={`relative ${className}`}>
      <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-muted" aria-hidden />
      <Input type="search" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder} className="pl-9" />
    </div>
  );
}

/** Underline tabs used to filter a list. Pass short labels. */
export function FilterTabs<T extends string>({
  items,
  value,
  onChange,
}: {
  items: { id: T; label: string }[];
  value: T;
  onChange: (id: T) => void;
}) {
  return (
    <div className="flex flex-wrap gap-x-5 gap-y-2">
      {items.map((item) => {
        const active = value === item.id;
        return (
          <button
            key={item.id}
            onClick={() => onChange(item.id)}
            aria-pressed={active}
            className={`-mb-px border-b pb-1.5 text-sm transition ${active ? 'border-ink font-medium text-ink' : 'border-transparent text-ink-muted hover:text-ink'}`}
          >
            {item.label}
          </button>
        );
      })}
    </div>
  );
}

/** One figure in a quiet summary row. */
export function Stat({ label, value, tone = '' }: { label: string; value: ReactNode; tone?: string }) {
  return (
    <div className="flex min-w-0 flex-col">
      <span className="text-xs text-ink-muted">{label}</span>
      <span className={`tabular mt-1 text-2xl font-light tracking-tight ${tone}`}>{value}</span>
    </div>
  );
}

/** Quiet row of three or four figures, separated by hairlines. */
export function StatRow({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-2 gap-x-6 gap-y-4 border-y border-line py-4 lg:grid-cols-4">{children}</div>;
}

export function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {description && <p className="mt-1 text-sm text-ink-muted">{description}</p>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  );
}

/** Modal dialog. Closes on Escape and on backdrop click. */
export function Dialog({
  open,
  title,
  onClose,
  children,
  footer,
  width = 'max-w-md',
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  /** Tailwind max-width class for the panel, e.g. `max-w-2xl`. Defaults to `max-w-md`. */
  width?: string;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  // Every dialog opens as a side panel: calmer than a centred modal and keeps the list in view.
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-ink/20 backdrop-blur-[2px]" onMouseDown={onClose}>
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onMouseDown={(event) => event.stopPropagation()}
        className={`panel-in flex h-full w-full ${width} flex-col border-l border-line bg-surface`}
      >
        <div className="flex items-center justify-between px-6 py-5">
          <h2 className="text-base font-medium tracking-tight">{title}</h2>
          <Button variant="ghost" className="p-1.5" onClick={onClose} aria-label="ปิด">
            <X size={18} />
          </Button>
        </div>
        <div className="flex-1 overflow-y-auto px-6 pb-6">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-line px-6 py-4">{footer}</div>}
      </aside>
    </div>
  );
}

const AVATAR_TONES = [
  'bg-surface-muted text-ink',
  'bg-surface-muted text-ink',
  'bg-surface-muted text-ink',
  'bg-surface-muted text-ink',
  'bg-surface-muted text-ink',
  'bg-surface-muted text-ink',
];

/** Round initials badge; the colour is stable per name so rows are easy to scan. */
export function Avatar({ name, size = 32 }: { name: string; size?: number }) {
  const label = name.trim().replace(/^(บริษัท|บจก\.?|หจก\.?|บมจ\.?)\s*/, '').charAt(0) || '•';
  const hash = Array.from(name).reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
  return (
    <span
      aria-hidden
      className={`inline-grid shrink-0 place-items-center rounded-lg text-sm font-semibold ${AVATAR_TONES[hash % AVATAR_TONES.length]}`}
      style={{ width: size, height: size }}
    >
      {label}
    </span>
  );
}

/** Brand mark used in the sidebar and login. */
export function BrandMark({ size = 28 }: { size?: number }) {
  return (
    <span className="inline-grid place-items-center rounded-lg bg-accent font-semibold text-accent-ink" style={{ width: size, height: size, fontSize: size * 0.46 }}>
      M
    </span>
  );
}

export function EmptyState({ title, hint, action, icon }: { title: string; hint?: string; action?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-14 text-center">
      <div className="float mb-2 grid size-12 place-items-center rounded-2xl bg-surface-muted text-ink-muted" aria-hidden>
        {icon ?? <span className="text-xl">＋</span>}
      </div>
      <p className="font-medium">{title}</p>
      {hint && <p className="max-w-xs text-sm text-ink-muted">{hint}</p>}
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}

export function Spinner({ label }: { label?: string }) {
  return (
    <div className="flex items-center gap-2 text-sm text-ink-muted">
      <span className="h-4 w-4 animate-spin rounded-full border-2 border-line border-t-accent" />
      {label}
    </div>
  );
}

/** Reads a saved view state object from localStorage. Returns null if missing, unreadable or not an object. */
export function loadStoredState(key: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Saves a view state object to localStorage. Storage errors (private mode, quota) are ignored. */
export function saveStoredState(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* ignore */
  }
}
