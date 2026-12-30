# Two XLM / USDC closes totaling 3,707.53 USDC

[Report](../REPORT.md) / [Exact amounts](metrics.json) / [Scenarios](scenarios.csv) / [Dealer spreads](dealer.csv)

**Neither close establishes a price advantage for Unborrow.** With equal exchange access and zero dealer profit, the modeled staged exit left 0.0338 XLM more across both positions. The more relevant question is what it would cost to lock in the collateral spend in advance.

## Observed funding and withdrawal

Both accounts held zero USDC at 60 and 5 minutes before repayment. Selling free XLM and the permitted collateral withdrawal in one step at the oracle price would have fallen short. During the last five minutes, ordinary Stellar Classic payments brought in **3,746.4290673 USDC**. The accounts repaid **3,707.5321698 USDC** and retained **38.8968975 USDC**. Both had enough at payment time. The combined debt five minutes earlier was 3,707.4634911 USDC, matching the [original screen](../data/historical_screen.csv). Debt shares fell to zero in every reserve.

Within five minutes after repayment, borrowers withdrew **52,230.7463891 XLM**. Net [network fees](https://developers.stellar.org/docs/learn/fundamentals/stellar-data-structures/events) after refunds were 0.0190946 XLM for repayment and 0.0046013 XLM for withdrawals. Other fee payers paid 0.0000500 XLM on incoming transfers. Borrowers received 52,230.7226932 XLM after their own fees and used 3,707.5321698 USDC of outside funding. Its ultimate source, purchase price, off-chain fees, duration and realized slippage are unknown.

## A common endpoint

Each calculation starts with one position and its own market just before repayment. It ends with zero debt, no collateral left in Blend, all remaining XLM free and spent outside USDC restored. We measure the increase in free XLM from collateral after fees. The initial wallet and unspent USDC surplus sit outside the comparison. The two positions never share one liquidity snapshot.

Collateral at payment-time pool indices was 52,230.7463700 XLM. The actual later withdrawals returned another 0.0000191 XLM. The model fixes prices and indices within each case and consumes available depth only once. Before repayment the accounts could withdraw 8,890.8259051 XLM in total. Neither could raise enough USDC in one step this way.

| Route | Collateral cost (XLM) | Borrower network fees (XLM) | Free balance (XLM) |
|---|---:|---:|---:|
| Repurchase the USDC spent after withdrawing XLM | 30,817.1315 | 0.02391 | 21,413.5909 |
| Release and sell XLM in stages | 30,817.1315 | 0.07000 | 21,413.5448 |
| Flash borrow XLM and swap directly on Soroban | 30,901.1293 | Unknown | ≤ 21,329.6171 |
| Unborrow with zero extra dealer cost | 30,817.1317 | 0.10362 | 21,413.5110 |
| Unborrow with extra dealer cost of 10 bp of debt | 30,847.9775 | 0.10362 | 21,382.6653 |

### Prefunding

USDC receipts and collateral withdrawals were observed. Buying back the spent USDC at historical market prices is a modeling step for comparability. The cost of the temporary capital is set to zero. No extra transfer of the remainder is assumed.

### Staging

Sell withdrawable XLM for the most USDC that can repay a whole number of debt-share units. After each repayment, recalculate shares, withdrawal capacity, minimum collateral, XLM availability and [position health](https://github.com/blend-capital/blend-contracts-v2/blob/c19abee5b9be4f49e0cda9057e87d343e5dcc095/pool/src/pool/submit.rs#L164-L196). Starting with zero USDC, both positions required three sales each. Every step has a separate withdrawal, sale and repayment, followed by a final withdrawal of the remainder. Using only 80% of permitted withdrawal capacity raised total sales from six to seven.

### Flash route

Under [Blend rules](https://github.com/blend-capital/blend-contracts-v2/blob/c19abee5b9be4f49e0cda9057e87d343e5dcc095/pool/src/pool/submit.rs#L70-L150), status and utilization allowed an XLM flash loan of this size. The model sells the temporary XLM for USDC, repays the old debt and offsets the XLM return against withdrawal. The pool charges no separate premium. Rounding adds 0.0000002 XLM.

A direct constant-product Soroban pool takes a 10 bp input fee (30.9011 XLM). Size impact adds 61.1678 XLM, or 19.85 bp against the pre-trade price. Even before network fees, the balance is 83.93 XLM below staging. Execution would need a compatible contract, permission to debit USDC and an available route. [Untangled Loop](https://docs.untangled.finance/docs/Loop/How-it-works/) describes a similar mechanism. Support for these two ordinary account positions at the time is unverified. Other Soroban routes have unknown historical prices and depth. Refinancing into a new loan would leave debt outstanding.

### Fee assumptions

For each position we use its net repayment fee, average withdrawal fee and median fee on single-operation Classic Strict Receive swaps before the snapshot (625 observations in total). Unborrow repays the debt and pays XLM to the dealer atomically. The borrower then withdraws the remainder separately.

The Guard fee proxy is the median of 15 controlled V2.1 closes in `docs/evidence/rfq-v21.json`, 0.0502973 XLM per position, plus the residual withdrawal. This is a Testnet reference. Mainnet Guard cost is unknown. Using the highest fee in the series, 0.2957751 XLM, widens the gap behind staging to 0.5248 XLM. Unborrow protocol fees and dealer profit are set to zero.

## Historical liquidity

We used [archived Stellar records](https://stellar.org/blog/developers/rpc-now-with-infinite-scroll) from two short windows and confirmed prior reserves from the first subsequent change. The market state is taken at the beginning of each repayment ledger. No present-day quotes enter the comparison.

For the [direct Classic route](https://developers.stellar.org/docs/build/guides/transactions/path-payments), we recovered the pool reserves and **part of the order book**. Prior state confirms 75 XLM bids existed before the relevant ledger. We used the old values at the first change in the following five minutes, excluding later arrivals. Twelve bids across the two cases were enough. Restricting the evidence window to one minute produced the same result. Unchanged offers may be invisible.

Following [CAP-0038](https://github.com/stellar/stellar-protocol/blob/master/core/cap-0038.md), each step compared the book with the native pool including its 30 bp fee. Book and pool depth were kept separate. The book won every base-case step and had no separate exchange fee. Unlimited size at the best visible prices would cost 30,802.6809 XLM. Accounting for depth cost 30,817.1315 XLM. **Modeled slippage was 14.4506 XLM, or 4.69 bp.** The native pool alone would require 30,963.2813 XLM.

For the direct Soroban pool we checked 138 swaps under the constant-product formula with an input fee. All amounts matched an exact-in or exact-out calculation. Concentrated liquidity, other pairs, centralized exchanges and historical dealer quotes could not be fully recovered. Actual execution at the modeled prices remains unproven.

## Dealer break-even

For each debt `D`, the dealer's minimum payout in XLM is `Q(D + K) + g`. The conversion function `Q` uses depth. `K` covers capital, transfers, risk and rebalancing in USDC. `g` is the swap network fee in XLM. Any unused repayment allowance returns to the dealer. Actual risk charges and required profit are unknown.

| Cost K (bp of debt) | Minimum payout (XLM) | Premium over depth-adjusted cost (bp) | Borrower balance vs staging (XLM) |
|---:|---:|---:|---:|
| 0 | 30,817.1317 | 0.00007 | −0.0338 |
| 1 | 30,820.2163 | 1.001 | −3.1184 |
| 10 | 30,847.9775 | 10.009 | −30.8795 |
| 25 | 30,894.2460 | 25.023 | −77.1481 |

At zero `K` the payout includes 0.0002100 XLM of dealer network costs. We calculated the thresholds independently and then summed them. The floor is **+4.69 bp** against the best visible price and **−20.16 bp** against the prior oracle (30,879.3845 XLM). An oracle difference alone says nothing about profit.

The aggregate payout ceiling for parity with staging is 30,817.0979 XLM. A break-even dealer could match or improve on staging in one case out of two, and could match both alternatives in neither. With `K = 10 bp` and an assumed 11 bp dealer hedge-price advantage, both comparisons pass on both positions. That advantage is hypothetical.

**Timing matters.** If the borrower's rate worsens by 25 bp after the first sale, a locked zero-cost dealer payout leaves 54.92 XLM more than staging. A 25 bp improvement leaves 54.71 XLM less. In a separate calculation five minutes earlier, holding prices fixed within that snapshot, staging led by 9.97 XLM. The earlier run recomputes debt, collateral and the historical market while keeping network fee estimates fixed. One of six sales uses the native pool. The dealer sells XLM in one block here. Splitting that sale might also affect the ranking. None of these sensitivities measures realized savings.

## Pool status and Guard scope

- Both closes occurred under [Admin Active (0)](https://docs.blend.capital/pool-creators/tutorial-setting-up-a-pool), which permitted borrowing. On Ice restrictions did not apply.
- One episode had a completed liquidation before closing. No auction was active at the tested snapshots. Previously transferred collateral is outside the exit cost. Excluding that episode leaves a single close. These observations cannot establish liquidation prevention.
- In the reviewed Unborrow revision `2d80c66`, the V2.1 interface targets Testnet and requires status 1, zero USDC, an eligible position, signatures and fee coverage. Prefunding also breaks the zero-USDC condition. The deployed Guard checks authority, market binding, expiry, expected shares, the cap, exact payout and clearance of the specified debt reserve. It does not independently validate pool status at execution or check all other reserves. This study checks all reserves. The separate research Guard Active accepts 0 and 1. No evidence shows that such a Mainnet service was available for these closes.
- Relevant files are `lib/exit/market.ts`, `lib/exit/position.ts` and `contracts/close_quote_guard/src/lib.rs`. The Testnet USDC index is 3. The historical Mainnet index is 1. The Testnet instance cannot be reused unchanged.

## Verification

Run `python3 -B src/strict_checks.py` from the package root for offline aggregate checks. With the [replay prerequisites](../README.md), `node strict/replay.cjs --network` performs a targeted public read. It uses the original aggregates, a bounded scan of pool index pages, archive share checks and the five-minute debt control. A stale index or pages beyond the search bound stop the replay. It skips a new full-period collection. The hour lookback and earlier liquidation marker come from the original aggregates. Only grouped outcomes are included.
