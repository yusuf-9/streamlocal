import { useState } from "react";
import { Check, Copy, Link2 } from "lucide-react";
import useStore from "../../../store";
import { IconButton } from "../../../components/ui/IconButton";
import { Tooltip } from "../../../components/ui/Tooltip";

export function RoomInfo() {
  const { room, addNotification } = useStore();
  const [copied, setCopied] = useState(null);

  if (!room) return null;

  const shareUrl = `${window.location.origin}${import.meta.env.BASE_URL}?room_id=${room.id}`;

  const copyText = async (value, label) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(label);
      addNotification({
        type: "success",
        title: "Copied",
        message:
          label === "code" ? "Room code copied to clipboard" : "Invite link copied to clipboard",
        timestamp: Date.now(),
      });
      window.setTimeout(() => setCopied(null), 1600);
    } catch {
      addNotification({
        type: "warning",
        title: "Copy failed",
        message: "Your browser blocked clipboard access",
        timestamp: Date.now(),
      });
    }
  };

  return (
    <div className="flex min-w-0 items-center gap-1 rounded-lg border border-white/10 bg-canvas/60 py-1 pl-2.5 pr-1">
      <span className="hidden text-[10px] font-medium uppercase tracking-wide text-muted md:inline">
        Meeting
      </span>
      <code className="max-w-[6rem] truncate text-xs font-semibold text-accent md:max-w-[10rem]">
        {room.id}
      </code>

      <Tooltip label={copied === "code" ? "Copied" : "Copy room ID"}>
        <IconButton
          size="sm"
          tone="ghost"
          label="Copy room ID"
          className="h-7 w-7 [&_svg]:h-3.5 [&_svg]:w-3.5"
          onClick={() => copyText(room.id, "code")}
        >
          {copied === "code" ? <Check className="text-success" /> : <Copy />}
        </IconButton>
      </Tooltip>

      <Tooltip label={copied === "link" ? "Copied" : "Copy room link"}>
        <IconButton
          size="sm"
          tone="ghost"
          label="Copy room link"
          className="h-7 w-7 [&_svg]:h-3.5 [&_svg]:w-3.5"
          onClick={() => copyText(shareUrl, "link")}
        >
          {copied === "link" ? <Check className="text-success" /> : <Link2 />}
        </IconButton>
      </Tooltip>
    </div>
  );
}
