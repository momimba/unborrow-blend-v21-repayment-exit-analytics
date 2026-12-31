# Unborrow: Blend V2.1 Repayment & Exit Analytics

**Blend Fixed V2.1 on Stellar Mainnet**

6 Oct – 29 Dec 2026 UTC

[Dashboard](index.html) / [Appendix A](APPENDIX.md) / [Methods](METHODOLOGY.md) / [Data](DATA.md) / [Dune guide](DASHBOARD.md) / [Sources](SOURCES.md)

## What the history shows

**387 repayments reduced existing debt across 50 positions.** They accounted for 3.19% of the 12,130 position actions containing a `repay` event. Of these, 168 cleared all reserves and 219 left debt outstanding. Using pre-payment oracle prices gives an estimated **842,004.48 USD** in repayments, including 406,916.30 USD in final payments and 435,088.18 USD in partial payments.

One position accounted for **58.5% of full repayment volume in USD**. A position is a pool key. One person may control several keys.

For Unborrow, we examined ordinary Stellar accounts (G) with only XLM collateral, only USDC debt and no other deposits. They recorded **10 closes across 9 positions**. We found 0 withdrawals of prior collateral in the closing transactions. Including the next five minutes raises that count to 9 closes with a withdrawal.

**2 closes totaling 3,707.53 USDC passed the strict screen.** At both 60 and 5 minutes before payment, the accounts held zero USDC. Selling all free and immediately withdrawable XLM in one step at the oracle price would have fallen short. Five minutes before payment, the pool was in Admin Active status (0) in 2 cases.

By the start of the repayment transaction, USDC balances covered 10 of 10 closes. In 2 of 2 strict matches, Stellar Classic payments brought in USDC during the final five minutes. A fixed-price model also allows 2 staged exits. **Demand for Unborrow remains unmeasured.** We still need to test whether borrowers will pay to lock in a price and settle in one transaction, how dealers compete and what margin they can earn.

## Observation window

The [Blend announcement](https://github.com/blend-capital/blend-contracts-v2/discussions/64) gives 30 September for contract release and 6 October at 03:00:02 UTC for activation. Lending began earlier that day. The pool first moved from On Ice (3) to Active (1) at **01:35:22 UTC on 6 October**, [ledger 64792948](https://horizon.stellar.org/ledgers/64792948). The first `borrow` appeared at [01:37:37](https://horizon.stellar.org/ledgers/64792975). The [03:00:02 ledger](https://horizon.stellar.org/ledgers/64793964) contains a Backstop `distribute` event with no pool status change. Starting there would miss 3 draws and 1 partial XLM repayment. USDC results are unchanged. See [activation evidence](checks/activation.json) and [status history](data/status.csv).

**Cutoff verified.** [Ledger 66259458](https://horizon.stellar.org/ledgers/66259458) closed at 2026-12-29T23:59:56Z. Its hash links to the [next header](https://horizon.stellar.org/ledgers/66259459) on 30 December.

## Debt outcomes and financing

The unit is one pool position in one transaction. We compare integer debt shares in `Positions.liabilities` across XLM, USDC and EURC immediately before and after execution. An auction filler can repay newly assumed debt at once. With no debt of its own beforehand, that payment settles a liquidation.

| Action outcome | Repay events | Actions | Positions | Same-position flash | Other flash only |
|---|---:|---:|---:|---:|---:|
| Full repayment | 168 | 168 | 34 | 0 | 0 |
| Partial repayment | 254 | 219 | 36 | 16 | 0 |
| Flash return without prior-debt reduction | 11,732 | 11,732 | 33 | 11,732 | 0 |
| Liquidation settlement by filler | 14 | 11 | 7 | 0 | 8 |
| Unclassified | 0 | 0 | 0 | 0 | 0 |
| **Total** | 12,168 | 12,130 | 87 | 11,748 | 8 |

An action has one outcome. A position can make several payments. Of 50 paying positions, 14 made only full payments, 16 only partial ones and 20 both.

Partial actions contained 238 events against prior debt and 16 flash returns. In total, 12,168 events grouped into 12,149 reserve legs and 12,130 position actions. At reserve level, 406 events reduced prior debt, 11,748 repaid flash principal without reducing prior debt in that reserve and 14 settled liquidations. In 13 partial actions, an entire reserve was cleared while debt remained elsewhere. Compare the [event counts](data/repay_event_bridge.csv) and [action counts](data/repay_action_bridge.csv).

![Debt outcomes by flash-loan marker](charts/01-funding.svg)

**Flash financing is a separate dimension.** Of 11,863 Fixed V2.1 `flash_loan` issues, 11,731 had zero position debt on both sides of the transaction. 115 had no `repay` for that position. Flash markers coincided with 16 partial repayments and 0 full closes. In the mixed actions, the old debt was repaid in another asset, worth about [43.83 USD](data/mixed_flash.csv). [New flash issues](data/flash_issuance.csv) are reported separately.

**Liquidations.** The pool opened 11 user auctions and recorded 13 fills on 9 positions. Of the fill transactions, 11 contained `repay` and 8 carried a flash marker. In 0 of the 13 fills, the liquidated position ended with zero debt. A further 58 fills concerned interest. See [auction types](data/auction_types.csv) and [transferred liabilities](data/liquidation_amounts.csv).

### How the debt originated

| Start of the debt episode | Payments | Full | Partial | Positions | Flash at payment | Est. USD |
|---|---:|---:|---:|---:|---:|---:|
| Ordinary draw | 358 | 163 | 195 | 45 | 0 | 839,953.03 |
| Residual flash debt | 17 | 0 | 17 | 2 | 16 | 54.19 |
| Debt taken in liquidation | 8 | 4 | 4 | 2 | 0 | 1,940.65 |
| Mixed opening | 4 | 1 | 3 | 1 | 0 | 56.61 |

Debt acquired in a liquidation and paid in a later transaction is prior debt at the next transaction boundary. Restricting the sample to episodes opened by `borrow` without taking liquidation debt leaves 358 payments on 45 positions, about 839,953.03 USD. Even here, a [transfer from the position](data/payment_routes.csv) cannot establish who owned the funds.

### Funds at transaction start

| Payment | Actions | Covered, no prior inflow | Inflow, initially short | Inflow, already covered | Withdrawal offset | Unknown balance |
|---|---:|---:|---:|---:|---:|---:|
| Full | 168 | 98 | 41 | 28 | 1 | 0 |
| Partial | 219 | 167 | 50 | 1 | 1 | 0 |

An inflow must be in the same asset and precede the position's first transfer to the pool. In 69 full closes, the sender also emitted `withdraw` outside Fixed V2.1. With an offset, repayment and withdrawal of the same asset enter the net transfer. Signals can overlap across assets and with flash loans. A sufficient opening balance says nothing about earlier funding. See [token flows](data/payment_balances.csv) and [action indicators](data/funding_indicators.csv).

**Before the transaction.** In **79 of 125 direct USDC repayments (63.2%)**, a balance increase covered a shortfall in the preceding five minutes. Of these, 64 reduced debt without closing the position. [Appendix A](APPENDIX.md) examines the last trustline write across collateral types and tests alternative time windows. These successful payments show a recurring funding step. They cannot establish willingness to pay to remove it.

## Repayment volume and loan sizes

| Asset | Raw events | Full | Partial | Positions | Full tokens | Partial tokens | Total tokens | Est. USD |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| XLM | 5,916 | 132 | 82 | 18 | 3,011,932.96 | 1,611,745.99 | 4,623,678.96 | 551,070.21 |
| USDC | 5,662 | 24 | 106 | 34 | 54,902.51 | 158,583.96 | 213,486.46 | 213,656.43 |
| EURC | 590 | 12 | 31 | 15 | 7,493.99 | 61,815.12 | 69,309.11 | 77,277.84 |

Each reserve payment inherits the outcome of the whole position. A final payment can be a small fraction of the original draw. Payments include interest. See the [seven-decimal amounts](data/amounts.csv) and [funding breakdown](data/asset_funding.csv).

There were 195 [nonzero debt episodes](data/loan_episodes.csv) across 58 positions, including residual flash debt and liabilities taken on in liquidations. At the cutoff, 27 episodes were still open. Payments occurred in 186 episodes. A close-to-open ratio would ignore the unequal time available to repay.

| Asset | Draws | P25 | Median | P75 | P90 | Median opening debt | Median payment |
|---|---:|---:|---:|---:|---:|---:|---:|
| XLM | 167 | 8,428.84 | 18,328.75 | 42,778.00 | 45,125.00 | 40,000.00 | 17,575.67 |
| USDC | 229 | 30.00 | 200.00 | 1,200.00 | 5,000.00 | 90.00 | 100.00 |
| EURC | 93 | 80.00 | 500.00 | 1,659.54 | 3,807.86 | 80.00 | 172.69 |

Each draw is one tranche. Opening debt is the balance after the first transaction of a `borrow` episode. USDC draws totaled 23,966,629.98 USDC. One position accounted for 98.93%. Removing it leaves 256,604.98 USDC. A balance on a given date measures a different quantity. See [size bins](data/loan_size_bins.csv) and [quantiles and concentration](data/loan_size_summary.csv).

![USDC draws and payments by size](charts/03-usdc-sizes.svg)

## Timing and repeat activity

| UTC month | Repay events | Full | Partial | Paying positions | G pair closes | Est. USD repaid |
|---|---:|---:|---:|---:|---:|---:|
| 6–31 Oct | 5,214 | 14 | 43 | 14 | 4 | 148,236.87 |
| Nov | 4,783 | 16 | 54 | 26 | 2 | 121,775.99 |
| 1–29 Dec | 2,171 | 138 | 122 | 25 | 4 | 571,991.62 |

![Weekly full and partial repayments](charts/02-weekly.svg)

In 97 of 168 cases, the debt was open for at most five minutes. **41 closes** followed a draw in a separate transaction in the same ledger. Those closes came from 1 position and accounted for **58.5% of closing value**. Requiring prior-ledger debt leaves 127 closes worth 168,697.30 USD. The main measure uses transaction boundaries and includes fast cycles.

In 35 closes the final payment was below $1, including 34 after earlier partial payments. Requiring more than five minutes and at least $1 leaves 65 closes on 23 positions. These are sensitivity tests. See [debt age](data/closure_age.csv), [thresholds](data/closure_sensitivity.csv) and [concentration](data/concentration.csv).

The top three positions contributed 89.43% of final payment value in USD. Contract accounts (C) made 43 closes across 2 positions. A stricter sample retains 56 closes on 16 positions. It requires ordinary accounts (G), a `borrow` origin, more than five minutes of debt, a final payment of at least $1 and no liquidation participation on either side during the episode. Account control remains unknown.

## Collateral withdrawals

| Window | Pool | USDC among debts | XLM / USDC only, G | Pool closes excluded |
|---|---:|---:|---:|---:|
| Same transaction | 55/168 (32.7%) | 1/24 (4.2%) | 0/10 (0.0%) | 0 |
| All collateral, same transaction | 53/168 (31.5%) | 0/24 (0.0%) | 0/10 (0.0%) | 0 |
| Through 5 minutes | 87/168 (51.8%) | 17/24 (70.8%) | 9/10 (90.0%) | 0 |
| Through 1 hour | 88/168 (52.4%) | 18/24 (75.0%) | 9/10 (90.0%) | 0 |
| Through 24 hours | 103/150 (68.7%) | 18/24 (75.0%) | 9/10 (90.0%) | 18 |

The denominator includes only closes observable through the end of each window. Rows overlap.

Repeated closes matter. Same-transaction withdrawals appeared on **4 of 34 positions** (11.8%) and represented 23.1% of final payment USD. Including the next five minutes raises coverage to 27 of 34 positions and 37.3% by value. These amounts measure debt repaid. Collateral values are outside this metric. The broader ±5 minute check also includes earlier withdrawals and possible reborrowing. See [window definitions and denominators](data/closure_windows.csv).

![Withdrawals of existing collateral](charts/04-withdrawals.svg)

## Which Unborrow scenarios can be tested?

**1. Close the debt and release XLM.** Of 130 USDC payments, 24 cleared every reserve. The single-pair G accounts recorded 37 payments across 16 positions. There were 27 partial payments and 10 full closes across 9 positions. Final payments totaled 13,034.7434729 USDC. The largest position accounted for 67.55%. In 7 cases the episode lasted more than a day. There were 0 same-transaction XLM withdrawals. Including the next five minutes yields 9 of 10 closes across 8 positions.

**2. Replace upfront USDC.** We estimated how much XLM could be withdrawn while the debt was open. We checked the authorized USDC balance, master-key threshold and a fee buffer, then tested whether free XLM plus the permitted withdrawal could pay off the debt at oracle prices. The columns sample different moments before payment and overlap.

| Screen among G pair closes | 60 min before | 5 min before | Transaction start |
|---|---:|---:|---:|
| Single pair at payment | 10 | 10 | 10 |
| Same debt already open, position and market observable | 7 | 8 | 10 |
| Required withdrawal would breach health or minimum collateral | 5 | 5 | 6 |
| Also zero USDC on an authorized trustline | 4 | 3 | 0 |
| Also passes signing threshold and fee buffer | 4 | 3 | — |
| Still short after adding free XLM | 4 | 2 | — |

A dash marks an additional zero-USDC test omitted at transaction start. At five minutes, 2 of the episodes had yet to begin. At one hour, 3 had yet to begin. Requiring all conditions at both horizons and an unchanged position leaves 2 closes, including 1 with a prior liquidation fill in the same episode. Adding Active status (1) at both horizons leaves **0**. This tests the effect of an eligibility rule. A status match alone cannot make the Testnet configuration usable on Mainnet.

Five minutes before closing, the USDC balance was zero in 5 of 10 observations. In 7 closes the balance increased in the last five minutes. Its ultimate source can remain unknown. See [balances](data/prefunding.csv), [observed inflows](data/prefunding_routes.csv) and [intersections](data/historical_screen.csv).

**A similar shortfall precedes partial payments.** Across all 37 pair payments, 7 on 6 positions passed both snapshots. These include 2 closes and 5 partial payments. The partial payments alone totaled 5,423.00 USDC. Before each of these partial payments the account held too little USDC for a full payoff. A funding gap alone cannot reveal an intention to close. Compare [outcomes under the same screen](data/historical_screen.csv).

**Exchange price sensitivity.** With pool rules fixed, a 1% improvement in USDC per XLM leaves 2 short at both horizons. The counts at 5% and 20% are 2 and 2. At the oracle price, excluding episodes with prior liquidation leaves 1. These [price scenarios](data/price_sensitivity.csv) measure headroom. Executability at those prices was outside this test.

![Account screen before full repayment](charts/05-unborrow.svg)

**3. Avoid several steps.** Earlier partial payments occurred in 5 of the 10 episodes. In 1 case, a partial payment, an XLM withdrawal and a full close occurred within one hour. Requiring a final payment of at least $1 leaves 0. The [sequence](data/closure_patterns.csv) does not identify how each step was funded or whether a swap was intended.

To compare with the staged route in `docs/market-fit.md`, the [first model](data/staging_model.csv) starts with **zero USDC**. Each round uses only withdrawable XLM and recalculates debt. Using the five-minute states for both-horizon matches, 0 could close in two sales, 2 in three and 0 in four to twelve. With a 5% sale-price haircut the model clears 2 of 2. Prices and indices stay fixed within each run. This exercise omits fees and depth. Its results are excluded from actual repayments.

**4. Close when new borrowing is restricted.** During On Ice periods after activation, 1 of 5 repayments cleared all debt. The pool recorded 0 prior-debt payments in USDC, 0 G pair closes and 0 pool flash issues. The earlier Testnet example provides no evidence of Mainnet dealer use in these [status intervals](data/status.csv).

### Two closes with a shortfall at both snapshots

In the final five minutes the accounts received **3,746.4291 USDC**. They repaid 3,707.5322 and retained 38.8969 USDC. Both withdrew all collateral after closing. The repayments and withdrawals cost 0.0236959 XLM in network fees. The cost of acquiring that USDC is unknown.

**Modeled comparison.** Every route ends with zero debt, the remaining XLM outside Blend and any spent outside capital replenished. Each close uses its own historical prices and available amounts just before repayment. The table sums the two results. Staging took three modeled sales per position. The Unborrow dealer covers the payment and conversion at zero profit.

| Route | Borrower network fees (XLM) | Free XLM from collateral |
|---|---:|---:|
| Prefund USDC, then sell XLM to restore it | 0.02391 | 21,413.5909 |
| Release and sell XLM in stages | 0.07000 | 21,413.5448 |
| Unborrow, then withdraw the balance | 0.10362 | 21,413.5110 |

With identical exchange access, the modeled Unborrow route left borrowers **0.0338 XLM less** than staging. A further dealer cost of 10 bp of debt widened the gap to 30.88 XLM. Both closes occurred under **Admin Active (0)**. One episode had a prior liquidation. The V2.1 Testnet interface reviewed here requires status 1. Dealer profitability and willingness to pay for a locked price remain unknown.

See the [historical exit analysis](strict/METHOD.md) for flash liquidity, break-even spreads and Guard constraints, with [route sensitivities](strict/scenarios.csv) and [dealer scenarios](strict/dealer.csv).

### Starting from open positions

To include loans without later payment, we took 84 midnight UTC snapshots. We counted each G position once, at its first open single-pair observation. This gave **24 positions**. Follow-up remained within the same continuous debt episode. The last column shows closes over fully observed positions among those constrained at entry.

| Days | Full window | Censored | Closed by payment | Partial only | Open, unpaid | Other zero-debt exit | Constrained at entry |
|---|---:|---:|---:|---:|---:|---:|---:|
| 1 | 24 | 0 | 1 | 1 | 22 | 0 | 1/14 |
| 7 | 23 | 1 | 1 | 3 | 19 | 0 | 1/14 |
| 30 | 20 | 4 | 4 | 10 | 6 | 0 | 2/11 |

Within seven days, 0 of 9 positions with an initial withdrawal available closed, versus 1 of 14 constrained positions. Wallet balances at entry were outside this test. Intraday episodes can fall between snapshots and longer horizons exclude recent entries. The groups are too small and heterogeneous to estimate the effect of a constraint on the decision to repay. See [midnight positions](data/open_midnights.csv) and [follow-up horizons](data/first_observed_pair.csv).

![Open positions and later repayment](charts/07-open-positions.svg)

## Dealer Economics

**History.** 168 of 387 repayments cleared all debt. Both strict closes (3,707.53 USDC) used incoming funds. At historical prices, modeled staging left 0.0338 XLM more in total than Unborrow with no dealer overhead or margin.

**Dealer model.** [10 separate snapshots of indicative quotes](SOURCES.md#dealer-economics) covered six debt sizes on 29–30 December 2026. Matching staged cost implied a dealer loss in **all 60 direct Classic comparisons**. Depending on debt size, the median premium over staging was **1.50 to 2.46 basis points (bp) of debt** for dealer break-even or **6.51 to 7.47 bp** for a 5 bp net margin. At a 5 bp opening premium, **0 of 234** synchronized scenarios combined borrower savings and dealer profit.

**Mutual benefit.** Cheaper hedging could let a dealer quote above break-even yet below the borrower’s best feasible exit cost after fees. Willingness to pay extra for a locked price remains unproven.

**Before Mainnet**, compare firm quotes with prefunding and staging at the same time and endpoint. Verify Guard eligibility, zero debt across all reserves, funding costs, hedge slippage after settlement, expiries and acceptance.

## Reconciliation with the earlier study

The comparison uses Unborrow's local `docs/market-fit.md`, `docs/market-fit/method.md`, `history.json` and `snapshot.json`. This table covers USDC in Fixed V2.1 only. The indented rows partition the first interval. The last interval is disjoint.

| Window | Repay events | Flash USDC, zero to zero | Prior debt reduced | Full | Partial | Pair closes | USDC repaid |
|---|---:|---:|---:|---:|---:|---:|---:|
| 15–20 Dec, full window | 263 | 240 | 23 | 3 | 20 | 2 | 28,523.62 |
| ↳ Previously unclassified | 211 | 189 | 22 | 3 | 19 | 2 | 28,516.40 |
| ↳ Previously checked | 52 | 51 | 1 | 0 | 1 | 0 | 7.22 |
| 21–26 Dec, separate | 71 | 67 | 4 | 1 | 3 | 1 | 5,014.77 |

We reproduced 263 `repay` events on 13 positions and 58 XLM withdrawals. Within ±300 seconds, 11 events matched on 4 positions, with 0 same-transaction matches. **The earlier work left 211 events unclassified.** These now resolve to 189 flash returns with zero USDC debt at both boundaries, 19 partial repayments and 3 closes. Of those closes, 2 meet the single-pair definition. Across 29 previously reported measures, 0 differed. See [exact windows](data/market_fit_windows.csv) and [measure-by-measure checks](data/market_fit_reconciliation.csv).

At [ledger 66172327 on 24 December](https://horizon.stellar.org/ledgers/66172327), V2.1 had 23 USDC debt positions, 10 single-pair G positions and 6 with withdrawal constraints. The earlier 66 positions and 7 candidates span two pools. At [ledger 66197951 on 26 December](https://horizon.stellar.org/ledgers/66197951), V2.1 had 23, 10 and 6 respectively. Both snapshots matched USDC debt shares to the integer unit.

The earlier wallet and fee screen reported four V2.1 positions owing 11,075.84 USDC and later three owing 10,513.14 USDC. We used those published controls without private snapshot rows. Each snapshot contained six positions with limited XLM withdrawals. None made a partial or full repayment on the same open debt before the cutoff. The groups overlap and follow-up is short. Payment intent cannot be inferred from silence. See the [snapshot comparison](data/snapshot_comparison.csv).

## Rates and liquidity

[Lendwise](https://lendwise.fi/docs/api/graphql) provided a separate market check. Borrow and supply data cover 85 of 85 days for XLM, 85 for USDC and 85 for EURC. A registry listing date cannot establish pool activation. GraphQL lacks the hour starting 02:00 UTC on 6 October. Missing observations remain blank.

For the launch period, the [Hubble history released by Lendwise](https://github.com/lendwise-fi/lendwise/tree/65072b13db1792eecf3ae5330cf4dbc8ec1cb4bd/docs/data/stellar-history) yielded 210 matching end-of-hour observations across three reserves and 70 full hours, from 02:00 on 6 October until 00:00 on 9 October. Balances, utilization and both rates agreed to export precision. These [hour-end checks](data/lendwise_launch_check.csv) are kept separate from GraphQL arithmetic averages.

Of 15 reserve-hours with six local samples, 12 were comparable. Maximum absolute differences were 0.0002 basis points (bp) for utilization, 0.0000 bp for base borrow APY, 0.0000 bp for net supply APY and 0.0316 USD for supply less debt. In the hour starting 22:00 UTC on 24 December, USDC utilization measured 81.46252% locally and 81.46252% externally. Individual ledgers can differ materially from an hourly average.

Median daily USDC borrow APY was 4.32%. The initial API filter hid three extreme days. We checked each separately. The percentages are annualized. Actual one-day accrual is much smaller.

| Date | Samples over 95% utilization | Mean modeled APY | Lendwise |
|---|---:|---:|---:|
| 22 Oct | 51/144 | 1,549.4% | 1,549.4% |
| 2 Nov | 39/144 | 2,648.1% | 2,648.1% |
| 3 Dec | 46/144 | 1,941.1% | 1,941.1% |

![USDC utilization and borrow APY](charts/06-rates.svg)

### Liquidity

For each reserve we measure daily mean supply less debt in native token units. Medians and minima use shared, fully observed days. Even the lowest daily mean can conceal brief intraday shortages.

| Token | Days | Median XDR utilization | Median XDR balance | Median Lendwise balance | Lowest XDR daily mean | Date |
|---|---:|---:|---:|---:|---:|---|
| XLM | 80 | 0.53% | 1,062,251.59 | 1,062,177.59 | 147,208.45 | 30 Oct |
| USDC | 80 | 86.11% | 18,140.06 | 18,140.06 | 2,297.20 | 3 Nov |
| EURC | 80 | 80.09% | 7,696.16 | 7,696.16 | 2,048.59 | 18 Nov |

### Daily reconciliation

A matched day requires 24 available hours on each side and 144 local observations. These are maximum absolute gaps. Both series use daily compounding, exclude incentives and deduct the supply fee. The CSV also records the Blend interface's weekly supply compounding.

| Reserve | Paired days | Utilization (bp) | Borrow APY (bp) | Supply APY (bp) | Supply less debt |
|---|---:|---:|---:|---:|---:|
| XLM | 80 | 0.0074 | 0.0001 | 0.0000 | 0.0140% |
| USDC | 80 | 14.0446 | 15.2776 | 12.0227 | 1.6213% |
| EURC | 80 | 0.0041 | 0.1515 | 0.0876 | 0.0003% |

We compare the mean token balance relative to the external value. The largest utilization gap was 14.0446 bp for USDC on 1 Dec. Having 24 hours of coverage cannot guarantee identical sampling times or frequencies within each hour. The cause of the gap remains uncertain. The withdrawal test separately used the pool's actual XLM balance. See [daily comparisons](data/market_daily_check.csv), [Lendwise](data/lendwise_daily.csv), [control hours](data/lendwise_hourly_check.csv) and [spikes](data/rate_spikes.csv).

## Evidence and limits

The history cannot identify how many people abandoned an exit for lack of funds. It provides no basis for annualizing demand, sizing a market or projecting revenue.

[Stellar Index](https://docs.stellarindex.io/stellar-index.v1.yaml) located events through L66248350. After a stale page on refresh, Stellar RPC took over discovery from the following ledger. This added 1,719 pool-event ledgers checked directly against the archive. Execution evidence throughout comes from [Stellar's public XDR archive](https://stellar.org/blog/developers/rpc-now-with-infinite-scroll). We checked all 43,827 discovered pool-event ledgers, including setup, and matched pre- and post-state on 12,130 `repay` actions. We retained 14 identical events beyond the first in each transaction group. Mismatches in debt shares, deposits, transfers and the separate local SQL classification numbered 0, 0, 0 and 0 respectively. An independent comparison checks final dToken and bToken totals against [public reserve entries](data/end_state.csv).

We compared 136,554 [consecutive position and reserve states](data/state_links.csv). In 4 cases the last-modified ledger pointed to an intermediate write. Follow-up found 18 unchanged rewrites without a pool event.

A recent cross-check matched the archive to 17,089 [public RPC events](data/rpc_coverage.csv). Outside the RPC window, an event missed entirely by the initial index and leaving no trace in later state cannot be ruled out. The oracle schedule had 2 intervals other than five minutes. We priced 387 of 387 payments without interpolation. See [coverage](checks/coverage.json), [debt shares](data/debt_share_changes.csv) and [oracle checks](checks/oracle.json).

We examined the [Dune schema](https://dune.com/docs/data-catalog/stellar/overview) and tested 21 DuneSQL queries locally after translating them into DuckDB against fields reconstructed from XDR. There were no remote SQL runs on Dune, [Hubble](https://developers.stellar.org/docs/data/analytics/hubble) or [Allium](https://docs.allium.so/historical-data/supported-blockchains/other-ecosystems/stellar/lending/loans). This release needs no Dune login. No transactions, signatures, paid queries or publication were involved.
