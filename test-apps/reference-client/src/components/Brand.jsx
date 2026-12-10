import { Video } from "lucide-react";
import { cn } from "../lib/cn";

const sizes = {
  sm: { mark: "h-8 w-8 rounded-lg", icon: "h-4 w-4", name: "text-base" },
  md: { mark: "h-10 w-10 rounded-xl", icon: "h-5 w-5", name: "text-lg" },
  lg: { mark: "h-12 w-12 rounded-2xl", icon: "h-6 w-6", name: "text-xl" },
};

export function Brand({ size = "md", showName = true, className }) {
  const scale = sizes[size];

  return (
    <div className={cn("inline-flex items-center gap-2.5", className)}>
      <span
        className={cn(
          "inline-flex items-center justify-center bg-accent text-canvas shadow-sm",
          scale.mark,
        )}
      >
        <Video className={scale.icon} strokeWidth={2.4} />
      </span>
      {showName && (
        <span className={cn("font-semibold tracking-tight text-foreground", scale.name)}>
          Meetrix
        </span>
      )}
    </div>
  );
}
