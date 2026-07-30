import type { ButtonHTMLAttributes, ReactNode } from "react";

export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <div className={`brand ${compact ? "brand--compact" : ""}`}>
      <span className="brand__mark" aria-hidden="true">
        ◐
      </span>
      <span>
        <strong>Тихая ночь</strong>
        {!compact && <small>ведущий для мафии</small>}
      </span>
    </div>
  );
}

export function Button({
  children,
  className = "",
  variant = "primary",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "danger" | "quiet";
}) {
  return (
    <button className={`button button--${variant} ${className}`} {...props}>
      {children}
    </button>
  );
}

export function StatusPill({
  connected,
  children,
}: {
  connected: boolean;
  children?: ReactNode;
}) {
  return (
    <span className={`status-pill ${connected ? "is-online" : "is-offline"}`}>
      <i aria-hidden="true" />
      {children ?? (connected ? "На связи" : "Нет связи")}
    </span>
  );
}

export function ErrorNotice({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div className="notice notice--error" role="alert">
      <span>{message}</span>
      {onRetry && (
        <button type="button" onClick={onRetry}>
          Повторить
        </button>
      )}
    </div>
  );
}

export function LoadingStage({ label = "Входим в комнату" }: { label?: string }) {
  return (
    <main className="center-stage">
      <Brand />
      <div className="loader" aria-label={label}>
        <i />
        <i />
        <i />
      </div>
      <p className="muted">{label}…</p>
    </main>
  );
}
