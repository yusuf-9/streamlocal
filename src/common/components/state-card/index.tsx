import type { ReactNode } from "react";

type Props = {
  icon?: string;
  eyebrow: string;
  title: string;
  children: ReactNode;
  actionLabel: string;
  onAction: () => void;
};

export default function StateCard({
  icon,
  eyebrow,
  title,
  children,
  actionLabel,
  onAction,
}: Props) {
  return (
    <main className="center-state">
      <div className="state-card">
        {icon && <span className="state-icon">{icon}</span>}
        <p className="eyebrow">{eyebrow}</p>
        <h1>{title}</h1>
        <p>{children}</p>
        <button className="primary-button" onClick={onAction}>
          {actionLabel}
        </button>
      </div>
    </main>
  );
}
