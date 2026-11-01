import { useEffect, type ReactNode } from "react";
import { BackIcon, LogoMark } from "./icons";

export function Screen({
  title,
  lede,
  kicker,
  onBack,
  footer,
  children,
  edge = false,
  brand = false,
}: {
  title: string;
  lede?: string;
  kicker?: string;
  onBack?: () => void;
  footer?: ReactNode;
  children: ReactNode;
  edge?: boolean;
  brand?: boolean;
}) {
  useEffect(() => {
    document.title = `${title} · AthleteVision`;
  }, [title]);

  return (
    <section className="screen">
      {edge ? <div className="brand-edge" /> : null}
      <header className="top">
        {onBack ? (
          <button type="button" className="icon-button" onClick={onBack} aria-label="Back">
            <BackIcon />
          </button>
        ) : brand ? (
          <div className="logo-row">
            <LogoMark />
            <span>AthleteVision</span>
          </div>
        ) : (
          <span className="top-spacer" />
        )}
      </header>
      <div className="body" data-scroll>
        {kicker ? (
          <p className="kicker">
            <span className="dot" aria-hidden="true" />
            {kicker}
          </p>
        ) : null}
        <h1>{title}</h1>
        {lede ? <p className="lede">{lede}</p> : null}
        {children}
      </div>
      {footer ? <footer className="footer">{footer}</footer> : null}
    </section>
  );
}

export function Button({
  children,
  onClick,
  tone = "primary",
  type = "button",
  disabled = false,
}: {
  children: ReactNode;
  onClick?: () => void;
  tone?: "primary" | "secondary" | "quiet";
  type?: "button" | "submit";
  disabled?: boolean;
}) {
  return (
    <button type={type} className={`button ${tone}`} onClick={onClick} disabled={disabled}>
      {children}
    </button>
  );
}

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint ? <small>{hint}</small> : null}
    </label>
  );
}

export function Banner({ children, tone = "info" }: { children: ReactNode; tone?: "info" | "warn" }) {
  return <div className={`banner ${tone}`}>{children}</div>;
}
