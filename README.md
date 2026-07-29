# zero-fee blockchain transaction research

independent research project (aug 2025 - jan 2026) into whether truly zero-fee, instant
transfers between web3 wallets and bank accounts are possible, and if so, where the cost
actually goes. every fintech and exchange charges for instant transfers; this repo digs
into why, by implementing the two patterns people actually use to get "zero fee" ux and
measuring the real gas cost of each instead of guessing.

the short answer: the fee doesn't disappear. it either shifts to a party willing to
sponsor it, or gets absorbed by a custodial ledger that only touches the chain
occasionally. both patterns are implemented and tested here.

## what's here

### `GaslessRelay.sol`: cost-shifted transfers (meta-transactions)

the sender signs an EIP-712 `TransferAuthorization` off-chain (an ERC20 amount, a
recipient, a nonce, a deadline) and never submits a transaction. a relayer collects that
signature and calls `relayTransfer`, which verifies it on-chain and moves the tokens via
`transferFrom`. the relayer pays the gas.

this is the same shape as ERC-2771 / GSN-style meta-transactions. the sender's cost is
genuinely zero, the relayer's isn't. someone (an app, a sponsor) has to be willing to
eat that cost, same as any "fee-free" consumer app eats payment processing costs
somewhere in its margins.

### `SettlementPool.sol`: custodial ledger with batched settlement

users deposit into the pool once (on-chain, costs gas). after that, transfers between
depositors are signed EIP-712 `SettlementInstruction`s that update an internal
`balanceOf` mapping. a designated operator periodically applies a batch of these in one
`settleBatch` transaction. withdrawing back to a real wallet balance costs gas again.

this mirrors how instant transfers actually work at exchanges and fintechs like wise or
strike: an internal ledger updates in real time, and the chain (or a bank's ledger) only
gets touched for deposits, withdrawals, and periodic settlement, not per transfer.

## results (measured with `npx hardhat test`, not estimated)

| flow | on-chain txs for 9 transfers | total gas | who pays |
|---|---|---|---|
| naive: each user sends their own ERC20 `transfer` | 9 | 310,290 | every sender, individually |
| `GaslessRelay.relayTransfer`, per transfer | 1 | ~90,000 | the relayer only, sender pays 0 |
| `SettlementPool.settleBatch`, 9 signed instructions | 1 | 356,351 | the operator only, senders pay 0 |

a finding that didn't match my assumption going in: batching the 9 transfers into one
`settleBatch` call costs *more* total gas (356,351) than 9 separate on-chain transfers
(310,290), about 15% more. verifying an ECDSA signature and touching a fresh nonce slot
per instruction isn't free, and it adds up to more than the plain ERC20 storage writes a
direct transfer does. batching alone doesn't make the crypto verification cheaper.

the actual value of the settlement pool isn't lower total gas, it's that the entire
gas bill for 9 transfers is paid once, by one party (the operator), instead of being
split across 9 different wallets that each need their own ETH for gas. that's the real
mechanism behind "instant, fee-free" transfers in production fintech apps: trust is
moved off-chain onto an operator's ledger, and the chain is only the settlement layer,
not the transfer layer. a fully trustless version of the same idea (verifying every
individual transfer's signature on-chain, which is what this contract does) doesn't
get that gas discount, because it isn't taking on the operator's counterparty risk.

full gas breakdown per method is in the hardhat gas reporter table printed by the test
run (see below).

## running it

```bash
npm install
npx hardhat compile
npx hardhat test
```

requires node 18 or 20 (hardhat 2's gas reporter and toolchain warn on newer majors).

## why "zero fee" is the wrong framing

both contracts prove the same underlying point: a blockchain transaction's cost is
determined by the EVM work it does, not by who's asking for it. "zero fee" products
don't eliminate that cost, they choose who pays it and when:

- **gasless relay**: the cost is paid by a relayer/sponsor, per transaction, immediately.
- **settlement pool**: the cost is paid by an operator, batched, amortized across
  however many off-chain transfers happen between settlements, and traded against
  giving up per-transfer trustlessness.

neither pattern gets you to an actual zero total cost. they get you to zero cost *for
the end user*, which is what "zero fee transfers" marketing actually means in practice.
