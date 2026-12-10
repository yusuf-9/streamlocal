import useStore from "../../../store";
import { Drawer } from "../../../components/ui/Drawer";
import { ChatMessages } from "./chat-messages";

export function ChatDrawer({ open, onClose }) {
  const { messages } = useStore();

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title="In-call messages"
      subtitle={`${messages.length} ${messages.length === 1 ? "message" : "messages"}`}
    >
      <ChatMessages />
    </Drawer>
  );
}
