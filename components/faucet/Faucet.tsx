"use client";

import { isAddress } from "ethers";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { GuestGate } from "@/components/GuestGate";
import { drip, readBalances, readTokens, type FaucetToken } from "@/lib/faucet/chain";
import { getGuestState, getServerGuestState, subscribeGuest } from "@/lib/guest/session";
import { browserRelayer } from "@/lib/match/browser";
import { browserAccount, ensureFunds, inTurn } from "@/lib/match/session";
import styles from "./faucet.module.css";

/** Fixed at build time, like the rest of the public configuration. */
const FAUCET = process.env.NEXT_PUBLIC_FAUCET_ADDRESS;

export function Faucet() {
  const guest = useSyncExternalStore(subscribeGuest, getGuestState, getServerGuestState);
  if (!FAUCET || !isAddress(FAUCET)) {
    return <p className={styles.card}>The faucet is not open yet. Please check back soon.</p>;
  }
  if (guest.phase !== "ready") return <GuestGate />;
  return <Taps faucet={FAUCET} />;
}

type Status = "idle" | "pouring" | "done" | "failed";

function Taps({ faucet }: { faucet: string }) {
  const [tokens, setTokens] = useState<FaucetToken[]>();
  // Undefined while loading, null when they could not be read.
  const [balances, setBalances] = useState<bigint[] | null>();
  const [status, setStatus] = useState<Status>("idle");
  const [other, setOther] = useState("");
  const [elsewhere, setElsewhere] = useState(false);

  const refresh = useCallback(async () => {
    const { config, provider, wallet } = browserAccount();
    try {
      const found = await readTokens(faucet, config.coin, provider);
      setTokens(found);
      const relayer = await browserRelayer(config.rpcUrl);
      setBalances(await readBalances(relayer, wallet, provider, found));
    } catch (error) {
      console.warn("tokens unavailable", error);
      setBalances(null);
    }
  }, [faucet]);

  useEffect(() => void refresh(), [refresh]);

  const target = elsewhere ? other.trim() : "";
  const badTarget = elsewhere && !isAddress(target);

  const pour = async () => {
    setStatus("pouring");
    try {
      const { signer, wallet } = browserAccount();
      await ensureFunds();
      await inTurn(() => drip(faucet, signer, elsewhere ? target : wallet.address));
      setStatus("done");
      if (!elsewhere) await refresh();
    } catch (error) {
      console.error("faucet failed", error);
      setStatus("failed");
    }
  };

  return (
    <section className={styles.card}>
      <p className={styles.lead}>
        Free confidential tokens on the Zama Protocol test network, to play and build with. They have no value.
      </p>
      <ul className={styles.tokens}>
        {(tokens ?? []).map((token, i) => (
          <li key={token.address}>
            <strong>{token.name}</strong>
            <span className={styles.gives}>+{token.gives.toLocaleString("en-US")}</span>
            <span className={styles.held}>
              {balances === undefined
                ? "…"
                : balances === null
                  ? "—"
                  : (balances[i] / token.unit).toLocaleString("en-US")}
            </span>
          </li>
        ))}
      </ul>
      <p className={styles.note}>Your balances are private: only you can see them. CLAW pours once a day.</p>

      <label className={styles.check}>
        <input type="checkbox" checked={elsewhere} onChange={(event) => setElsewhere(event.target.checked)} />
        Send to another account
      </label>
      {elsewhere && (
        <input
          className={styles.address}
          value={other}
          placeholder="Account address (0x…)"
          aria-label="Account address to send to"
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => setOther(event.target.value)}
        />
      )}

      <button
        type="button"
        className={styles.pour}
        disabled={status === "pouring" || badTarget}
        onClick={() => void pour()}
      >
        {status === "pouring" ? "Pouring…" : "Get test tokens"}
      </button>
      <p className={styles.note} role="status">
        {status === "done"
          ? elsewhere
            ? "Sent. They are in that account."
            : "They are yours."
          : status === "failed"
            ? "That did not go through. Please try again."
            : ""}
      </p>
    </section>
  );
}
