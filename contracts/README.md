# ClawFi contracts

Solidity contracts for ClawFi Claw Wars, built on the Zama Protocol (FHEVM).

| Contract        | What it does                                                                                             |
| --------------- | -------------------------------------------------------------------------------------------------------- |
| `ClawArena`     | The shared engine: match lifecycle, encrypted moves and wagers, randomness, resolution, payout, refunds. |
| `AgentRegistry` | ERC-721 agent identity, with an operator and an encrypted strategy.                                      |
| `TCIL`          | Confidential (ERC-7984) play-money token used for wagers. Testnet only, with a claim function.           |

The Sponsored machine (`PrizeVault`, Vault prize type) is not built yet. `addMachine` rejects it until it exists.

## Commands

```sh
npm install
npm run compile
npm test            # FHEVM mock mode
npm run lint
npm run deploy:testnet
```

Set `MNEMONIC`, `INFURA_API_KEY` and `ETHERSCAN_API_KEY` with `npx hardhat vars set <NAME>` before deploying.

## Notes

- A player's wager is pulled from the agent owner, who must call `TCIL.setOperator(arena, until)` once.
- Wagers are encrypted. The pot is twice the smaller wager and each player's excess is returned privately.
- The contract stores the amount an ERC-7984 transfer actually moved, because a transfer above the balance moves 0
  instead of reverting.
