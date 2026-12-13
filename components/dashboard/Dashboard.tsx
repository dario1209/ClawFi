"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { GuestGate } from "@/components/GuestGate";
import { PERSONALITIES, PERSONALITY_COPY } from "@/lib/agent/policy";
import { loadProfile, saveProfile, type Profile } from "@/lib/agent/profile";
import { readAutoplay, startAutoplay, stopAutoplay, type AutoplayStatus } from "@/lib/agent/settings";
import { ART } from "@/lib/art";
import { arenaReader, prizeTokenOf, readBalance, readStanding } from "@/lib/dashboard/chain";
import type { Standing } from "@/lib/dashboard/record";
import { TIER_NAMES, type Tier } from "@/lib/game/rules";
import { restoreFromCode, toSaveCode } from "@/lib/guest/saveCode";
import { getGuestState, getServerGuestState, subscribeGuest } from "@/lib/guest/session";
import { browserStore } from "@/lib/guest/storage";
import { loadOrCreateGuest } from "@/lib/guest/wallet";
import { browserRelayer } from "@/lib/match/browser";
import { TOKEN_UNIT, wagerOptions } from "@/lib/match/tokens";
import { browserAccount, browserLiveSource } from "@/lib/match/session";
import styles from "./dashboard.module.css";

/** Autoplay wagers CLAW only. */
const CLAW_WAGERS = wagerOptions("CLAW");
const PORTRAIT = { aggressive: 2, tactical: 1, cautious: 0, chaotic: 1 } as const;

export function Dashboard() {
  const guest = useSyncExternalStore(subscribeGuest, getGuestState, getServerGuestState);
  if (guest.phase !== "ready") return <GuestGate />;
  return <Ready agentId={guest.agentId} />;
}

const TIERS: Tier[] = [0, 1, 2];
const RESULT = { won: "Won", lost: "Lost", draw: "Draw" } as const;

const coins = (value: bigint | null | undefined) =>
  value === undefined ? "…" : value === null ? "—" : (value / TOKEN_UNIT).toLocaleString("en-US");

function Ready({ agentId }: { agentId: bigint }) {
  // Undefined while loading, null when it could not be read.
  const [balance, setBalance] = useState<bigint | null>();
  const [prizes, setPrizes] = useState<bigint | null>();
  const [standing, setStanding] = useState<Standing | null>();

  const refresh = useCallback(async () => {
    const { config, provider, wallet } = browserAccount();
    const arena = arenaReader(config.arena, provider);
    const unreadable = (what: string) => (error: unknown) => {
      console.warn(`${what} unavailable`, error);
      return null;
    };
    const relayer = browserRelayer(config.rpcUrl);
    await Promise.all([
      readStanding(arena, agentId).catch(unreadable("record")).then(setStanding),
      relayer
        .then((r) => readBalance(r, wallet, provider, config.coin))
        .catch(unreadable("balance"))
        .then(setBalance),
      Promise.all([relayer, prizeTokenOf(arena)])
        .then(([r, token]) => readBalance(r, wallet, provider, token))
        .catch(unreadable("prizes"))
        .then(setPrizes),
    ]);
  }, [agentId]);

  useEffect(() => {
    // Anything left unfinished by an earlier visit is paid out or refunded before the numbers are read.
    void browserLiveSource(agentId, 0)
      .tidy?.()
      .catch((error) => console.warn("could not finish older matches", error))
      .finally(() => void refresh());
  }, [agentId, refresh]);

  return (
    <div className={styles.board}>
      <section className={`${styles.card} ${styles.coins}`}>
        <h2>Your CLAW</h2>
        <p className={styles.big}>{coins(balance)}</p>
        <p className={styles.note}>
          {balance === null ? "Could not be read just now." : "Private: only you can see this number."}
        </p>
        {prizes ? <p className={styles.note}>Plus {coins(prizes)} prize shares from the Sponsored machine.</p> : null}
      </section>

      <section className={`${styles.card} ${styles.record}`}>
        <h2>Match record</h2>
        <dl>
          {(
            [
              ["Played", standing?.played],
              ["Won", standing?.wins],
              ["Lost", standing?.losses],
              ["Draws", standing?.draws],
            ] as const
          ).map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value ?? (standing === null ? "—" : "…")}</dd>
            </div>
          ))}
        </dl>
        {standing && standing.recent.length > 0 && (
          <ul className={styles.recent}>
            {standing.recent.map((match) => (
              <li key={match.matchId.toString()} data-result={match.result}>
                <strong>{RESULT[match.result]}</strong>
                <span>{match.tier === null ? "no bear" : `${TIER_NAMES[match.tier]} bear`}</span>
              </li>
            ))}
          </ul>
        )}
        <button type="button" className={styles.quiet} onClick={() => void refresh()}>
          Refresh
        </button>
      </section>

      <AgentCard agentId={agentId} />

      <section className={`${styles.card} ${styles.shelf}`}>
        <h2>Your bears</h2>
        <ul>
          {TIERS.map((tier) => {
            const count = standing?.bears[tier] ?? 0;
            return (
              <li key={tier} data-won={count > 0}>
                <span className={styles.alcove}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- a small local cut-out */}
                  <img src={ART.bears[tier]} alt="" />
                </span>
                <strong>{TIER_NAMES[tier]}</strong>
                <span>{count > 0 ? `won ${count}×` : "not yet"}</span>
              </li>
            );
          })}
        </ul>
        {standing?.wins === 0 && (
          <p className={styles.note}>
            Your shelf is waiting. <Link href="/play/wager">Win your first bear.</Link>
          </p>
        )}
      </section>

      <Autoplay agentId={agentId} />
      <SaveCode />
    </div>
  );
}

function AgentCard({ agentId }: { agentId: bigint }) {
  const [profile, setProfile] = useState<Profile>(() => loadProfile(browserStore()));
  const change = (next: Profile) => {
    setProfile(next);
    saveProfile(browserStore(), next);
  };

  return (
    <section className={`${styles.card} ${styles.agent}`}>
      <h2>Your agent</h2>
      <div className={styles.portrait}>
        {/* eslint-disable-next-line @next/next/no-img-element -- a small local cut-out */}
        <img src={ART.bears[PORTRAIT[profile.personality]]} alt="" />
        <div>
          <input
            value={profile.name}
            maxLength={24}
            placeholder={`Agent ${agentId}`}
            aria-label="Agent name"
            onChange={(event) => change({ ...profile, name: event.target.value })}
          />
          <p className={styles.note}>{PERSONALITY_COPY[profile.personality].line}</p>
        </div>
      </div>
      <div className={styles.chips} role="group" aria-label="Personality">
        {PERSONALITIES.map((personality) => (
          <button
            key={personality}
            type="button"
            aria-pressed={profile.personality === personality}
            onClick={() => change({ ...profile, personality })}
          >
            {PERSONALITY_COPY[personality].title}
          </button>
        ))}
      </div>
    </section>
  );
}

function Autoplay({ agentId }: { agentId: bigint }) {
  // Undefined while loading, null when it could not be read.
  const [status, setStatus] = useState<AutoplayStatus | null>();
  const [wager, setWager] = useState<number>(CLAW_WAGERS[0]);
  const [limit, setLimit] = useState(50);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const read = useCallback(
    () =>
      readAutoplay(agentId)
        .then(setStatus)
        .catch((error) => {
          console.warn("autoplay unavailable", error);
          setStatus(null);
        }),
    [agentId],
  );
  useEffect(() => void read(), [read]);

  const change = async (work: () => Promise<void>) => {
    setBusy(true);
    setFailed(false);
    try {
      await work();
      await read();
    } catch (error) {
      console.error("autoplay change failed", error);
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  const on = status?.on === true;
  return (
    <section className={`${styles.card} ${styles.autoplay}`}>
      <h2>Autoplay</h2>
      <p className={styles.note}>
        Your agent keeps playing the Wager machine while you are away, in its own style, at most one match every few
        minutes. It can never wager more than the total you set, and you can switch it off at any time.
      </p>
      <div className={styles.controls}>
        <label>
          Each match
          <select value={wager} disabled={on || busy} onChange={(e) => setWager(Number(e.target.value))}>
            {CLAW_WAGERS.map((option) => (
              <option key={option} value={option}>
                {option} CLAW
              </option>
            ))}
          </select>
        </label>
        <label>
          Wager at most
          <input
            type="number"
            min={wager}
            step={5}
            value={limit}
            disabled={on || busy}
            onChange={(e) => setLimit(Math.max(0, Math.floor(Number(e.target.value) || 0)))}
          />
        </label>
        <button
          type="button"
          role="switch"
          aria-checked={on}
          className={styles.switch}
          disabled={status === undefined || busy || (!on && limit < wager)}
          onClick={() =>
            void change(() =>
              on
                ? stopAutoplay(agentId)
                : startAutoplay(agentId, { wager, limit, personality: loadProfile(browserStore()).personality }),
            )
          }
        >
          {busy ? "One moment…" : on ? "On: switch off" : "Off: switch on"}
        </button>
      </div>
      <p className={styles.note} role="status">
        {failed
          ? "That did not go through. Please try again."
          : status?.on
            ? `${status.left.toLocaleString("en-US")} CLAW left to wager. Stays on until ${status.until.toLocaleDateString("en-US", { month: "long", day: "numeric" })}.`
            : status === null
              ? "Could not be read just now."
              : ""}
      </p>
    </section>
  );
}

function SaveCode() {
  const [code, setCode] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [entry, setEntry] = useState("");
  const [wrong, setWrong] = useState(false);

  return (
    <section className={`${styles.card} ${styles.save}`}>
      <h2>Save code</h2>
      <p className={styles.note}>
        No sign-in needed. This private code brings your bears and CLAW to another device. Anyone who has it can play as
        you, so keep it to yourself.
      </p>
      {code ? (
        <>
          <code>{code}</code>
          <div className={styles.row}>
            <button
              type="button"
              className={styles.quiet}
              onClick={() => void navigator.clipboard.writeText(code).then(() => setCopied(true))}
            >
              {copied ? "Copied" : "Copy"}
            </button>
            <button type="button" className={styles.quiet} onClick={() => setCode(null)}>
              Hide
            </button>
          </div>
        </>
      ) : (
        <button
          type="button"
          className={styles.quiet}
          onClick={() => setCode(toSaveCode(loadOrCreateGuest(browserStore()).wallet.privateKey))}
        >
          Show my save code
        </button>
      )}
      <form
        className={styles.row}
        onSubmit={(event) => {
          event.preventDefault();
          if (!restoreFromCode(browserStore(), entry)) return setWrong(true);
          window.location.reload();
        }}
      >
        <input
          value={entry}
          placeholder="Paste a save code"
          aria-label="Save code to restore"
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => {
            setEntry(event.target.value);
            setWrong(false);
          }}
        />
        <button type="submit" className={styles.quiet} disabled={!entry.trim()}>
          Restore
        </button>
      </form>
      {wrong && (
        <p className={styles.note} role="alert">
          That code is not complete or has a typo.
        </p>
      )}
    </section>
  );
}
