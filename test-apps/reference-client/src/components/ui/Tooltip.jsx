import { cn } from "../../lib/cn";

const sideClasses = {
  top: "bottom-[calc(100%+10px)] left-1/2 -translate-x-1/2",
  bottom: "top-[calc(100%+10px)] left-1/2 -translate-x-1/2",
  left: "right-[calc(100%+10px)] top-1/2 -translate-y-1/2",
  right: "left-[calc(100%+10px)] top-1/2 -translate-y-1/2",
};

export function Tooltip({ label, side = "top", children, className }) {
  if (!label) return children;

  return (
    <span className={cn("group/tooltip relative inline-flex", className)}>
      {children}
      <span
        role="tooltip"
        className={cn(
          "pointer-events-none absolute z-50 whitespace-nowrap rounded-md bg-[#202124] px-2.5 py-1 text-xs font-medium text-foreground opacity-0 shadow-elevated ring-1 ring-white/10 transition-opacity duration-150 group-hover/tooltip:opacity-100 group-focus-within/tooltip:opacity-100",
          sideClasses[side],
        )}
      >
        {label}
      </span>
    </span>
  );
}
