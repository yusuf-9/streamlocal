import { useState } from "react";
import { AlertCircle, ArrowRight, Hash, LogIn, Plus, User, Users } from "lucide-react";
import { Button } from "./ui/Button";
import { cn } from "../lib/cn";

const inputClasses =
  "w-full rounded-xl border border-border bg-canvas/60 py-3 pl-10 pr-3 text-sm text-foreground placeholder:text-muted/70 transition-colors focus:border-accent/60 focus:outline-none focus:ring-2 focus:ring-accent/25";

export function RoomForm({ onSubmit }) {
  const [mode, setMode] = useState(() => localStorage.getItem("roomForm_mode") || "create");
  const [formData, setFormData] = useState(() => ({
    roomName: localStorage.getItem("roomForm_roomName") || "",
    roomId: localStorage.getItem("roomForm_roomId") || "",
    userName: localStorage.getItem("roomForm_userName") || "",
    roomType: localStorage.getItem("roomForm_roomType") || "group",
  }));

  const [errors, setErrors] = useState({
    roomName: "",
    roomId: "",
    userName: "",
  });

  const handleSubmit = (e) => {
    e.preventDefault();

    const newErrors = {
      roomName: "",
      roomId: "",
      userName: "",
    };

    if (mode === "create" && !formData.roomName.trim()) {
      newErrors.roomName = "Room name is required";
    }

    if (mode === "join" && !formData.roomId.trim()) {
      newErrors.roomId = "Room ID is required";
    }

    if (!formData.userName.trim()) {
      newErrors.userName = "Your name is required";
    }

    setErrors(newErrors);

    const hasErrors = Object.values(newErrors).some((error) => error !== "");
    if (!hasErrors) {
      onSubmit({
        roomName: mode === "create" ? formData.roomName.trim() : undefined,
        roomId: mode === "join" ? formData.roomId.trim() : undefined,
        userName: formData.userName.trim(),
        roomType: mode === "create" ? formData.roomType : undefined,
        mode,
      });
    }
  };

  const handleChange = (e) => {
    const { name, value } = e.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
    localStorage.setItem(`roomForm_${name}`, value);
    if (errors[name]) {
      setErrors((prev) => ({ ...prev, [name]: "" }));
    }
  };

  const selectMode = (nextMode) => {
    setMode(nextMode);
    localStorage.setItem("roomForm_mode", nextMode);
    setErrors({ roomName: "", roomId: "", userName: "" });
  };

  const toggleRoomType = () => {
    const nextType = formData.roomType === "one_to_one" ? "group" : "one_to_one";
    setFormData((prev) => ({ ...prev, roomType: nextType }));
    localStorage.setItem("roomForm_roomType", nextType);
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      <div className="grid grid-cols-2 gap-1 rounded-2xl border border-border bg-canvas/50 p-1">
        <button
          type="button"
          onClick={() => selectMode("create")}
          aria-pressed={mode === "create"}
          className={cn(
            "inline-flex items-center justify-center gap-2 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors",
            mode === "create"
              ? "bg-surface-raised text-foreground shadow-sm ring-1 ring-white/10"
              : "text-muted hover:text-foreground",
          )}
        >
          <Plus className="h-4 w-4" />
          New room
        </button>
        <button
          type="button"
          onClick={() => selectMode("join")}
          aria-pressed={mode === "join"}
          className={cn(
            "inline-flex items-center justify-center gap-2 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors",
            mode === "join"
              ? "bg-surface-raised text-foreground shadow-sm ring-1 ring-white/10"
              : "text-muted hover:text-foreground",
          )}
        >
          <LogIn className="h-4 w-4" />
          Join room
        </button>
      </div>

      {mode === "create" ? (
        <div className="space-y-1.5">
          <label htmlFor="roomName" className="block text-sm font-medium text-muted-strong">
            Room name
          </label>
          <div className="relative">
            <Hash className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
            <input
              type="text"
              id="roomName"
              name="roomName"
              value={formData.roomName}
              onChange={handleChange}
              className={cn(inputClasses, errors.roomName && "border-danger/60")}
              placeholder="Design sync"
              autoComplete="off"
            />
          </div>
          {errors.roomName && <FieldError>{errors.roomName}</FieldError>}
        </div>
      ) : (
        <div className="space-y-1.5">
          <label htmlFor="roomId" className="block text-sm font-medium text-muted-strong">
            Room ID
          </label>
          <div className="relative">
            <Hash className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
            <input
              type="text"
              id="roomId"
              name="roomId"
              value={formData.roomId}
              onChange={handleChange}
              className={cn(inputClasses, errors.roomId && "border-danger/60")}
              placeholder="Paste the room ID"
              autoComplete="off"
              spellCheck={false}
            />
          </div>
          {errors.roomId && <FieldError>{errors.roomId}</FieldError>}
        </div>
      )}

      {mode === "create" && (
        <div className="flex items-center justify-between gap-4 rounded-xl border border-border bg-canvas/40 px-3.5 py-3">
          <div className="flex items-start gap-2.5">
            <Users className="mt-0.5 h-4 w-4 shrink-0 text-muted" />
            <div>
              <p className="text-sm font-medium text-foreground">One-to-one room</p>
              <p className="text-xs text-muted">Limit the room to 2 participants</p>
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={formData.roomType === "one_to_one"}
            aria-label="One-to-one room"
            onClick={toggleRoomType}
            className={cn(
              "relative h-6 w-11 shrink-0 rounded-full transition-colors",
              formData.roomType === "one_to_one" ? "bg-accent" : "bg-surface-hover",
            )}
          >
            <span
              className={cn(
                "absolute top-1 h-4 w-4 rounded-full bg-white shadow transition-transform",
                formData.roomType === "one_to_one" ? "translate-x-6" : "translate-x-1",
              )}
            />
          </button>
        </div>
      )}

      <div className="space-y-1.5">
        <label htmlFor="userName" className="block text-sm font-medium text-muted-strong">
          Your name
        </label>
        <div className="relative">
          <User className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
          <input
            type="text"
            id="userName"
            name="userName"
            value={formData.userName}
            onChange={handleChange}
            className={cn(inputClasses, errors.userName && "border-danger/60")}
            placeholder="How others will see you"
            autoComplete="name"
          />
        </div>
        {errors.userName && <FieldError>{errors.userName}</FieldError>}
      </div>

      <Button type="submit" size="lg" className="w-full">
        {mode === "create" ? "Create and join" : "Join room"}
        <ArrowRight className="h-4 w-4" />
      </Button>
    </form>
  );
}

function FieldError({ children }) {
  return (
    <p className="flex items-center gap-1.5 text-xs text-danger">
      <AlertCircle className="h-3.5 w-3.5" />
      {children}
    </p>
  );
}
