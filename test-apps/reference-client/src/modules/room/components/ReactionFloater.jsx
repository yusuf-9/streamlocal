import { useEffect, useMemo } from "react";
import useStore from "../../../store";
import { Avatar } from "../../../components/ui/Avatar";

function randomReactionStyle() {
  const dir = Math.random() > 0.5 ? 1 : -1;
  const rand = (min, max) => min + Math.random() * (max - min);

  return {
    "--reaction-duration": `${rand(2.2, 3.2).toFixed(2)}s`,
    "--reaction-rise": `${Math.round(rand(220, 340))}px`,
    "--reaction-sway": `${Math.round(rand(18, 40) * dir)}px`,
    "--reaction-rot": `${Math.round(rand(8, 18) * dir)}deg`,
  };
}

function ReactionFloat({ reaction, onRemove }) {
  const { members } = useStore();
  const style = useMemo(() => randomReactionStyle(), []);

  useEffect(() => {
    const duration = parseFloat(style["--reaction-duration"]) * 1000;
    const timer = window.setTimeout(() => {
      onRemove(reaction.id);
    }, duration);
    return () => window.clearTimeout(timer);
  }, [reaction.id, onRemove, style]);

  const member = members.find((m) => m.id === reaction.userId);

  return (
    <div
      className="pointer-events-none absolute bottom-[64px] left-1/2 z-30 animate-reaction-float"
      style={{ left: "50%", marginLeft: "-2rem", ...style }}
    >
      <div className="flex items-center gap-1.5">
        <Avatar
          name={member?.name || "Guest"}
          size="sm"
          className="ring-2 ring-surface shadow-md"
        />
        <span className="text-2xl leading-none drop-shadow-lg">{reaction.emoji}</span>
      </div>
    </div>
  );
}

export default function ReactionFloater() {
  const { reactions, removeReaction } = useStore();

  if (reactions.length === 0) return null;

  return (
    <>
      {reactions.map((reaction) => (
        <ReactionFloat key={reaction.id} reaction={reaction} onRemove={removeReaction} />
      ))}
    </>
  );
}
