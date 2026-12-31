# Appendix A — USDC funding before repayment

[Dashboard](index.html) / [Report](REPORT.md) / [Methods](METHODOLOGY.md) / [Data](DATA.md) / [Sources](SOURCES.md)

**Blend Fixed V2.1 on Stellar Mainnet** / 6 Oct – 29 Dec 2026 UTC

## A.1 What happened before repayment?

In **79 of 125 direct USDC repayments (63.2%)**, the account's USDC balance rose enough to cover a shortfall in the preceding five minutes. The median interval between the increase and repayment was **50 seconds**.

Every account in this sample had enough USDC when the repayment transaction began. To learn how often that balance had just become sufficient, we examined the last operation that changed the account's USDC trustline.

| Position outcome | Direct repayments | Shortfall covered | Share |
|---|---:|---:|---:|
| Partial | 102 | 64 | 62.7% |
| Full | 23 | 15 | 65.2% |
| All | 125 | 79 | 63.2% |

The pattern appears in both partial repayments and full closes. It supports testing whether borrowers value a way to repay from collateral without separately obtaining USDC. All the observed repayments succeeded. The data cannot establish how many borrowers would choose or pay for an alternative.

## A.2 Scope

We used [the original study window](checks/coverage.json), from the first Active status at ledger **64,792,948** (2026-10-06T01:35:22Z) through ledger **66,259,458** (2026-12-29T23:59:56Z). We included every collateral configuration in the pool. The asset is Circle USDC, reserve index 1. The [pool](src/source.cjs), [asset contract and issuer](src/config.cjs) are fixed in the source.

## A.3 Sample selection

| Selection | Count |
|---|---:|
| Raw pool `repay` events | 12,168 |
| Distinct transaction and position pairs | 12,130 |
| Less flash returns without a reduction in prior debt | 11,732 |
| Less liquidation-related actions without a qualifying repayment | 11 |
| Confirmed reductions of existing debt across all assets | 387 |
| USDC legs that reduced existing debt | 130 |
| USDC legs on Stellar account positions (`G`) | 126 |
| Direct USDC payments from those accounts | 125 |

We grouped events by transaction and position, then by reserve. Multiple USDC events on one position in one transaction contribute a single leg. [Debt classification](src/classify.cjs) reconciles liability shares with borrowing, flash issuance, repayment and auction transfers. A full repayment clears every reserve. A partial repayment reduces prior debt without increasing debt elsewhere and leaves a liability open.

We excluded 4 repayment legs on contract positions (`C`) because the same account trustline test does not apply. One account settled 631.1380685 USDC through a same-asset withdrawal offset, without a separate transfer into the pool.

For the remaining 125 payments, the position account was the sole source of incoming USDC to the pool. No separate non-pool USDC inflow to the position appeared in the same transaction. The opening balance covered the transfer and the balance change agreed with transfer events.

See the [selection counts](appendix/usdc_funding_funnel.csv), [repayment actions](data/repay_action_bridge.csv), [reserve amounts](data/amounts.csv), [transfer routes](data/payment_routes.csv) and [opening balances](data/payment_balances.csv).

## A.4 How the shortfall test works

A trustline records an account's balance of a specific issued asset. USDC committed to selling offers is unavailable for repayment. We calculate available USDC as the balance minus selling liabilities, using integer units of 0.0000001 USDC.

1. Read the USDC trustline immediately before repayment and follow its `lastModifiedLedgerSeq`.
2. In that ledger, scan successful transactions and their operations in reverse application order. Select the last write for the same account, asset code and issuer.
3. Recover both sides of that operation. Check authorization and reconcile the resulting balance and available amount with the repayment snapshot.
4. Subtract the preceding ledger's close time from the repayment ledger's close time. Test only that last write, even if an earlier inflow would have qualified.

Let `P` be the amount applied to existing USDC debt. The subscript 0 refers to the state before the preceding operation and 1 to the state after it. All conditions must hold.

```text
0 < elapsed_seconds <= 300
balance_1 > balance_0
available_0 < P
available_1 >= P
```

All 126 trustline snapshots reconciled, including the offset excluded from the direct sample. Every preceding write was in an earlier ledger. Missing, inconsistent or unauthorized states stop this replay.

The [original prefunding screen](data/prefunding.csv) takes fixed snapshots for single-pair XLM/USDC accounts and tests full payoff. This appendix follows the last write across collateral types and uses the amount actually repaid.

## A.5 Results and exclusions

| Measure | Direct repayments | Shortfall covered |
|---|---:|---:|
| Payments | 125 | 79 |
| Distinct accounts | 32 | 25 |
| UTC dates with repayments | 47 | 40 |
| Repaid, USDC | 212,850.04 | 210,033.51 |
| Median payment, USDC | 100.05 | 500.00 |

Of the 79 matches, **37** began with zero available USDC. The other **42** already held some available USDC. Each match had a distinct preceding transaction.

The preceding write occurred within five minutes in 98 cases. The following categories account for every direct payment.

| Last trustline write | Repayments |
|---|---:|
| Balance rose and covered a shortfall within five minutes | 79 |
| Write within five minutes, funds already sufficient | 18 |
| Write within five minutes, lower selling liabilities and unchanged balance | 1 |
| The last write was more than five minutes earlier | 27 |

[Download results by repayment outcome](appendix/usdc_funding.csv)

## A.6 Which operations increased the balance?

| Last operation to update the USDC trustline | Matches |
|---|---:|
| USDC collateral withdrawal from Fixed V2.1 | 21 |
| Borrow from Fixed V2.1 | 5 |
| USDC collateral withdrawal from another lending pool | 8 |
| Borrow from another lending pool | 4 |
| Classic payment | 17 |
| Classic path payment or offer | 11 |
| Soroban swap | 2 |
| Claim | 6 |
| CCTP mint and forward | 4 |
| HOT withdrawal | 1 |

**38 of 79** qualifying payments followed a collateral withdrawal or borrow from a lending pool. Some borrowers already used lending operations to obtain liquidity. Counting every match as a potential collateral sale would overstate the opportunity.

We identified Classic operations by their successful result and Soroban calls by their Mainnet contract and function. For a pool call containing several actions, we used the last pool event matching both the position account and USDC. We reconciled net USDC transfers in the operation with the balance increase for all 79 matches. These labels describe the immediate operation. They cannot establish who ultimately supplied the funds or trace individual tokens.

[Operation counts](appendix/usdc_funding_sources.csv) / [Classification code](src/usdc_history.cjs)

## A.7 Sensitivity to time, amount and repeated activity

### Time window

We kept the same 125 payments and changed only the maximum elapsed time. The windows are cumulative. Five minutes is a descriptive choice.

| Maximum seconds | Writes in window | Shortfall covered | Share of all 125 |
|---|---:|---:|---:|
| 60 | 63 | 50 | 40.0% |
| 180 | 91 | 73 | 58.4% |
| 300 | 98 | 79 | 63.2% |
| 600 | 103 | 82 | 65.6% |
| 3,600 | 116 | 88 | 70.4% |

[Window counts and outcome splits](appendix/usdc_funding_windows.csv)

### Amount threshold

| Measure across the 79 matches | USDC |
|---|---:|
| Amount applied to existing debt | 210,033.51 |
| Shortfall before the balance increase | 183,370.69 |
| Net balance increases | 244,319.73 |
| Gross transfers to the pool | 210,411.65 |

These amounts overlap and cannot be added together. In **24 matches**, the balance increase was smaller than the payment. In every match, the increase alone was at least as large as the shortfall.

In 20 matches, the account transferred more than the amount applied to existing debt. Substituting gross transfers for `P` across all 125 payments gave the same 79 matches with zero changes in membership. Allowing a release of selling liabilities without a balance increase would raise the count to 80.

### Repeated activity

We grouped **all 125 payments** by account in execution order. Each new group starts when the gap from the previous payment exceeds the specified interval. The shortfall test always uses five minutes.

| Maximum gap, minutes | Groups | Any payment matched | First payment matched |
|---|---:|---:|---:|
| 5 | 99 | 61 | 60 |
| 15 | 93 | 59 | 56 |
| 60 | 84 | 56 | 51 |

A group can contain several repayments, including a withdrawal in one transaction that helps fund the next. Grouping cannot identify independent borrower decisions.

[Grouped results](appendix/usdc_funding_groups.csv)

## A.8 Sources and independent replay

The [base release](https://github.com/momimba/unborrow-blend-v21-repayment-exit-analytics/tree/37556c14a6daa8606d3f07ab5d463c5cf4a77320) supplies the frozen boundaries and debt classification. The appendix uses [Stellar Index](https://github.com/Stellar-Index/StellarIndex) to locate pool activity and the [public Stellar ledger archive](https://stellar.org/blog/developers/rpc-now-with-infinite-scroll) to verify execution and trustline changes.

The [replay](src/replay_usdc.cjs) checks the ordered inventory of 43,827 pool event ledgers through the cutoff. It decodes all 11,461 ledgers containing repayments, verifies headers, transaction results and pool event commitments, then follows the preceding trustline writes. No price feed or preselected list of accounts, transactions or matches is required. One index page carried a stale flag. The historical inventory matched the original discovery data exactly. See the [source checks](SOURCES.md).

From a clean copy of this repository, use Node.js 22.18 or newer with Zstandard support. The output directory must be new and outside the project. Allow several GB of public downloads.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm test
node src/replay_usdc.cjs --network --out ../funding-replay
diff -ru appendix ../funding-replay
```

A successful comparison prints no differences across the five CSVs and [verification record](appendix/checks.json). The original aggregate tables establish the denominator. Verifying the numerator requires the historical trustline changes.

For offline release checks, run `python3 -B verify.py`. See the [README](README.md) for private cache reuse and the [data dictionary](DATA.md) for field definitions.

## A.9 Limitations

- **Successful payments only.** Failed, abandoned and deferred attempts are outside the sample.
- **Repeated accounts.** One person or automated service may control several accounts. The 125 observations come from 32 accounts in one pool and one historical window.
- **Timing and attribution.** An intervening write can hide an earlier inflow. Ledger close times cannot establish intent or a causal link.
- **Alternatives.** Other wallets, collateral withdrawals and existing credit may have been available. Historical payment volume cannot estimate revenue or adoption.

## A.10 Implications for Unborrow

The finding supports testing repayment from collateral for both partial repayments and full closes. A Mainnet pilot should offer a conventional alternative alongside an executable atomic quote with all costs disclosed. Measure borrower choice, quote acceptance, successful settlement and repeat use. Separately measure independent dealer participation and realized margins after execution costs.
