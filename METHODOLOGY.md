# Repayment methodology

[Report](REPORT.md) / [Sources and versions](SOURCES.md) / [CSV definitions](DATA.md) / [Reproduction](README.md) / [Dune guide](DASHBOARD.md)

## 1. Scope and units

**Stellar Mainnet.** The study covers Blend Fixed V2.1, contract `CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO`. No other pool contributes volume. External contracts supply context only in transactions already selected.

| Reserve index | Asset | Mainnet contract |
|---:|---|---|
| 0 | XLM | `CAS3J7GYLGXMF6TDJBBYYSE3HQ6BBSMLNUQ34T6TZMYMW2EVH34XOWMA` |
| 1 | USDC | `CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75` |
| 2 | EURC | `CDTKPWPLOURQA2SGTKTUQOWRCBZEORB4BWBOMJ3D3ZTQQSGE5F6JBQLV` |

`set_reserve` and `ResConfig` establish the indices and seven decimal places for each reserve. The [configuration](checks/reserves.json) is Mainnet-specific. Testnet contracts and reserve mappings are excluded.

- **Start.** The first successful `set_status` enabling lending occurred at [ledger 64792948](https://horizon.stellar.org/ledgers/64792948), 6 October 2026 at 01:35:22 UTC. We checked the event, pre/post `Config.status` and first `borrow`. History from the first pool event on 30 September showed no prior draws, repayments, flash loans or auction fills.
- **End.** The exclusive boundary is `2026-12-30T00:00:00Z`, including every 29 December UTC ledger. In [coverage](checks/coverage.json), `cut.complete` distinguishes a full cut from a provisional one. At completion we retain timestamps and the hash link of adjacent ledgers straddling midnight. The last pool event alone would miss idle hours.
- **Execution order.** Use `(ledgerSequence, index in txProcessing)`. Neither timestamps nor a lexical hash sort resolve intraledger order. SQL uses `transaction_id` in Stellar TOID order. A new draw in a later transaction of the same ledger starts a new episode if the previous transaction ended at zero.
- **Position.** A pool and a `Positions` key, either an ordinary account (G) or a contract (C). Several keys may belong to one person. One contract may represent many. An **action** is a transaction and a position. A **reserve leg** adds the asset. An **event** is a single log entry. Unique positions are deduplicated within each group. They cannot be added across assets, months or outcomes.
- **Debt episode.** An episode begins when outstanding debt changes from zero to positive across a transaction and ends when every liability reaches zero. Internal calls do not split the episode. A transaction starting and ending at zero creates no episode. Closed duration is the difference in ledger close times in seconds. Zero seconds means different transactions in one ledger.

## 2. Collection and completeness

1. We first inspected Dune's [Stellar event schema](https://docs.dune.com/data-catalog/stellar/history_contract_events) and [contract data](https://docs.dune.com/data-catalog/stellar/contract_data). A complete event history permits a share replay. The documented state table alone cannot supply two transaction-bound `Positions` entries for every action. Verification requires execution metadata.
2. [Stellar Index](https://docs.stellarindex.io/stellar-index.v1.yaml) locates contract events by page. Use `GET /v1/contracts/{pool}?limit=500` with opaque `next_cursor` and unique key `(ledger, tx_hash, op_index, event_index)`. The private per-ledger index retains only time, counts by event type and a checksum of the sorted multiset of `tx_hash:topic_0`. Incremental ranges are disjoint. Check stale flags, duplicates and the number of active ledgers. The checksum tests presence and types. XDR provides values and addresses. This release's index segment ends at ledger 66248350. A later refresh returned a page marked `stale`, which was discarded.
3. The [AWS Open Data archive for Stellar](https://stellar.org/blog/developers/rpc-now-with-infinite-scroll) serves `LedgerCloseMetaBatch`. We decoded each indexed pool ledger through the cutoff, including ordinary `supply`, `withdraw` and `claim`. This also lets us check the absence of non-collateral deposits. All successful transactions with pool events are included, including fee bumps. Extra ledgers establish the cutoff, activation, prices and balances without adding payments. Check [event types](data/event_catalog.csv) and [daily coverage](data/coverage_daily.csv).
4. For each selected ledger we verify sequence, time, SHA-256 of the header, `TransactionResultSet` hash and adjacent header links where available. For each pool operation we verify the hash of `InvokeHostFunctionSuccessPreImage` built from events and the return value. Compare index checksums and type counts. `ledger_proof_sha256` binds the ordered verified headers and checksums. These internal consistency checks cannot establish archive completeness or independently validate consensus.
5. [RPC getEvents](https://developers.stellar.org/docs/data/apis/rpc/api-reference/methods/getEvents) supplies a third comparison with the index and archive over ledgers 66128275–66248350. From 66248351, RPC discovers new ledgers and is checked directly against the archive. From 66248427 the Reflector schedule also continues by RPC. Both segments start immediately after their prior range. End bounds are exclusive. When a page fills, the next request repeats the last ledger and we discard its incomplete portion from the prior page. Compare timestamps and event multisets again against decoded XDR. Each event enters repayments once. See [RPC ranges](data/rpc_coverage.csv). After retention expires a fresh replay can use complete Stellar Index history. The ledger and event checksum must still match.
6. For every position, compare `liabilities`, `collateral` and `supply` transitions. Check aggregate shares against `ResData.d_supply` and `ResData.b_supply` on both sides. [dToken changes](data/debt_share_supply.csv) and [action totals](data/debt_share_changes.csv) provide separate controls. For an independent cutoff, find the [first later write per reserve](src/terminal.cjs). Live `getLedgerEntries` cannot return past state on demand. Starting with an RPC entry beyond midnight, follow `lastModifiedLedgerSeq` back through XDR to the first write after midnight. For that ledger's first write, the previous change was at or before 66259458. Its pre-state is the desired balance. See [ending totals](data/end_state.csv). Reproduction needs only the recorded ledger numbers and the public archive. Events on 30 December are excluded from the period.
7. Project the log for SQL in memory using temporary identifiers. A second decoder, `stellar-xdr`, checks the ScVal types used. Compute transaction TOID with integer arithmetic under [SEP-35](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0035.md) as ledger sequence × 2³² plus the one-based transaction ordinal × 2¹², counting failed attempts for numbering. Run [synthetic SQL cases](tests/sql_edges.py) in a separate in-memory database. SQLGlot translates Trino SQL for local execution in DuckDB. For each `repay` action compare 18 share values (before and after for three maps and three reserves), debt outcome, payment class and event count. Also check volumes, weekly figures, prior windows, auctions, midnight samples and follow-up. The [SQL record](checks/sql.json) cannot establish live ETL freshness, live Dune syntax or private-mode availability.
8. Multiple identical `withdraw` events can occur in one transaction. Each execution counts. The [Dune audit](sql/00_dune_audit.sql) compares row counts and distinct payloads within transactions against the [XDR profile](data/event_profile.csv). A mismatch requires investigation before interpretation. Equality is determined locally from full XDR. No individual records are exported.
9. For each repeated indexed write to `Positions` or `ResData` compare the entire prior value and its last-modified ledger. If `lastModifiedLedgerSeq` points to an intermediate ledger, read it and trace back to the prior indexed write. In between, only rewrites with byte-identical ScVal values before and after and no pool event are allowed. A value change or broken chain aborts the run. The same check links final reserves to the independent snapshot when available. See [state links](data/state_links.csv) and [implementation](src/state_links.cjs).

The recent RPC window covers only part of the study. A last-modified pointer identifies a ledger, not the individual events in it. An action could leave tracked fields unchanged. An entirely missed sequence could leave no later pointer. Coverage is specific to the available history of this contract.

## 3. Debt and funding

### Before and after execution

Select `ContractData` of the target pool keyed by `[Positions, address]` from `txApplyProcessing.v4.operations[0].changes`. Read the prior value from `ledgerEntryState` and the new one from `ledgerEntryUpdated`. A created entry starts at zero. A restored entry existed before the action and keeps its prior value. A removed entry ends at zero. Empty maps and missing indices in complete maps mean zero shares. A missing expected entry is unknown.

For reserve `i` take nonnegative transaction-boundary shares `aᵢ` and `bᵢ` and check the integer identity.

```text
bᵢ = aᵢ + mint_borrowᵢ + mint_flashᵢ + takenᵢ − burn_repayᵢ − givenᵢ
retiredᵢ = max(0, aᵢ − bᵢ − givenᵢ)
```

- Mint and burn quantities come from the second `data` element of the corresponding reserve events. `taken` and `given` are shares acquired and transferred through auctions.
- Positive starting debt and zero debt across **all** ending reserves give a `full` outcome. A decline in at least one reserve, no increases elsewhere and positive ending debt give `partial`. Simultaneous increases and decreases across reserves give `rotation`. Other outcomes are `zero_zero`, `opened`, `increased` and `unchanged`.
- Count only reconciled `full` and `partial` actions with a confirmed burn against prior debt and `retiredᵢ > 0`. A liability transfer by itself does not repay debt. Transfers mixed with payment are separated as `mixed_transfer`. An unknown reserve, negative shares, a missing entry or a broken identity triggers review. Explicit `unclassified` counts and stop conditions prevent silent inclusion.
- For actions containing `repay`, the classification order is unverified state, net reduction of prior debt, liquidation transfer, flash return without reduction, then another outcome. Funding, auction roles and debt outcome are retained separately. Several events for one asset give one amount and reserve leg. Several legs still give one position outcome.

### Flash markers and inflows

Identify `flash_loan` in Fixed V2.1 by contract, transaction, position key and reserve. Flag a different asset on the same position, another position in this pool, and an external contract whose first topic symbol is `flash_loan` or `flashloan` separately. For an exclusive split, prioritize the same position, then another pool position, then the external contract. The [reserve breakdown](data/asset_funding.csv) also has a separate external marker.

A flash return in one reserve and repayment of previous debt in another belong to one action. A full close with flash funding would keep both labels. With no starting debt there can be no close. [Flash issuance](data/flash_issuance.csv) includes cases without `repay`, including conversion into ongoing debt.

Check `transfer` events from the relevant Stellar Asset Contracts (SAC). Identify payments from the position itself, a visible receipt by the position in the same transaction, other or multiple senders and withdrawals of the same asset without a separate inbound payment. For each transaction and reserve reconcile net pool flow, Blend actions and the SAC `Balance(pool)` delta. The [transfer check](data/transfer_check.csv) reports separate mismatch counts for `repay` transactions.

For reserves with prior-debt reductions, check actual transfer order. Count same-token inflows before the position's first transfer to the pool. Flag senders that also emitted `withdraw` in that transaction. Other tokens could have arrived earlier too. We do not link them without a matching asset.

Compare the starting spendable balance with the actual amount transferred from the position to the pool. For XLM, account for minimum balance, sponsorship and liabilities. For USDC and EURC use authorized trustlines net of selling liabilities. For contracts use SAC `Balance`. For delta checks use the full balance before reserve deductions. Track same-asset withdrawal offsets separately. [Balance checks](data/payment_balances.csv) compare inflows and outflows with changes in the position's asset. [Funding indicators](data/funding_indicators.csv) can overlap within an action.

A marker establishes co-occurrence only. Other financing agreements, cross-asset transfers, earlier top-ups and differently named events may be invisible. Absence of a marker cannot establish self-funding.

### USDC before the repayment transaction

[Appendix A](APPENDIX.md) extends the payment-route test across collateral types. It follows the last successful write to the account's Circle USDC trustline. A match requires an actual balance increase and a transition from insufficient to sufficient available USDC for the observed debt payment within 300 seconds. A change to selling liabilities alone is insufficient. Opening coverage and a recent funding step can both be true.

The [separate replay](src/replay_usdc.cjs) uses transaction-boundary states to classify each repayment. It does not estimate prices, rebuild open positions or rerun the stricter single-pair tests in section 6. The original study supplies the cross-check on pool-wide coverage and repayment outcomes.

### Auctions

Count each `fill_auction` execution. For `kind=0`, `data[2].bid` moves dTokens from debtor to filler and `lot` transfers collateral bTokens. Check both participants' `Positions` records. One auction can have several partial fills. Track `new_auction` and `delete_auction` separately. Bad debt (`kind=1`) and interest sales (`kind=2`) remain separate from user liquidations. [Transferred share notional](data/liquidation_amounts.csv) stays outside repayment volume. Acquired debt still outstanding at the transaction boundary can be repaid later. Count the later payment with its origin.

## 4. Amounts, prices and sizes

Reserve units use `S = 10⁷` and rate indices use `R = 10¹²`. All token calculations use integer units before display. With transaction-time `D = d_rate`, redeeming `q` shares costs `ceil(q × D / R)`. Compare both share balances at **one index**. Interest accrual alone leaves share counts unchanged.

- When `retiredᵢ = burn_repayᵢ > 0`, take the credited `data[0]` amount for that reserve, including interest. Payment limits, returned excess and flash turnover do not inflate it.
- When the same asset also has new debt minted and repaid, estimate the prior portion as `payoff(aᵢ) − payoff(aᵢ − retiredᵢ)`. `mixed_amount_legs` counts those cases. `debt_decrease_tokens` retains the payoff delta even for clean payments. Rounding at minimum units can produce a difference from the actual partial payment.
- The [pool oracle](checks/oracle.json) uses published 14-decimal Reflector rounds. Select the most recent available update before the action, respecting order within a ledger. Floor to seven decimals. Check age up to 900 seconds, the prior point and the configured change limit for XLM, USDC and EURC. Missing prices stay missing. Keep pricing coverage counts. Sum `amount_raw × price_raw / 10¹⁴` for USD without assuming stablecoin parity. These are marks, not swap executions.
- Measure individual `borrow` draws, first balance of a borrow-origin episode, cumulative draws per such episode, debt before payment, credited payment and balance before closing separately. Repeated prepayment balances overlap and cannot be summed to size a market. Size bands exclude their upper bound. Quantiles use ascending rank `ceil(p × N)`. Concentration uses the position's group total without publishing keys.
- Sensitivity filters include separate opening and closing transactions in the same ledger, debt age up to five minutes, payments below $1 and threshold combinations. The main sample retains every confirmed prior-debt reduction.

## 5. Withdrawal definitions

The denominator counts confirmed full repayments. A match needs a positive `withdraw_collateral` for the same position and an asset already pledged before the close. Ordinary `withdraw` is excluded. Count each close at most once.

1. For the closing transaction check whether a withdrawal occurred. Additional tests require a net reduction in bTokens or an empty collateral map. Withdrawing any amount and withdrawing everything are separate measures.
2. Forward windows of 300, 3,600 and 86,400 seconds include later transactions in the same ledger. The asset must remain after repayment. Through the later net withdrawal there may be no new debt or repeat deposit of that asset from the close onward, including the closing transaction. This reduces matches to fresh collateral.
3. For window `w` require `time + w < end_exclusive`. A match exactly at the window endpoint counts. `matched_to_cutoff` checks censoring. The main rate is `100 × matched / denominator`. An empty denominator gives no percentage.
4. A broader symmetric ±5 minute window allows other ordering and reborrowing. For `market-fit.md`, also preserve the original ledger boundaries, USDC/XLM pairing and event-pair counts.
5. A possible staged exit requires a partial payment, collateral withdrawal from then through closing and a close within one hour of the partial payment. This order cannot establish a swap or its financing. For partial-payment analysis, stop later withdrawal matching at the next draw, payment, transfer or episode change.

## 6. Testing the Unborrow scenario

### Eligible structure and history

The single-pair group requires a G account with only XLM in `collateral[0]`, only USDC in `liabilities[1]` and empty `supply`. Structure at payment, at opening and in a historical snapshot are separate observations. The main exit question uses `outcome=full`. Partial actions provide a comparison.

Construct the 5- and 60-minute snapshots independently. Check the continuous debt episode, the next `Positions` write and its `lastModifiedLedgerSeq`. Omit debt opened later from the denominator of existing positions. For a changing position reconstruct its actual state at the observation. The strict intersection requires both observations and an unchanged position through payment. Two snapshots cannot establish a continuous absence of funds between them.

### Reserves and collateral

Recover `ResData`, configuration and the XLM `Balance(pool)` entry at each instant. Use pre-state of a later write only after verifying its last modification. If the uncovered interval could contain a reserve action, walk backward by `last_time` or the balance's last-modified ledger and read the corresponding ledgers. Apply Blend's integer accrual rules through the observation. Compare indices and the rate modifier with actual reserve updates. `status.csv` includes a zero-activity pre-activation control. Check allowed repayment and withdrawal statuses, enabled reserves and absence of an active user auction.

The collateral test follows the arithmetic in the local `docs/market-fit/model.mjs`. Let `pX` and `pU` denote XLM and USDC prices, `P` the USDC payoff, `B` the XLM bToken index and `b` collateral shares. Use `S = 10⁷`, `R = 10¹²`, `cf = 7,500,000` and `lf = 9,500,000`.

```text
exit_xlm = ceil(P × pU / pX)
liability = ceil(ceil(P × S / lf) × pU / S)
shares_burned_on_withdrawal_x = ceil(x × R / B)
remaining_xlm = floor((b − shares_burned_on_withdrawal_x) × B / R)
effective_collateral = floor(floor(remaining_xlm × cf / S) × pX / S)
health = floor(effective_collateral × S / liability)
```

Before repayment require `health ≥ 10,000,100` (1.0000100) and effective collateral of at least five base-currency units. A withdrawal cannot exceed available shares or pool XLM. With nonzero XLM debt, utilization must stay below 100% after rounding. Binary-search the maximum permitted amount in minimum units.

A structural constraint requires a healthy starting position. A withdrawal large enough for full payoff would breach the health or minimum-collateral rule even though positive collateral would remain and the pool had sufficient liquidity. This hypothetical test places no order, simulates no network execution and makes no trade.

### Wallet balances and thresholds

The pre-payment USDC state comes from changes to the same account's trustline. Both total and spendable balances net of selling liabilities must be zero and the line authorized. Missing or unknown lines never qualify as `zero`. Use last-modified links to recover interval boundaries, including earlier activity within the same ledger. Public reads send ledger numbers only, keeping borrower identifiers out of external API requests. A counter records any traversal reaching the 40-hop bound. For comparability at both horizons, `covers` in [wallet states](data/wallet_states.csv) uses the full payoff at payment time. The zero-balance test is independent of that reference.

For constrained positions with zero USDC also reconstruct G account entries. Inspect fee collection and changes before, during and after operations, including fee bumps. Starting from the pre-change value, walk back until the previous entry predates or equals the observation.

- Free XLM is the positive part of the balance after subtracting the sponsorship-adjusted minimum `(2 + subentries + sponsoring − sponsored) × baseReserve` and selling liabilities.
- The master weight must reach the maximum of 1, the low threshold and the medium threshold. A fee buffer of `0.0552216 XLM` comes from an earlier test case. It establishes neither Mainnet cost nor control of a key.
- Mark a strict shortfall when free XLM **plus** the largest permitted initial withdrawal is less than the oracle equivalent of full payoff. This screen ignores fees and slippage. Book reconstruction is limited to the [two-case addendum](strict/METHOD.md). There are no historical dealer quotes. Better prices, staging and outside funding remain possible.
- [Inflow type](data/prefunding_routes.csv) uses the last trustline-changing operation in each balance-increasing transaction within the window. Distinguish Classic payments, Classic market actions, contract calls with or without a swap marker and mixed types. Multiple operations in one transaction can obscure earlier changes. A credit cannot establish the funding's ultimate origin or purpose.

### Status and Guard scope

Unborrow's Testnet route has its own contract identifiers, reserve ordering, status policy and eligibility conditions. USDC is index 1 here and index 3 in the reviewed V2.1 Testnet setup. A separate variant requires Active (1) at both snapshots. The economic screen alone cannot establish technical product eligibility.

The ordinary repayment and withdrawal analysis covers statuses 0 through 5. In the [pool logic](https://github.com/blend-capital/blend-contracts-v2/blob/c19abee5b9be4f49e0cda9057e87d343e5dcc095/pool/src/pool/pool.rs), statuses above 1 restrict new borrowing and auction cancellation. Above 3 they also restrict deposits. Assign status in ledger execution order. On Ice covers 2 and 3 only after activation. Pool flash issuance cannot measure other funding sources.

### Staging out of collateral

The [separate staged model](src/staging.cjs) uses single-pair full-close states 5 and 60 minutes before payment. For unchanged positions with a constrained first withdrawal assume the wallet contributes neither XLM nor USDC. Hold collateral prices, indices and requirements fixed throughout each scenario. Apply a haircut of 0, 100 or 500 bp to the XLM sale price.

Withdraw the lesser of the maximum permitted amount and what would cover the entire remaining debt. Round bToken burns up, USDC sale proceeds down and dToken burns down. Reduce reserve supply and available XLM. After payment, recalculate the withdrawal limit. Stop at zero debt, an invalid state, no progress or 12 sales. This procedure does not optimize the step count. Failure leaves open the possibility of another route. Trading limits, offers, fees, timing risk and signatures are outside the exercise. [Modeled outcomes](data/staging_model.csv) are excluded from observed volumes.

### Exchange-price sensitivity

For unchanged single-pair G closes, test whether better XLM sale prices remove the gap. With an improvement of `k` basis points, the shortfall condition is `(free XLM + withdrawable XLM) × pX × (10,000 + k) < P × pU × 10,000`. Hold state, collateral oracle and indices fixed at each observation. Both 5 and 60 minutes require a zero authorized line, a constraint, the formal thresholds and a shortfall. Zero improvement reproduces the main calculation. These are mathematical sensitivities. They do not predict prices or measure dealer spreads or market depth.

### Starting from open positions

Use all 84 midnights UTC from 7 October through 29 December. Take the state after the last ledger at or before each observation. A G position enters once at the first midnight when it holds only XLM collateral and USDC debt with no ordinary deposit. Entry is independent of future behavior, auction role and external wallet funding. At entry check status, auction, health, prices and whether the debt equivalent could be withdrawn. `blocked` means a structural barrier, `initial_withdrawal_possible` allows the required withdrawal, `other` captures other known limits and `unknown` a data gap.

Follow the same episode for 1, 7 and 30 days from first observation. Exclude entry itself and include the deadline. Require the complete window through the study boundary even when payment occurs early. Outcomes are mutually exclusive. They comprise full repayment, another route to zero, partial payment only with debt still open, and debt still open without payment. Liquidation and financing are separate dimensions. Reborrowing preserves the old episode's outcome.

Midnight sampling misses short episodes, favors longer ones and allows composition to change after entry. `full_still_pair` requires the same structure just before closing but permits intermediate changes. Composition and average exposure differ across groups. This descriptive denominator is independent of later payment. It cannot establish the causal effect of a constraint. See [snapshots](data/open_midnights.csv) and [outcomes](data/first_observed_pair.csv).

## 7. Independent market checks

Use the free public [Lendwise GraphQL service](https://lendwise.fi/docs/api/graphql) in read-only mode. Identify products by network, protocol, exact pool, asset and side. The lowercase key is `blend:v2.1:stellar:pool:<pool>:<asset>:<borrow|supply>`. Confirm response IDs and match row counts to the returned page. A duplicate frequency, time and product combination aborts the calculation.

- Collect both sides of the daily series. Set `minTvlUsd=0` and `maxAbsNetApy=10000000` to retain small reserves and high rates. The first pass without the wide limit missed three USDC borrow days. Only those missing rows were added. A fresh replay uses the wide filter from the outset.
- Listing dates describe the catalogue. History may be backfilled. Missing hours remain blank. A daily row cannot prove that the provider sampled 144 times.
- Compare hours starting 6 October 02:00, 5 November 15:00, 24 December 22:00, 26 December 10:00 and 29 December 23:00 UTC. Include the last hour after it ends. The local grid has six observations at ten-minute intervals from each hour's start. For USDC the spike checks on 22 October, 2 November and 3 December use 144 observations per day.
- Utilization divides debt by supply with protocol rounding. Borrow APR uses a three-branch curve, reserve parameters and the current `ir_mod`. Following SDK `Reserve.accrue`, quote APR from stored parameters first, accrue to observation time, then take utilization and balances. Annual yield is `(1 + APR/n)^n − 1`. Compare both sides with Lendwise using `n=365`, `borrow.apy.base` and `supply.apy.base − supply.apy.fees`, excluding rewards. A separate column uses `n=52` for Blend interface supply compounding. See [rate logic](src/rates.cjs) and [Lendwise decoding](https://github.com/lendwise-fi/lendwise/blob/65072b13db1792eecf3ae5330cf4dbc8ec1cb4bd/src/lib/protocols/blend/common/apy-history.ts).
- Independently check the [published Lendwise series](https://github.com/lendwise-fi/lendwise/tree/65072b13db1792eecf3ae5330cf4dbc8ec1cb4bd/docs/data/stellar-history) derived from Hubble. The [launch sample](data/lendwise_launch_check.csv) covers 70 full hours from 02:00 on 6 October to 00:00 on 9 October UTC, for three reserves. Use the last record strictly before hour-end and accrue to hour-end. Keep this snapshot separate from missing GraphQL means. Compare to seven decimal places of tokens and seven decimal places of basis points for rates.
- The [daily check](data/market_daily_check.csv) uses 144 local observations every ten minutes from 00:00 UTC. Drop pre-activation points on the first partial day. Compare APY, utilization and supply less debt in asset units only for fully listed periods with daily data on both sides and 24 hours per side. Count hourly keys from 9 October, reusing control observations already collected. Coverage of 24 hours leaves the number of observations per hour unknown. Provider timing and gap handling may differ.
- CSV rates and utilization are fractions. Multiply by 100 for display as percentages. A basis-point difference is local minus external, times 10,000. Hourly liquidity uses mean supply less debt in USD. Daily checks use reserve tokens. Independent XLM withdrawal checks use the actual SAC balance.
- The daily utilization and APY plot takes P25 and P75 by rank `ceil(p × N)` over available observations. For an even-length market series, the median averages the two central values. Missing days are excluded.
- Several matching hours do not establish full-series agreement. At extreme utilization, average annual rates depend on sample timing, accrual order, rounding and compounding. Multiplying a day's APY by repayment volume would misstate the interest actually paid.

## 8. Comparability and limitations

Both ledger endpoints from `docs/market-fit/method.md` are inclusive. Consider USDC within the whole position and nearby XLM withdrawals. A counted full close still needs zero debt shares in every reserve. See [exact windows](data/market_fit_windows.csv).

For 24 and 26 December we rechecked total debt shares, reconstructed position composition from events and state in the selected ledgers, and calculated reserve conditions and constraints. `last_observed` is the state after the last change by the snapshot. Original wallet-screen counts come from prior aggregates. We used no private files from that study. Follow-up stays within the same debt episode.

All proportions are descriptive. Payment selection conditions on an action already taken and includes repeat positions and fast cycles. The midnight cohort adds open, unpaid positions. Neither sample observes an intention to close or willingness to pay a dealer. A closure share cannot establish conversion, independent demand, a causal price effect or guaranteed execution. Even small groups without identifiers require a separate publication decision.
