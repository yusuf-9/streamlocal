import { useMemo, useRef, useState, type FormEvent } from "react";
import { useDependencies } from "@/app/contexts/dependency.context";
import { useNavigation } from "@/app/contexts/navigation.context";
import { routes } from "@/app/config/routes";
import { usePublicConfig } from "@/app/providers/public-config.context";
import type { Notice } from "@/common/models/notice";
import { errorMessage, isLocalHost } from "@/common/utils";
import TurnstileService from "../services/turnstile";

type Props = {
  onNotice: (notice: Notice) => void;
};

export default function useCreateRoom({ onNotice }: Props) {
  const { roomsApi } = useDependencies();
  const config = usePublicConfig();
  const { navigate } = useNavigation();
  const turnstile = useMemo(() => new TurnstileService(), []);
  const challengeContainer = useRef<HTMLDivElement>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  const requestChallenge = async (): Promise<string> => {
    const siteKey = config?.turnstileSiteKey;
    if (!siteKey) {
      if (isLocalHost()) return "local-development";
      throw new Error(
        "The security check is not configured yet. Please try again later.",
      );
    }

    const container = challengeContainer.current;
    if (!container) {
      throw new Error(
        "The security check could not be loaded. Please try again.",
      );
    }
    return turnstile.challenge(container, siteKey);
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    try {
      const token = await requestChallenge();
      const result = await roomsApi.createRoom(name, token);
      navigate(routes.room(result.roomId));
    } catch (error) {
      onNotice({ title: "Room not created", detail: errorMessage(error) });
      turnstile.reset();
      challengeContainer.current?.replaceChildren();
    } finally {
      setBusy(false);
    }
  };

  return { config, name, setName, busy, submit, challengeContainer };
}
