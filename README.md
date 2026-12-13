# ClawFi

Confidential claw machines on the Zama Protocol. In a duel, two claws reach into one painted machine: each player
secretly picks a bear, splits their strength between grip and a steady hand, and in Face-Off sets a secret wager in
CLAW, ZAMA, USDC, USDT or WETH. Nobody, not the opponent, not the server and not the chain, sees any of it. Only the
winner and the caught bear are ever revealed. In Yield Catcher, players leave secret standing offers for positions that
others want to sell.

Play it on the test network: <https://clawfi.vercel.app>. No sign-up, no wallet, nothing to install.

## The game

|                 | Face-Off                                           | Blind Claw                                   |
| --------------- | -------------------------------------------------- | -------------------------------------------- |
| Stake           | A secret wager in CLAW, ZAMA, USDC, USDT or WETH   | A fixed entry of 10 CLAW                     |
| Winner gets     | The pot: twice the smaller wager                   | The hidden prize behind the bear they caught |
| Loser gets      | Back whatever they wagered above the smaller wager | Nothing                                      |
| Draw            | Both wagers return                                 | Bears stay in the machine                    |
| Matches at once | Any number                                         | One                                          |

- **Bears.** Three Common, one Rare, one Legendary. Rarer bears need a firmer grip.
- **Strength.** 100 points between grip (the chance of holding the bear) and a steady hand (who grabs first when both
  reach for the same bear).
- **Winning.** The higher kind of bear wins. Equal kinds, or two empty claws, is a draw.
- **Tokens.** In Face-Off you choose what to play with, and only meet challenges made in the same token.
  Autoplay and Blind Claw use CLAW.
- **Opponents.** A real player if one is waiting or has just been playing, otherwise the house, a computer player
  that keeps challenges ready. If a live match cannot be played at all, a practice match still runs in your browser.
- **Autoplay.** Your agent can keep playing while you are away, in its own style, within a total you set.

## Yield Catcher

A claw machine you set and come back to, at `/play/yield`. Without `NEXT_PUBLIC_CATCHER_ADDRESS` the page runs a
preview in the browser, with made-up rivals and fast time, that sends nothing anywhere.

- **A claw** is a buyer's standing offer: the most risk they accept (public), a secret percentage of a position's worth
  and secret locked money. Ten places, 24 hours each, 1 test USDC to set one.
- **A bear** is one position for sale with its owner's secret minimum. Up to five wait, told apart by color.
- **Catching.** A new bear is compared with every claw in one transaction. The highest percentage that meets the minimum
  and can pay wins, a tie goes to the older claw, and the winner pays their own percentage. A claw set later gets one
  try on a waiting bear.
- **Fee.** ClawFi takes 4% of the position's worth out of the price. No sale, no fee.
- **After the catch.** The buyer pays off the position's debt, waits for the funds to unlock and collects them. In the
  game that is patching a hurt bear, letting it rest and bringing it home. Cabinet, furniture, keepsakes, album and
  ranks are for looks and never change a comparison.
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
| Yield Catcher: the price paid                       | The buyer and the seller                           |
| **Winner and caught bear**                          | **Everyone**                                       |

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

- **Sealed before you meet.** A challenge holds its move from the moment it is posted. The house commits to its move
  before knowing who will answer.
- **No peeking, no undo.** The randomness is drawn inside the answering call and stays encrypted, so nobody can see the
  outcome in time to cancel it.
- **Verified payouts.** Money moves only against the Zama Protocol's signed decryption of the exact values the contract
  produced.
- **Check your own luck.** After a match each player can decrypt their own draw and recompute their grab, or publish it
  with `discloseDraw`.
- **No stuck funds.** An unanswered challenge can be taken back at any time. A match that is never paid out can be
  cancelled by either side after 30 minutes, which returns both stakes.

### Limits worth knowing

- **Autoplay trusts the server with moves.** The account playing for you picks the moves and could pick them badly, and
  it is also the house. The contract limits what it can wager, not how well it plays. Its stakes and totals cannot be
  exceeded, and you can switch it off at any time.
- **The house is run by ClawFi.** It cannot see your move, but you are trusting that it picks its own at random.
- **Payout needs someone to ask.** Both players' browsers and the house submit the decryption. If none of them does
  within 30 minutes, a player who lost could cancel instead.
- **One person, two accounts.** Blind Claw refuses an account playing itself, but cannot tell two accounts
  belong to one person. Prizes here are test assets.
- **Yield Catcher, probing.** A seller can take a waiting bear back and put it up again with a lower minimum, which
  tests the claws at no cost.
- **Yield Catcher, free places.** Putting up a position costs nothing, so one person can take all five places.
- **Test network only.** CLAW is free, the yield asset behind the prizes is a mock that anyone can mint, and guest
  keys live in the browser. Nothing here holds value.

## Contracts

In [`contracts/contracts`](contracts/contracts).

| Contract          | What it does                                                                                                             |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `ClawArena`       | The machines, the tokens that can be wagered, matches, encrypted resolution, payouts, public records and autoplay limits |
| `Claw`            | CLAW, a confidential (ERC-7984) token with a daily starter claim, which the house may repeat when low                    |
| `AgentRegistry`   | Agent identities (ERC-721) with an owner, an optional operator and an encrypted strategy                                 |
| `PrizeVault`      | Holds the encrypted prize behind each Blind Claw bear and splits entry fees 60/30/10                                     |
| `PrizeShares`     | Confidential wrapper over ERC-4626 vault shares, the prize token                                                         |
| `TokenFaucet`     | Mints, wraps and sends the test tokens and CLAW in one call                                                              |
| `YieldCatcher`    | Claws, waiting bears, the sealed comparison, the two-step sale and ClawFi's fee                                          |
| `TestLoanAdapter` | Works out a test loan's worth and risk for Yield Catcher                                                                 |
| `mocks/`          | The test asset and vault behind the prizes, and the test loan                                                            |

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
  turns, and keeps Yield Catcher supplied with test bears and claws. `/api/yield/settle` completes a waiting
  comparison. The keeper also tops up the house's and the sponsor's fees from the funder, and the house's CLAW.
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

The contract tests use Zama's local simulator. `contracts/test/AppFlow.ts` and `contracts/test/YieldApp.ts` run the
app's own code against the contracts, so install the root dependencies too.

To deploy your own copy to the test network:

```bash
cd contracts
npx hardhat vars set MNEMONIC
npx hardhat vars set INFURA_API_KEY
SPONSOR_ADDRESS=0x... HOUSE_ADDRESS=0x... npm run deploy:testnet
```

Copy the printed addresses into `.env.local`. `SPONSOR_ADDRESS` is the account that restocks Blind Claw
(its key is `SPONSOR_PRIVATE_KEY`), and `HOUSE_ADDRESS` is the computer player (`HOUSE_PRIVATE_KEY`). Give the funder
test currency for fees; the keeper passes some on to the other two. Never put the deployer's key on a web server.

Yield Catcher deploys on its own with `npm run deploy:yield` (`deploy:testnet` includes it). Put the printed address in
`NEXT_PUBLIC_CATCHER_ADDRESS`. The sponsor account keeps it supplied.

## License

See [LICENSE](LICENSE).
