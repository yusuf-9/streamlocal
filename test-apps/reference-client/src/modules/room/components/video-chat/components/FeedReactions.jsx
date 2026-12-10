import { useEffect, useState } from "react";
import useStore from "../../../../../store";

function FeedReaction({ reaction, onRemove }) {
  const [rxOffset, setRxOffset] = useState(0);

  useEffect(() => {
    setRxOffset(Math.random() * 60 + 20);
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      onRemove(reaction.id);
    }, 2800);

    return () => window.clearTimeout(timer);
  }, [reaction.id, onRemove]);

  return (
    <div
      className="pointer-events-none absolute bottom-16 z-20 animate-reaction-float animate-reaction-pop text-4xl md:text-5xl"
      style={{ left: `calc(${rxOffset}% - 0.5em)` }}
    >
      {reaction.emoji}
    </div>
  );
}

function FeedReactions({ feedId }) {
  const { reactions, removeReaction } = useStore();
  const feedReactions = reactions.filter((reaction) => reaction.feedId === feedId);

  if (feedReactions.length === 0) return null;

  return (
    <>
      {feedReactions.map((reaction) => (
        <FeedReaction key={reaction.id} reaction={reaction} onRemove={removeReaction} />
      ))}
    </>
  );
}

export default FeedReactions;
