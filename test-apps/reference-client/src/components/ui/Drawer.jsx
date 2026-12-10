import { useEffect } from "react";
import { X } from "lucide-react";
import { cn } from "../../lib/cn";
import { IconButton } from "./IconButton";

export function Drawer({ open, onClose, title, subtitle, children, footer, className }) {
  useEffect(() => {
    if (!open) return undefined;

    const handleKeyDown = (event) => {
      if (event.key === "Escape") onClose();
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="absolute inset-0 z-40 flex">
      <button
        type="button"
        aria-label="Close panel"
        onClick={onClose}
        className="absolute inset-0 animate-fade-in bg-black/40 backdrop-blur-[1px]"
      />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={cn(
          "relative ml-auto flex h-full w-full max-w-[380px] animate-drawer-in flex-col border-l border-border bg-surface shadow-elevated",
          className,
        )}
      >
        <header className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
          <div className="min-w-0">
            <h2 className="truncate text-base font-semibold text-foreground">{title}</h2>
            {subtitle && <p className="mt-0.5 text-xs text-muted">{subtitle}</p>}
          </div>
          <IconButton label="Close" size="sm" tone="ghost" onClick={onClose}>
            <X />
          </IconButton>
        </header>

        <div className="flex min-h-0 flex-1 flex-col">{children}</div>

        {footer && <div className="border-t border-border p-4">{footer}</div>}
      </aside>
    </div>
  );
}
