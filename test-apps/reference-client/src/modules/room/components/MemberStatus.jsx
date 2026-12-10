import useStore from "../../../store";
import { cn } from "../../../lib/cn";
import { Tooltip } from "../../../components/ui/Tooltip";
import { Avatar } from "../../../components/ui/Avatar";

const MAX_VISIBLE = 4;

export function MemberStatus({ className }) {
  const { members, user, conferenceState } = useStore();

  const activeUsers = members.filter((member) => member.joinedCall && member.connected);

  if (conferenceState.joinedConference && user?.id) {
    const selfIndex = activeUsers.findIndex((member) => member.id === user.id);
    if (selfIndex === -1) {
      activeUsers.push({ id: user.id, name: user.name });
    }
  }

  const total = activeUsers.length;
  if (total === 0) return null;

  const visible = activeUsers.slice(0, MAX_VISIBLE);
  const names = activeUsers.map((member) => member.name || "Guest").join(", ");
  const details = `${total} ${total === 1 ? "person" : "people"} in call`;

  return (
    <Tooltip label={`${details}: ${names}`} side="top">
      <div
        role="status"
        aria-label={details}
        className={cn("relative inline-flex items-center", className)}
      >
        <div className="flex -space-x-2">
          {visible.map((member) => (
            <Avatar key={member.id} name={member.name} size="sm" className="ring-2 ring-surface" />
          ))}
        </div>
        <span className="absolute -bottom-1 -right-1 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-accent px-1 text-[10px] font-semibold text-white ring-2 ring-surface">
          {total}
        </span>
      </div>
    </Tooltip>
  );
}
