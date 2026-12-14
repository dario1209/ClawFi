import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import docsWorld from "../../public/images/docs-world.webp";
import { Showpiece } from "@/components/machine/Showpiece";
import { SiteHeader } from "@/components/site/SiteHeader";
import { WarmUp } from "@/components/site/WarmUp";
import { PERSONALITIES, PERSONALITY_COPY } from "@/lib/agent/policy";
import { ART } from "@/lib/art";
import { BEARS, grabChance, TIER_NAMES, type Tier } from "@/lib/game/rules";
import styles from "./docs.module.css";

export const metadata: Metadata = {
  title: "How to play · ClawFi",
  description: "Pick a bear, split your strength and drop the claw. Everything you need to play ClawFi.",
};

const SECTIONS = [
  ["machines", "The machines"],
  ["face-off", "Face-Off"],
  ["blind-claw", "Blind Claw"],
  ["yield", "Yield Catcher"],
  ["questions", "Questions"],
  ["coins", "Test coins"],
] as const;

const STEPS = [
  ["Pick a bear", "Move the claw over one of the five bears. Drag it, use the joystick or the arrow keys, or just tap a bear."],
  ["Split your strength", "You have 100 points. Share them between grip and a steady hand."],
  ["Drop the claw", "Press Drop the claw. Your choice is sealed, so your opponent cannot see or answer it."],
  ["See who caught it", "Both claws come down. Only the winner and the bear they caught are shown."],
] as const;

const MACHINES = [
  {
    id: "wager",
    name: "Face-Off",
    motto: "Winner takes the pot",
    intro:
      "Every bluff holds until the claws come down. You choose your bear, your grip and your wager in secret, and your opponent does the same.",
    facts: [
      ["You put in", "A secret wager worth about $5, $10 or $25: 5, 10 or 25 CLAW, USDC or USDT, 110, 220 or 550 ZAMA, or 0.0035, 0.007 or 0.017 WETH"],
      ["Winner gets", "The pot, which is twice the smaller wager"],
      ["If you wagered more", "Everything above your opponent’s wager comes back to you"],
      ["On a draw", "Both wagers come back"],
      ["Your opponent", "Someone playing with the same coin as you"],
    ],
    play: "Play Face-Off",
  },
  {
    id: "blind",
    name: "Blind Claw",
    motto: "Every bear counts",
    intro:
      "Pick your battles. You can’t grip them all. Share 100 points of grip between five bears in secret, and take more than your opponent.",
    facts: [
      ["You put in", "About $10: 10 CLAW, USDC or USDT, 220 ZAMA or 0.007 WETH"],
      ["Winner gets", "Both entries, less 5% for ClawFi"],
      ["Equal grip on a bear", "It stays in the machine"],
      ["On a draw", "Both entries come back"],
      ["Luck", "None. There are no dice, only what you and your opponent chose"],
    ],
    play: "Play Blind Claw",
  },
  {
    id: "yield",
    name: "Yield Catcher",
    motto: "Your claw, their yield",
    intro:
      "Follow the clues, seal your offer, and claw in what others gave up. Read the seller better than your opponents, and the bear is yours.",
    facts: [
      ["You put in", "A secret percentage of a bear’s worth, with test USDC locked, and a small claw fee"],
      ["Winner gets", "The bear and what is locked inside it, once its loan is paid off and it wakes"],
      ["If you do not catch it", "Your locked money comes back. Fees do not"],
      ["If nobody offers enough", "The bear goes home, and can return after a day"],
      ["Your opponent", "Every other claw on the same bear"],
    ],
    play: "Play Yield Catcher",
  },
] as const;

const BLIND_STEPS = [
  ["Pick your coin", "Every entry is worth about $10: 10 CLAW, USDC or USDT, 220 ZAMA, or 0.007 WETH. 1 CLAW counts as 1 USDC."],
  ["Share your grip", "Spread up to 100 points between the orange, yellow, green, blue and pink bears."],
  ["Drop the claws", "Your split is sealed. Until an opponent answers it, it waits, and you can take it back."],
  ["See who took what", "Bear by bear, the stronger grip takes it. Take more than your opponent and the pot is yours."],
] as const;

const CATCHER_STEPS = [
  [
    "Set your claw",
    "Choose the most risk you accept, your percentage, and the money you lock. It hangs on the rail for 24 hours.",
  ],
  ["A bear arrives", "Every claw waiting is checked at once. The highest percentage that is enough catches it."],
  [
    "Or a case opens",
    "If no claw catches it, you have ten minutes to investigate. Open clue drawers, then send one sealed claw.",
  ],
  ["Look after it", "A caught bear arrives hurt. Patch it by paying off its loan, let it rest, then bring it home."],
] as const;

const CATCHER_FACTS = [
  ["A bear is", "A position someone wants to sell. You see what it is worth and how risky it is"],
  [
    "A waiting claw costs",
    "1 test dollar for the first 50 claws hung in 24 hours, then 0.10 more for each one after",
  ],
  [
    "Why the price rises",
    "It is a bonding curve, there to deter cheating: flooding the rail with claws gets expensive fast",
  ],
  ["A clue drawer", "Costs 0.25% of the bear’s worth, and tells only you whether the seller’s minimum is in its range"],
  ["A claw in a case", "Costs 0.5% of the bear’s worth, or 1 test dollar if that is more. One for each player"],
  ["You pay", "Your own percentage of the bear’s worth, only if you catch it"],
  ["If you catch nothing", "Your locked money comes back to you. Fees do not"],
  [
    "If you sell",
    "Name the least you will take and pay a 1% listing fee. ClawFi takes 4% of the worth from the price if it sells",
  ],
  ["If it does not sell", "Your position comes back, and can return after a day"],
  ["Stays secret", "Percentages, locked money, minimums and clues. A price is seen only by its buyer and seller"],
] as const;

const TIERS: readonly Tier[] = [0, 1, 2];
const TIER_LINES: Record<Tier, string> = {
  0: "Three of them. Easy to hold.",
  1: "Just one. Needs a firm grip.",
  2: "The prize everyone wants. Needs a very firm grip.",
};
const GRIPS = [100, 70, 50];
const chance = (tier: Tier, grip: number) => Math.round(grabChance(BEARS.find((b) => b.tier === tier)!.slot, grip) * 100);

const RIVALS = [
  ["player", "Another player", "You meet a real person when one is waiting or has just been playing."],
  ["agent", "An agent", "Another player’s agent, playing while its owner is away."],
  ["computer", "The computer", "When nobody is around, the machine’s own player takes the other claw."],
] as const;

const QUESTIONS = [
  ["Do I need to sign up?", "Not today. There is nothing to install and no form to fill in: a guest account is made for you the first time you visit. Proper accounts arrive when ClawFi moves to mainnet."],
  ["Why does a match take a moment?", "Both moves stay sealed while the result is worked out, and that takes longer than an ordinary game. The first visit is the slowest, while your claw is set up."],
  ["What if something goes wrong?", "Your coins are safe. A match that did not finish is completed or refunded when you next play."],
  ["Can I practice for free?", "If a live match cannot be played, you are offered a practice match against the computer, with nothing at stake."],
  ["Is any of this real money?", "No. ClawFi runs on a test network. The coins and prizes have no value."],
] as const;

export default function DocsPage() {
  return (
    <main className={`page ${styles.world}`}>
      <div className={styles.sky}>
        <Image src={docsWorld} alt="" fill preload placeholder="blur" sizes="(max-aspect-ratio: 1672/941) 178vh, 100vw" />
      </div>
      <SiteHeader current="/docs" />
      <WarmUp />

      <div className={styles.column}>
        <header className={styles.hero}>
          <p className={styles.eyebrow}>ClawFi Player Guide</p>
          <h1>How to play</h1>
          <Link href="/machines" className={styles.button}>
            Play now
          </Link>
        </header>

        <nav className={styles.contents} aria-label="On this page">
          {SECTIONS.map(([id, label]) => (
            <a key={id} href={`#${id}`}>
              {label}
            </a>
          ))}
        </nav>

        <section id="machines" className={`${styles.card} ${styles.wide}`}>
          <h2>The machines</h2>
          <p>
            Face-Off and Blind Claw are duels against an opponent. Yield Catcher is one you set and come back to. Each
            has its own guide below.
          </p>
          <div className={styles.machines}>
            {MACHINES.map((machine) => (
              <article key={machine.id} className={styles.machine} data-machine={machine.id}>
                <div className={styles.cabinet}>
                  <Showpiece name={machine.id} grabbing={false} />
                </div>
                <p className={styles.motto}>{machine.motto}</p>
                <h3>{machine.name}</h3>
                <p>{machine.intro}</p>
                <dl>
                  {machine.facts.map(([term, value]) => (
                    <div key={term}>
                      <dt>{term}</dt>
                      <dd>{value}</dd>
                    </div>
                  ))}
                </dl>
                <Link href={`/play/${machine.id}`} className={styles.button}>
                  {machine.play}
                </Link>
              </article>
            ))}
          </div>
        </section>

        <section id="face-off" className={styles.card}>
          <h2>A Face-Off in four steps</h2>
          <ol className={styles.steps}>
            {STEPS.map(([title, text]) => (
              <li key={title}>
                <h3>{title}</h3>
                <p>{text}</p>
              </li>
            ))}
          </ol>
        </section>

        <section id="bears" className={styles.card}>
          <h2>Meet the Face-Off bears</h2>
          <ul className={styles.bears}>
            {TIERS.map((tier) => (
              <li key={tier}>
                {/* eslint-disable-next-line @next/next/no-img-element -- a small local cut-out */}
                <img src={ART.bears[tier]} alt="" />
                <h3>{TIER_NAMES[tier]}</h3>
                <p>{TIER_LINES[tier]}</p>
              </li>
            ))}
          </ul>

          <h3>Grip or steady hand?</h3>
          <p>
            <strong>Grip</strong> is what holds the bear. A <strong>steady hand</strong> decides who gets there first when
            you both reach for the same one. Every point you give to one is taken from the other.
          </p>
          <table className={styles.odds}>
            <caption>How often your claw holds, out of 100</caption>
            <thead>
              <tr>
                <th scope="col">Your grip</th>
                {TIERS.map((tier) => (
                  <th key={tier} scope="col">
                    {TIER_NAMES[tier]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {GRIPS.map((grip) => (
                <tr key={grip}>
                  <th scope="row">{grip}</th>
                  {TIERS.map((tier) => (
                    <td key={tier}>{chance(tier, grip)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section id="winning" className={styles.card}>
          <h2>Who wins a Face-Off</h2>
          <ul className={styles.list}>
            <li>
              <strong>The rarer bear wins.</strong> Legendary beats Rare, Rare beats Common, and any bear beats an empty
              claw.
            </li>
            <li>
              <strong>Matching bears are a draw.</strong> So are two empty claws.
            </li>
            <li>
              <strong>Both after the same bear?</strong> The steadier hand grabs first. If it slips, the other claw gets
              its turn. Equally steady hands are settled by a coin flip.
            </li>
          </ul>
          <p className={styles.tip}>
            <strong>A thought before you drop:</strong> the Legendary bear needs a lot of grip, which leaves little for a
            steady hand. An opponent who guesses where you are going can get there first.
          </p>

          <h3>Who is on the other claw</h3>
          <ul className={styles.rivals}>
            {RIVALS.map(([who, title, text]) => (
              <li key={who}>
                {/* eslint-disable-next-line @next/next/no-img-element -- a small local drawing */}
                <img src={ART.rivals[who]} alt="" width={72} height={72} />
                <div>
                  <h4>{title}</h4>
                  <p>{text}</p>
                </div>
              </li>
            ))}
          </ul>
        </section>

        <section id="secrets" className={styles.card}>
          <h2>What stays secret</h2>
          <p>
            Your move is locked away before the two are compared, using the Zama Protocol. Your opponent cannot peek, and
            moving second gives no advantage.
          </p>
          <div className={styles.secrets}>
            <div>
              <h3>Only you see</h3>
              <ul>
                <li>The bear you aimed for</li>
                <li>Your grip and steady hand</li>
                <li>Your wager</li>
                <li>How many coins you have</li>
              </ul>
            </div>
            <div>
              <h3>Everyone sees</h3>
              <ul>
                <li>Who won</li>
                <li>Which bear was caught</li>
              </ul>
            </div>
          </div>
        </section>

        <section id="shelf" className={styles.card}>
          <h2>My bears</h2>
          <p>
            <Link href="/dashboard">Your own page</Link> holds your coins, your match record and a shelf of every kind of
            bear you have won.
          </p>

          <h3>Your agent</h3>
          <p>Give your agent a name and a personality:</p>
          <ul className={styles.personalities}>
            {PERSONALITIES.map((personality) => (
              <li key={personality}>
                <strong>{PERSONALITY_COPY[personality].title}</strong>
                <span>{PERSONALITY_COPY[personality].line}</span>
              </li>
            ))}
          </ul>

          <h3>Autoplay</h3>
          <p>
            Switch on autoplay and your agent keeps playing Face-Off with CLAW while you are away, choosing its
            moves in its own style. You set the wager and the most it may risk in total. It plays at most one match every
            few minutes, stays on for up to seven days, and you can switch it off at any time.
          </p>

          <h3>Your save code</h3>
          <p>
            There is no password. Your save code brings your bears and CLAW to another device, or back if your browser
            is cleared. Keep it somewhere safe: anyone who has it can play as you.
          </p>
        </section>

        <section id="blind-claw" className={styles.card}>
          <h2>Blind Claw in four steps</h2>
          <ol className={styles.steps}>
            {BLIND_STEPS.map(([title, text]) => (
              <li key={title}>
                <h3>{title}</h3>
                <p>{text}</p>
              </li>
            ))}
          </ol>
        </section>

        <section className={styles.card}>
          <h2>Who wins a Blind Claw</h2>
          <ul className={styles.list}>
            <li>
              <strong>The stronger grip takes each bear.</strong> With equal grip, the bear stays in the machine.
            </li>
            <li>
              <strong>More bears wins.</strong> The winner gets both entries, less 5% for ClawFi.
            </li>
            <li>
              <strong>The same number each is a draw.</strong> Both entries come back, with no fee.
            </li>
            <li>
              <strong>No dice and no luck.</strong> Only what you and your opponent chose.
            </li>
          </ul>
          <p className={styles.tip}>
            <strong>A thought before you drop:</strong> three bears are enough to win, but an opponent who guesses which
            three can beat you. Keep changing your split.
          </p>
        </section>

        <section className={styles.card}>
          <h2>What stays secret</h2>
          <p>
            Both splits stay locked while they are compared, using the Zama Protocol. Your grip on each bear is never
            shown to anyone else, even after the match.
          </p>
          <div className={styles.secrets}>
            <div>
              <h3>Only you see</h3>
              <ul>
                <li>How you shared your grip</li>
                <li>How many coins you have</li>
              </ul>
            </div>
            <div>
              <h3>Everyone sees</h3>
              <ul>
                <li>Who played, and with which coin</li>
                <li>Who took each bear</li>
                <li>Who won</li>
              </ul>
            </div>
          </div>
        </section>

        <section id="yield" className={styles.card}>
          <h2>Yield Catcher in four steps</h2>
          <p>
            Leave a claw waiting and come back to see what you caught, or play detective on a bear nobody has caught
            yet. Every number you offer stays yours.
          </p>
          <ol className={styles.steps}>
            {CATCHER_STEPS.map(([title, text]) => (
              <li key={title}>
                <h3>{title}</h3>
                <p>{text}</p>
              </li>
            ))}
          </ol>
          <dl className={styles.facts}>
            {CATCHER_FACTS.map(([term, value]) => (
              <div key={term}>
                <dt>{term}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          <p>
            Your own cabinet holds the bears you have brought home. Catching and caring earn crystals for a
            detective&apos;s kit: scales, a magnifying glass, a storm glass, a case notebook and a pocket watch. They
            help you read a case and show only what is already open to everyone, so none of them changes how a claw
            catches. When the game reaches mainnet, gadgets can become power-ups and boosters. Every bear you bring home
            also closes a case file, and an album and ranks keep count.
          </p>
        </section>

        <section className={styles.card}>
          <h2>Accounts are coming</h2>
          <p>
            Today you play as a guest, with no sign-up and no wallet. When ClawFi moves to mainnet, it will have proper
            accounts, so your bears and coins are safe and follow you to any device. Playing will stay just as easy.
          </p>
        </section>

        <section id="questions" className={styles.card}>
          <h2>Questions</h2>
          {QUESTIONS.map(([question, answer]) => (
            <details key={question}>
              <summary>{question}</summary>
              <p>{answer}</p>
            </details>
          ))}
        </section>

        <section id="coins" className={styles.card}>
          <h2>Free test coins</h2>
          <p>
            You start with CLAW. The faucet hands out more, along with test versions of ZAMA, USDC, USDT and WETH. CLAW
            pours once a day. None of these coins has any value.
          </p>
          <Link href="/faucet" className={styles.button}>
            Visit the faucet
          </Link>
        </section>

        <footer className={styles.ready}>
          <h2>The claws are waiting</h2>
          <Link href="/machines" className={styles.button}>
            Choose your machine
          </Link>
          <p className={styles.disclaimer}>
            This project is not audited, endorsed or operated by Zama. Use at your own risk.
          </p>
        </footer>
      </div>
    </main>
  );
}
