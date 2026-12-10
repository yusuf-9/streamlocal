import { cn } from "../../lib/cn";

const variants = {
  primary:
    "bg-accent text-canvas hover:bg-accent-strong active:bg-accent shadow-sm disabled:bg-accent/40 disabled:text-canvas/60",
  secondary:
    "bg-surface-raised text-foreground border border-border hover:border-border-strong hover:bg-surface-hover disabled:opacity-50",
  ghost: "text-muted-strong hover:bg-surface-hover hover:text-foreground disabled:opacity-50",
  danger:
    "bg-danger-strong text-white hover:bg-danger-strong/90 active:bg-danger-strong disabled:opacity-50",
};

const sizes = {
  sm: "h-9 px-3 text-sm",
  md: "h-11 px-4 text-sm",
  lg: "h-12 px-5 text-base",
};

export function Button({ variant = "primary", size = "md", className, type = "button", ...props }) {
  return (
    <button
      type={type}
      className={cn(
        "inline-flex items-center justify-center gap-2 rounded-xl font-medium transition-colors duration-150 disabled:cursor-not-allowed",
        variants[variant],
        sizes[size],
        className,
      )}
      {...props}
    />
  );
}
