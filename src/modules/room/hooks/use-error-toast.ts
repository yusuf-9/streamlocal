import { useEffect, useRef } from "react";
import { toast } from "sonner";

const DISMISS_AFTER_MS = 5000;

export function useErrorToast(message: string, description = "") {
  const shown = useRef("");

  useEffect(() => {
    const text = message.trim();
    const detail = description.trim();
    const signature = detail ? `${text}\n${detail}` : text;
    if (!text) {
      shown.current = "";
      return;
    }
    if (signature === shown.current) return;
    const timer = window.setTimeout(() => {
      shown.current = signature;
      toast.error(text, {
        description: detail || undefined,
        duration: DISMISS_AFTER_MS,
      });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [message, description]);
}

export function useKeyedErrorToasts(
  items: readonly { key: string; message: string }[],
) {
  const seen = useRef(new Set<string>());

  useEffect(() => {
    const pending = items.flatMap((item) => {
      const text = item.message.trim();
      if (!text || seen.current.has(item.key)) return [];
      return [{ key: item.key, text }];
    });
    if (!pending.length) return;
    const timer = window.setTimeout(() => {
      for (const item of pending) {
        if (seen.current.has(item.key)) continue;
        seen.current.add(item.key);
        toast.error(item.text, { duration: DISMISS_AFTER_MS });
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [items]);
}
