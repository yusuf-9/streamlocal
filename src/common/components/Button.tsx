import type { ComponentProps } from "react";
import { clsx } from "clsx";
import { twMerge } from "tailwind-merge";

// The native secondary variant of the shadcn/ui button is sufficient for the shell.
export default function Button({
  className,
  type = "button",
  ...props
}: ComponentProps<"button">) {
  return (
    <button
      type={type}
      className={twMerge(
        clsx(
          "inline-flex min-h-11 items-center justify-center gap-2 rounded-md px-4 py-2 text-sm font-semibold disabled:opacity-50",
          "shell-button",
          className,
        ),
      )}
      {...props}
    />
  );
}
