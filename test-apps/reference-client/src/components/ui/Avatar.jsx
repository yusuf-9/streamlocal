import { cn } from "../../lib/cn";

const palette = [
  "bg-[#5f6368]",
  "bg-[#1a73e8]",
  "bg-[#188038]",
  "bg-[#d93025]",
  "bg-[#a142f4]",
  "bg-[#e37400]",
  "bg-[#12b5cb]",
  "bg-[#c5221f]",
];

const sizes = {
  xs: "h-6 w-6 text-[10px]",
  sm: "h-8 w-8 text-xs",
  md: "h-9 w-9 text-sm",
  lg: "h-12 w-12 text-base",
  xl: "h-16 w-16 text-xl",
};

function initials(name = "") {
  const parts = name.trim().split(/\s+/).filter(Boolean).slice(0, 2);

  if (parts.length === 0) return "?";
  return parts.map((part) => part[0]?.toUpperCase()).join("");
}

function colorFor(name = "") {
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) {
    hash = (hash * 31 + name.charCodeAt(i)) % 9973;
  }
  return palette[hash % palette.length];
}

export function Avatar({ name, size = "md", className, title }) {
  return (
    <span
      title={title ?? name}
      className={cn(
        "inline-flex shrink-0 select-none items-center justify-center rounded-full font-semibold text-white ring-1 ring-white/10",
        colorFor(name),
        sizes[size],
        className,
      )}
    >
      {initials(name)}
    </span>
  );
}
