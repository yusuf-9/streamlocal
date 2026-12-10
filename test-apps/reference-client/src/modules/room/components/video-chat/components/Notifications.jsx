import { useEffect } from "react";
import { AlertTriangle, Camera, CheckCircle2, Info, ShieldAlert, X } from "lucide-react";
import useStore from "../../../../../store";
import { cn } from "../../../../../lib/cn";

const variants = {
  success: {
    icon: CheckCircle2,
    iconClass: "bg-success-soft text-success",
  },
  warning: {
    icon: AlertTriangle,
    iconClass: "bg-warning-soft text-warning",
  },
  moderation: {
    icon: ShieldAlert,
    iconClass: "bg-danger-soft text-danger",
  },
  screenshot: {
    icon: Camera,
    iconClass: "bg-accent-soft text-accent",
  },
  default: {
    icon: Info,
    iconClass: "bg-surface-hover text-muted-strong",
  },
};

function Notification({ notification, onRemove }) {
  useEffect(() => {
    const timer = window.setTimeout(() => {
      onRemove(notification.id);
    }, 5000);

    return () => window.clearTimeout(timer);
  }, [notification.id, onRemove]);

  const variant = variants[notification.type] || variants.default;
  const Icon = variant.icon;

  return (
    <div
      role="status"
      className="flex w-full animate-toast-in items-start gap-3 rounded-xl border border-white/10 bg-surface-raised/95 p-3 shadow-elevated backdrop-blur"
    >
      <span
        className={cn(
          "flex h-8 w-8 shrink-0 items-center justify-center rounded-lg",
          variant.iconClass,
        )}
      >
        <Icon className="h-4 w-4" />
      </span>

      <div className="min-w-0 flex-1 pt-0.5">
        <p className="text-sm font-medium text-foreground">{notification.title}</p>
        {notification.message && (
          <p className="mt-0.5 text-xs leading-relaxed text-muted">{notification.message}</p>
        )}
      </div>

      <button
        type="button"
        aria-label="Dismiss notification"
        onClick={() => onRemove(notification.id)}
        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted transition-colors hover:bg-white/10 hover:text-foreground"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

export function Notifications() {
  const { notifications = [], removeNotification } = useStore();

  if (notifications.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed right-3 top-3 z-[60] flex w-[calc(100%-1.5rem)] max-w-sm flex-col gap-2 sm:right-4 sm:top-4"
    >
      {notifications.map((notification) => (
        <div key={notification.id} className="pointer-events-auto">
          <Notification notification={notification} onRemove={removeNotification} />
        </div>
      ))}
    </div>
  );
}
