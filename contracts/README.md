# ClawFi contracts

Solidity contracts for ClawFi Claw Wars, built on the Zama Protocol (FHEVM).

| Contract        | What it does                                                                                             |
| --------------- | -------------------------------------------------------------------------------------------------------- |
| `ClawArena`     | The shared engine: match lifecycle, encrypted moves and wagers, randomness, resolution, payout, refunds. |
| `AgentRegistry` | ERC-721 agent identity, with an operator and an encrypted strategy.                                      |
| `PrizeVault`    | The Sponsored machine's treasury: encrypted prize behind each bear, winner payout, 60/30/10 fee split.   |
| `PrizeShares`   | Confidential (ERC-7984) wrapper over ERC-4626 vault shares. The prize token. Test vault shares for now.  |
| `BlindClaw`     | Blind Claw, on its own: sealed grip splits, encrypted comparison, payout and fee. No owner.              |
| `Claw`          | Confidential (ERC-7984) play-money token used for wagers. Testnet only, with a claim function.           |

`contracts/mocks` holds the test asset and the mock ERC-4626 vault behind `PrizeShares`. They are for the test network
only.

## Two machines, one engine

|                    | Face-Off (`addMachine`)            | Sponsored (`addVaultMachine`)                               |
| ------------------ | ---------------------------------- | ----------------------------------------------------------- |
| Entry points       | `createMatch`, `joinMatch`         | `createVaultMatch`, `joinVaultMatch`                        |
| Players pay        | An encrypted wager of their choice | A fixed entry fee in CLAW                                   |
| Winner gets        | The pot: twice the smaller wager   | The position `PrizeVault` holds behind the bear they caught |
| Draw or empty claw | Both wagers refunded               | Bears stay in place. Fees are kept and split.               |

The Sponsored machine opens only when all five bears are stocked. Which bears are stocked is public, the amount behind
each is not. After a capture that bear is empty until the depositor restocks it. Only one Sponsored match is in play per
machine, so two matches can never capture the same stocked bear. Entry fees go to `PrizeVault` after every result and
`splitFees` pays them out: 60% to the depositor, 30% to the protocol and 10% to the rewards pool.

## Commands

```sh
npm install
npm run compile
npm test            # FHEVM mock mode
npm run lint
npm run deploy:testnet
npm run deploy:blind    # Blind Claw only
npm run stock:testnet   # stocks the Sponsored machine; see below
```

Set `MNEMONIC`, `INFURA_API_KEY` and `ETHERSCAN_API_KEY` with `npx hardhat vars set <NAME>` before deploying.

## Notes

- A player's wager is pulled from the agent owner, who must call `Claw.setOperator(arena, until)` once.
- Wagers are encrypted. The pot is twice the smaller wager and each player's excess is returned privately.
- The contract stores the amount an ERC-7984 transfer actually moved, because a transfer above the balance moves 0
  instead of reverting.
- A winner who did not actually pay the entry fee is paid nothing, decided on the encrypted amount without a branch. The
  position stays behind the empty bear, and the depositor's next restock adds to it.
- The depositor must call `PrizeShares.setOperator(vault, until)` once before stocking.
- Wiring: deploy `ClawArena`, then `PrizeVault` with the arena's address, then `ClawArena.setPrizeVault` (once only).
  `PrizeVault` has no owner. `ClawArena` is the only caller of `register`, `payWinner` and `creditFees`.

### Stocking the Sponsored machine

`npx hardhat stock-machine` (or `npm run stock:testnet`) stocks every empty bear. Run it as the deployer, who is the
depositor. It mints test assets, deposits them in the mock vault, wraps the shares as the confidential prize token, lets
`PrizeVault` pull them and stocks each empty bear. Bears that are already stocked are left alone, so it is safe to
re-run, and running it again after a capture restocks the empty bear.

```sh
npx hardhat stock-machine --network sepolia
npx hardhat stock-machine --machine 1 --amounts 100,200,300,400,500
```

`--amounts` is the prize behind bears 1 to 5, in whole prize shares. Put the larger prizes behind the Rare and Legendary
bears.

### Known limits of the Sponsored machine

- One joined match locks the machine until it is paid out or cancelled. A pair that joins and never commits blocks the
  machine for the commit timeout, and either side can then cancel. It costs the blocker nothing, because both fees are
  refunded.
- The two sides of a Sponsored match must have different owners, but nothing stops one person using two accounts. Price
  the entry fee against the prizes with that in mind.
- A short stock (a depositor who stocks more than their balance) leaves a bear that is public as stocked but worth less.
  Only the depositor can see the amount, and no one else can fix it.
