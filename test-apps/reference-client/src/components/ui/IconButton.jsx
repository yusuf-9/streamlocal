import { cn } from "../../lib/cn";

const tones = {
  default:
    "border border-white/10 bg-surface-raised text-foreground hover:border-white/20 hover:bg-surface-hover",
  ghost: "text-muted-strong hover:bg-surface-hover hover:text-foreground",
  muted: "border border-danger/20 bg-danger-soft text-danger hover:bg-danger/20",
  active: "border border-accent/40 bg-accent text-canvas hover:bg-accent-strong",
  warning: "border border-warning-strong/40 bg-warning-strong text-[#201a00] hover:bg-warning",
  danger: "border border-danger-strong/40 bg-danger-strong text-white hover:bg-danger-strong/90",
};

const sizes = {
  sm: "h-9 w-9 [&_svg]:h-4 [&_svg]:w-4",
  md: "h-11 w-11 [&_svg]:h-5 [&_svg]:w-5",
  lg: "h-12 w-12 [&_svg]:h-5 [&_svg]:w-5",
  bar: "h-10 w-10 [&_svg]:h-4 [&_svg]:w-4 sm:h-12 sm:w-12 sm:[&_svg]:h-5 sm:[&_svg]:w-5",
};

export function IconButton({ tone = "default", size = "md", className, label, ...props }) {
  return (
    <button
      type="button"
      aria-label={label}
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-full transition-all duration-150 disabled:cursor-not-allowed disabled:opacity-40",
        tones[tone],
        sizes[size],
        className,
      )}
      {...props}
    />
  );
}
