"use client";

import { useEffect, useSyncExternalStore } from "react";
import { STEP_COPY } from "@/lib/guest/onboard";
import { getGuestState, getServerGuestState, startGuest, subscribeGuest } from "@/lib/guest/session";

/** Gets the player ready the moment they arrive: no sign-in, no wallet, nothing to click. */
export function GuestGate() {
  const guest = useSyncExternalStore(subscribeGuest, getGuestState, getServerGuestState);

  useEffect(() => {
    startGuest();
  }, []);

  return (
    <section className="play__card" aria-live="polite">
      {guest.phase === "ready" ? (
        <>
          <h2 className="play__title">Your claw is ready</h2>
          <p className="play__text">Agent {guest.agentId.toString()} is waiting. The machines open here soon.</p>
        </>
      ) : guest.phase === "error" ? (
        <>
          <h2 className="play__title">Something went wrong</h2>
          <p className="play__text">{guest.message}</p>
          <button type="button" className="play__button" onClick={startGuest}>
            Try again
          </button>
        </>
      ) : (
        <>
          <h2 className="play__title">
            {guest.phase === "working" ? STEP_COPY[guest.step] : STEP_COPY.funds}
            <span className="play__dot" aria-hidden="true" />
          </h2>
          <p className="play__text">This only takes a moment.</p>
        </>
      )}
    </section>
  );
}
