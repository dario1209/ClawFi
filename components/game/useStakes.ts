import { useCallback, useEffect, useState } from "react";
import type { StakeChoice, Stakes } from "@/lib/game/source";

/** The token a player has chosen to wager, and how much of it they hold. */
export function useStakes(stakes: Stakes | undefined, aiming: boolean) {
  const [choices, setChoices] = useState<StakeChoice[]>();
  const [token, setToken] = useState(0);
  const [read, setRead] = useState<{ token: number; held: number } | null>(null);
  const [toppingUp, setToppingUp] = useState(false);

  useEffect(() => {
    // Without the list the machine still plays in CLAW.
    stakes?.list().then(setChoices, (error) => console.warn("tokens unavailable", error));
  }, [stakes]);

  // Read again on coming back from a match, since the balance has moved.
  const refresh = useCallback(() => {
    stakes?.balance(token).then(
      (held) => setRead({ token, held }),
      (error) => console.warn("balance unavailable", error),
    );
  }, [stakes, token]);

  useEffect(() => {
    if (aiming) refresh();
  }, [aiming, refresh]);

  const topUp = stakes?.topUp
    ? () => {
        setToppingUp(true);
        stakes
          .topUp?.()
          .then(refresh, (error) => console.warn("could not get test tokens", error))
          .finally(() => setToppingUp(false));
      }
    : undefined;

  return {
    choices,
    token,
    setToken,
    /** Null until the chosen token's balance is known. */
    held: read?.token === token ? read.held : null,
    topUp,
    toppingUp,
  };
}
