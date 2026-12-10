import { useState } from "react";
import { routes } from "@/app/config/routes";

export default function useInviteLink(roomId: string) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    await navigator.clipboard.writeText(
      `${window.location.origin}${routes.room(roomId)}`,
    );
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  return { copied, copy };
}
