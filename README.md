# ClawFi

ClawFi is a Neo-GameFi arcade of confidential claw machines on the Zama Protocol. Three machines, Face-Off, Blind
Claw and Yield Catcher, where every choice stays secret, even from the server and the chain, and only the result is
revealed.

Play it on the test network: <https://clawfi.vercel.app>. No sign-up, no wallet, nothing to install.

## The game

|             | Face-Off                                         | Blind Claw                                                                 | Yield Catcher                                                                  |
| ----------- | ------------------------------------------------ | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Stake       | A secret wager in CLAW, ZAMA, USDC, USDT or WETH | A fixed entry of about $10: 10 CLAW, USDC or USDT, 220 ZAMA, or 0.007 WETH | Buyers hang a claw (from 1 test USDC) with secret locked money. Sellers pay 1% of the position's worth to list a bear |
| You choose  | One bear, and grip against a steady hand         | How to share 100 grip between five bears                                   | Buyers: a secret percentage of the position's worth. Sellers: a secret minimum |
| Winner      | Whoever catches the rarer bear                   | Whoever takes more bears                                                   | The highest percentage that meets the minimum and can pay                      |
| Winner gets | The pot: twice the smaller wager                 | Both entries, minus a 5% fee                                               | The position, once its debt is paid. The seller gets the price, minus a 4% fee |
| Draw        | Both wagers return                               | Both entries return, no fee                                                | No claw meets the minimum: the position goes home and claws take their money back |
| Luck        | Whether a grip holds                             | None                                                                       | None. A tie goes to the older claw                                             |

In Face-Off:

- **Bears.** Three Common, one Rare, one Legendary. Rarer bears need a firmer grip.
- **Strength.** 100 points between grip (the chance of holding the bear) and a steady hand (who grabs first when both
  reach for the same bear).
- **Winning.** The higher kind of bear wins. Equal kinds, or two empty claws, is a draw.
- **Tokens.** You choose what to play with, and only meet challenges made in the same token. Autoplay uses CLAW.
- **Opponents.** A real player if one is waiting or has just been playing, otherwise the house, a computer player
  that keeps challenges ready. If a live match cannot be played at all, a practice match still runs in your browser.
- **Autoplay.** Your agent can keep playing while you are away, in its own style, within a total you set.

## Blind Claw

Five bears, told apart only by color, at `/play/blind`. Without `NEXT_PUBLIC_BLIND_ADDRESS` the page runs practice
matches in the browser, which send nothing anywhere.

- **A match.** Each side seals five numbers adding up to at most 100. The bigger grip takes each bear, equal grip leaves
  it, and more bears wins. Only who took each bear is made public, never a number.
- **Why it has to be confidential.** Whoever saw the other split could always beat it.
- **Rivals.** The oldest split waiting from another player in the same token, otherwise the computer's. A split nobody
  answers stays waiting and can be taken back at any time.
- **The computer.** It draws from a fixed mix of splits, listed in [`lib/blind/computer.ts`](lib/blind/computer.ts). A
  test checks that common splits, and every split in steps of five, lose to it on average once the fee is paid.

Answering and comparing takes about 3.8 million of the 20 million compute units a transaction may use (measured on the
local simulator).

## Yield Catcher

A claw machine you set and come back to, at `/play/yield`. Without `NEXT_PUBLIC_CATCHER_ADDRESS` the page runs a
preview in the browser, with made-up rivals and fast time, that sends nothing anywhere.

- **A waiting claw** is a buyer's standing offer: the most risk they accept (public), a secret percentage of a
  position's worth and secret locked money. It lasts 24 hours, and any number may wait.
- **The bonding curve** is there to deter cheating by flooding the rail. The first 50 claws hung within 24 hours cost
  1 test USDC each, and each one after costs 0.10 more. Taking claws out does not lower the price, and `setClaw`
  takes the most the player will pay.
- **A bear** is one position for sale with its owner's secret minimum, listed for 1% of its worth. Up to five are in
  the machine, told apart by color.
- **Arrival.** A new bear is compared with every waiting claw, ten to a transaction (`continueArrival`). The highest
  percentage that meets the minimum and can pay wins, a tie goes to the older claw, and the winner pays their own
  percentage.
- **The case.** If none catches it, ten minutes open. A clue drawer (0.25% of the worth) tells only its opener whether
  the minimum is in 4-25, 26-50, 51-75 or 76-100. Each player may enter one sealed claw (0.5% of the worth, at least
  1 test USDC). `closeCase` compares them all together, in batches. With no winner the position goes home and cannot
  return for a day. Claws that did not win take their money back with `withdrawClaw`.
- **Fees.** ClawFi takes 4% of the position's worth out of the price of a sale, and keeps the listing, claw and drawer
  fees.
- **After the catch.** The buyer pays off the position's debt, waits for the funds to unlock and collects them. In the
  game that is patching a hurt bear, letting it rest and bringing it home. Cabinet, case files, album and ranks only keep count
  or look nice. The detective's gadgets only show public facts, so neither changes a comparison. Gadgets can become power-ups
  at mainnet.
- **Test positions.** The only position type today is our own test loan.

Comparing ten claws takes about 8.1 million of the 20 million compute units a transaction may use (measured on the local
simulator), so ten fit in one.

## Faucet

`/faucet` hands out confidential test tokens in one click: CLAW and mock versions of ZAMA, USDC, USDT and WETH, the
last four wrapped through the token wrappers listed in Zama's registry. They can go to your own account or to any
other. None of them has any value.

## What stays private

| Value                                               | Who can read it                                    |
| --------------------------------------------------- | -------------------------------------------------- |
| Bear choice, grip, steady hand                      | The player who made the move                       |
| Wager, and any returned excess                      | The player who made it                             |
| CLAW and prize balances                             | The account holding them                           |
| Random draws                                        | Each player, their own, after the match is settled |
| Prize behind each bear                              | The depositor who stocked it                       |
| Autoplay amounts and style                          | The player and the account playing for them        |
| Yield Catcher: a claw's percentage and locked money | The player who set it                              |
| Yield Catcher: a bear's minimum                     | The player who put it up                           |
| Yield Catcher: a clue's answer                      | The player who opened the drawer                   |
| Yield Catcher: the price paid                       | The buyer and the seller                           |
| Blind Claw: how grip was shared                     | The player who shared it                           |
| **Winner, and who took which bear**                 | **Everyone**                                       |

All of it is computed on encrypted values with Zama's FHEVM. A move that breaks the rules is replaced by a powerless
one without any branch, so even an invalid move reveals nothing.

## How a match runs

```
challenger                        opponent                          anyone
open(stake, move)  ──────────▶    answer(stake, move)  ──────────▶  finalize(result, proof)
one sealed input                  one sealed input                  pays out
                                  draws randomness, computes,
                                  marks winner + bear public
```

One step from each side. The house keeps sealed challenges waiting, so a solo player only ever takes one: answer,
decrypt, see the result.

## Fairness

Every machine follows the same rules: nothing is decided by anyone's word, and the contract only moves money against
the Zama Protocol's signed decryption of values it produced itself.

**All machines**

- **Sealed before you meet.** A move, split or offer is encrypted when it is posted. Nobody sees it, and nobody can
  change it after seeing what the other side did.
- **Verified payouts.** Money moves only against a decryption signed by the Zama Protocol, checked for the exact values
  the contract stored. Nobody, including ClawFi, can pay out a result the contract did not reach.
- **No stuck funds.** Whatever you put in can be taken back while nobody has answered it. If a result never arrives,
  the match is cancelled after 30 minutes and the money returns.

**Face-Off**

- **No peeking, no undo.** The randomness is drawn inside the answering call and stays encrypted, so nobody can see the
  outcome in time to walk away from it.
- **Check your own luck.** After a match each player can decrypt their own draw and recompute their grab, or publish it
  with `discloseDraw`. Doing so reveals nothing of the opponent's.

**Blind Claw**

- **No luck to tamper with.** The result is a comparison of two encrypted splits, so there is no random draw to predict
  or influence.
- **Cheating the budget loses.** A split that spends more than 100 grip is replaced by no grip at all, without a branch,
  so breaking the rule loses and reveals nothing.
- **Only the bears are revealed.** Grip is never decrypted. Only which side took each bear becomes public.
- **No owner.** The coins, entries, fee and timeout are fixed when the machine is deployed, and no admin can reach the
  entries.

**Yield Catcher**

- **Losing offers stay secret.** Only the winning price is ever revealed. A losing percentage is never decrypted.
- **No searching for a minimum.** Each listing is compared at most twice, and the clue drawers never narrow a minimum
  past one range, so no one can probe for it.
- **Locked money is safe from new rules.** The owner can only add or close position types, and a waiting claw only
  catches types that existed when it was set.
- **Always a way out.** An owner can take a waiting claw back at any time it is not being compared, and anyone can once
  it has expired. A comparison that never gets its result can be released after 30 minutes, and the position goes home.

### Limits worth knowing

- **The house and autoplay are run by ClawFi.** The house cannot see your move, but you are trusting that it picks its
  own at random. Autoplay lets the server choose moves for you, within a stake and total the contract enforces, and you
  can switch it off at any time.
- **One person, two accounts.** Both duels refuse an account playing itself, but cannot tell that two accounts belong
  to one person. That could pad a count, such as the bears caught that set a Yield Catcher rank, which only unlocks
  claw looks. It cannot win a pot: in Blind Claw, playing yourself only loses the 5% fee.
- **Test network only, for now.** CLAW is free, the yield asset behind the prizes is a mock that anyone can mint, and guest keys
  live in the browser. Nothing here holds value.

## Contracts

In [`contracts/contracts`](contracts/contracts).

| Contract          | What it does                                                                                                             |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `ClawArena`       | The machines, the tokens that can be wagered, matches, encrypted resolution, payouts, public records and autoplay limits |
| `Claw`            | CLAW, a confidential (ERC-7984) token with a daily starter claim, which the house may repeat when low                    |
| `AgentRegistry`   | Agent identities (ERC-721) with an owner, an optional operator and an encrypted strategy                                 |
| `BlindClaw`       | Sealed grip splits, the encrypted comparison, entries, payouts and ClawFi's fee. No owner                                |
| `PrizeVault`      | Holds the encrypted prize behind each bear of the Sponsored machine and splits entry fees 60/30/10                       |
| `PrizeShares`     | Confidential wrapper over ERC-4626 vault shares, the prize token                                                         |
| `TokenFaucet`     | Mints, wraps and sends the test tokens and CLAW in one call                                                              |
| `YieldCatcher`    | Claws, bears, cases, clues, the sealed comparison, the two-step sale and ClawFi's fee                                          |
| `TestLoanAdapter` | Works out a test loan's worth and risk for Yield Catcher                                                                 |
| `mocks/`          | The test asset and vault behind the prizes, and the test loan                                                            |

The Sponsored machine is an earlier game that Blind Claw replaces on the site. It still runs at `/play/sponsored`.

The arena's owner can add machines and name the vault once. It has no path to player funds. The arena may move a
player's CLAW without a separate approval. Another token needs the player to name the arena as its operator first,
which the app does for them. Either way the arena only moves funds for a call made by that player, by the operator they set
for their agent, or by their autoplay account within its limits.

## The app

A Next.js app in [`app`](app), [`components`](components) and [`lib`](lib).

- **No wallet.** A guest account is created in the browser on first visit. The server sends it test funds, coins and an
  agent, so the player signs nothing they can see. A private save code restores it elsewhere.
- **Encryption off the main thread.** Zama's relayer SDK runs in a worker, and the move is sealed while the player is
  still aiming.
- **Server routes.** `/api/guest/welcome` sets up accounts, `/api/house/answer` takes a waiting player's challenge,
  and `/api/keeper` pays out abandoned matches, refills the house's challenges and the prizes, and plays autoplay
  turns, and keeps Blind Claw and Yield Catcher supplied. `/api/blind/answer` has the computer take a waiting split, and
  `/api/blind/settle` and `/api/yield/settle` complete a waiting comparison. The keeper also tops up the house's and the sponsor's fees from the funder, and the house's CLAW.
- **Monitoring.** A scheduled job calls the keeper every five minutes, then `/api/health`, which fails when the house,
  the funder or the sponsor is running low.
- **Fees.** Top-ups follow what the network is charging, so a small funder sets up as many players as it can.

## Run it

Requires Node 20.9 or newer.

```bash
npm install
cp .env.example .env.local   # fill in the addresses and three throwaway test keys
npm run dev
```

Checks:

```bash
npm run typecheck && npm test && npm run build
cd contracts && npm install && npm test
```

The contract tests use Zama's local simulator. `AppFlow.ts`, `BlindApp.ts` and `YieldApp.ts` in `contracts/test` run the
app's own code against the contracts, so install the root dependencies too.

To deploy your own copy to the test network:

```bash
cd contracts
npx hardhat vars set MNEMONIC
npx hardhat vars set INFURA_API_KEY
SPONSOR_ADDRESS=0x... HOUSE_ADDRESS=0x... npm run deploy:testnet
```

Copy the printed addresses into `.env.local`. `SPONSOR_ADDRESS` is the account that restocks the Sponsored machine
(its key is `SPONSOR_PRIVATE_KEY`), and `HOUSE_ADDRESS` is the computer player (`HOUSE_PRIVATE_KEY`). Give the funder
test currency for fees; the keeper passes some on to the other two. Never put the deployer's key on a web server.

Blind Claw deploys on its own with `npm run deploy:blind` (`deploy:testnet` includes it). Put the printed address in
`NEXT_PUBLIC_BLIND_ADDRESS`. The computer player keeps a split waiting in each token.

Yield Catcher deploys on its own with `npm run deploy:yield` (`deploy:testnet` includes it). Put the printed address in
`NEXT_PUBLIC_CATCHER_ADDRESS`. The sponsor account keeps it supplied.

## Disclaimer

This project is not audited, endorsed or operated by Zama. Use at your own risk.

## License

See [LICENSE](LICENSE).
