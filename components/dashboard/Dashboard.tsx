"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { GuestGate } from "@/components/GuestGate";
import { PERSONALITIES, PERSONALITY_COPY } from "@/lib/agent/policy";
import { loadProfile, saveProfile, type Profile } from "@/lib/agent/profile";
import {
  getAutoplayState,
  getServerAutoplayState,
  startAutoplay,
  stopAutoplay,
  subscribeAutoplay,
} from "@/lib/agent/session";
import { ART } from "@/lib/art";
import { readChainConfig } from "@/lib/chain/config";
import { readBalance, readMatches } from "@/lib/dashboard/chain";
import { journalMatches, mergeMatches } from "@/lib/dashboard/journal";
import { summarize, type Record as Standing } from "@/lib/dashboard/record";
import { BEARS, TIER_NAMES } from "@/lib/game/rules";
import { createProvider } from "@/lib/guest/chain";
import { restoreFromCode, toSaveCode } from "@/lib/guest/saveCode";
import { getGuestState, getServerGuestState, subscribeGuest } from "@/lib/guest/session";
import { browserStore } from "@/lib/guest/storage";
import { loadOrCreateGuest } from "@/lib/guest/wallet";
import { browserRelayer } from "@/lib/match/browser";
import { COIN_UNIT, WAGERS } from "@/lib/match/live";
import styles from "./dashboard.module.css";

const PORTRAIT = { aggressive: 2, tactical: 1, cautious: 0, chaotic: 1 } as const;

export function Dashboard() {
  const guest = useSyncExternalStore(subscribeGuest, getGuestState, getServerGuestState);
  if (guest.phase !== "ready") return <GuestGate />;
  return <Ready agentId={guest.agentId} />;
}

function Ready({ agentId }: { agentId: bigint }) {
  const auto = useSyncExternalStore(subscribeAutoplay, getAutoplayState, getServerAutoplayState);
  // Undefined while loading, null when it could not be read.
  const [balance, setBalance] = useState<bigint | null>();
  const [standing, setStanding] = useState<Standing>();

  const refresh = useCallback(async () => {
    const config = readChainConfig();
    const provider = createProvider(config);
    const { wallet } = loadOrCreateGuest(browserStore());
    await Promise.all([
      readMatches(provider, config, agentId)
        .catch((error) => {
          console.warn("older matches unavailable", error);
          return [];
        })
        .then((matches) => setStanding(summarize(mergeMatches(matches, journalMatches(browserStore(), agentId)), agentId))),
      browserRelayer(config.rpcUrl)
        .then((relayer) => readBalance(relayer, wallet, provider, config.coin))
        .then(setBalance)
        .catch((error) => {
          console.warn("balance unavailable", error);
          setBalance(null);
        }),
    ]);
  }, [agentId]);

  // On arrival, and again after each match the agent finishes.
  useEffect(() => {
    void refresh();
  }, [refresh, auto.matches]);

  return (
    <div className={styles.board}>
      <section className={`${styles.card} ${styles.coins}`}>
        <h2>Your CLAW</h2>
        <p className={styles.big}>
          {balance === undefined ? "…" : balance === null ? "—" : (balance / COIN_UNIT).toLocaleString("en-US")}
        </p>
        <p className={styles.note}>
          {balance === null ? "Could not be read just now." : "Private: only you can see this number."}
        </p>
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
                <dd>{value ?? "…"}</dd>
              </div>
            ))}
        </dl>
        <button type="button" className={styles.quiet} onClick={() => void refresh()}>
          Refresh
        </button>
      </section>

      <AgentCard agentId={agentId} />

      <section className={`${styles.card} ${styles.shelf}`}>
        <h2>Your bears</h2>
        <ul>
          {BEARS.map((bear) => {
            const count = standing?.bears[bear.slot] ?? 0;
            return (
              <li key={bear.slot} data-won={count > 0}>
                <span className={styles.alcove}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- a small local cut-out */}
                  <img src={ART.bears[bear.tier]} alt="" />
                </span>
                <strong>{TIER_NAMES[bear.tier]}</strong>
                <span>
                  Bear {bear.slot} · {count > 0 ? `won ${count}×` : "not yet"}
                </span>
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
  const auto = useSyncExternalStore(subscribeAutoplay, getAutoplayState, getServerAutoplayState);
  const [wager, setWager] = useState<number>(WAGERS[0]);
  const [limit, setLimit] = useState(50);

  return (
    <section className={`${styles.card} ${styles.autoplay}`}>
      <h2>Autoplay</h2>
      <p className={styles.note}>
        Your agent plays the Wager machine by itself, in its own style, and stops at your limit. For now it plays while
        ClawFi is open in this tab.
      </p>
      <div className={styles.controls}>
        <label>
          Each match
          <select value={wager} disabled={auto.running} onChange={(e) => setWager(Number(e.target.value))}>
            {WAGERS.map((option) => (
              <option key={option} value={option}>
                {option} CLAW
              </option>
            ))}
          </select>
        </label>
        <label>
          Spend at most
          <input
            type="number"
            min={wager}
            step={5}
            value={limit}
            disabled={auto.running}
            onChange={(e) => setLimit(Math.max(0, Math.floor(Number(e.target.value) || 0)))}
          />
        </label>
        <button
          type="button"
          role="switch"
          aria-checked={auto.running}
          className={styles.switch}
          disabled={!auto.running && limit < wager}
          onClick={() => (auto.running ? stopAutoplay() : startAutoplay(agentId, { wager, limit }))}
        >
          {auto.running ? "On: switch off" : "Off: switch on"}
        </button>
      </div>
      {(auto.running || auto.note) && (
        <p className={styles.note} role="status">
          {auto.matches} played, {auto.wins} won, {auto.used} CLAW put on the table. {auto.note}
        </p>
      )}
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
