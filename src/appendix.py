"""Write the Markdown appendix from the independent aggregate export."""
from dataset import fmt,pc

SOURCES={
    'same_pool_collateral_withdrawal':'USDC collateral withdrawal from Fixed V2.1',
    'same_pool_borrow':'Borrow from Fixed V2.1',
    'other_pool_collateral_withdrawal':'USDC collateral withdrawal from another lending pool',
    'other_pool_borrow':'Borrow from another lending pool',
    'classic_payment':'Classic payment',
    'classic_path_payment_or_offer':'Classic path payment or offer',
    'soroban_swap':'Soroban swap',
    'claim':'Claim',
    'cctp_mint_and_forward':'CCTP mint and forward',
    'hot_withdrawal':'HOT withdrawal',
}
def row(*values):
    return '| '+' | '.join(str(v) for v in values)+' |'

def render(d):
    t=d.appendix
    c=d.funding_checks
    a=d.funding['all']
    f={r['stage']:int(r['count']) for r in t['usdc_funding_funnel']}
    s={r['source']:int(r['repayments']) for r in t['usdc_funding_sources']}
    direct,matched=int(a['direct_repayments']),int(a['qualifying_repayments'])
    outcomes='\n'.join(row(k.capitalize(),r['direct_repayments'],r['qualifying_repayments'],pc(r['qualifying_share_pct']))
                       for k in ('partial','full','all') for r in [d.funding[k]])
    sources='\n'.join(row(label,s[key]) for key,label in SOURCES.items())
    blend=sum(v for k,v in s.items() if '_pool_' in k)
    windows='\n'.join(row(fmt(r['window_seconds']),r['modifications_in_window'],r['qualifying_repayments'],pc(r['qualifying_share_pct']))
                      for r in t['usdc_funding_windows'])
    groups='\n'.join(row(int(r['group_gap_seconds'])//60,r['groups'],r['groups_with_match'],r['groups_starting_with_match'])
                     for r in t['usdc_funding_groups'])
    d.save('APPENDIX.md',f"""# Appendix A — USDC funding before repayment

[Dashboard](index.html) / [Report](REPORT.md) / [Methods](METHODOLOGY.md) / [Data](DATA.md) / [Sources](SOURCES.md)

**Blend Fixed V2.1 on Stellar Mainnet** / {d.period}

## A.1 What happened before repayment?

In **{matched} of {direct} direct USDC repayments ({pc(a['qualifying_share_pct'])})**, the account's USDC balance rose enough to cover a shortfall in the preceding five minutes. The median interval between the increase and repayment was **{a['qualifying_median_seconds']} seconds**.

Every account in this sample had enough USDC when the repayment transaction began. To learn how often that balance had just become sufficient, we examined the last operation that changed the account's USDC trustline.

| Position outcome | Direct repayments | Shortfall covered | Share |
|---|---:|---:|---:|
{outcomes}

The pattern appears in both partial repayments and full closes. It supports testing whether borrowers value a way to repay from collateral without separately obtaining USDC. All the observed repayments succeeded. The data cannot establish how many borrowers would choose or pay for an alternative.

## A.2 Scope

We used [the original study window](checks/coverage.json), from the first Active status at ledger **{fmt(c['first_ledger'])}** ({c['first_utc']}) through ledger **{fmt(c['last_ledger'])}** ({c['last_utc']}). We included every collateral configuration in the pool. The asset is Circle USDC, reserve index 1. The [pool](src/source.cjs), [asset contract and issuer](src/config.cjs) are fixed in the source.

## A.3 Sample selection

| Selection | Count |
|---|---:|
| Raw pool `repay` events | {fmt(f['raw_repay_events'])} |
| Distinct transaction and position pairs | {fmt(f['position_actions'])} |
| Less flash returns without a reduction in prior debt | {fmt(f['flash_returns_excluded'])} |
| Less liquidation-related actions without a qualifying repayment | {f['liquidations_excluded']} |
| Confirmed reductions of existing debt across all assets | {f['prior_debt_reductions']} |
| USDC legs that reduced existing debt | {f['usdc_reductions']} |
| USDC legs on Stellar account positions (`G`) | {f['account_legs']} |
| Direct USDC payments from those accounts | {direct} |

We grouped events by transaction and position, then by reserve. Multiple USDC events on one position in one transaction contribute a single leg. [Debt classification](src/classify.cjs) reconciles liability shares with borrowing, flash issuance, repayment and auction transfers. A full repayment clears every reserve. A partial repayment reduces prior debt without increasing debt elsewhere and leaves a liability open.

We excluded {f['contract_legs_excluded']} repayment legs on contract positions (`C`) because the same account trustline test does not apply. One account settled {c['offset_usdc']} USDC through a same-asset withdrawal offset, without a separate transfer into the pool.

For the remaining {direct} payments, the position account was the sole source of incoming USDC to the pool. No separate non-pool USDC inflow to the position appeared in the same transaction. The opening balance covered the transfer and the balance change agreed with transfer events.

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

All {c['reconciled_snapshots']} trustline snapshots reconciled, including the offset excluded from the direct sample. Every preceding write was in an earlier ledger. Missing, inconsistent or unauthorized states stop this replay.

The [original prefunding screen](data/prefunding.csv) takes fixed snapshots for single-pair XLM/USDC accounts and tests full payoff. This appendix follows the last write across collateral types and uses the amount actually repaid.

## A.5 Results and exclusions

| Measure | Direct repayments | Shortfall covered |
|---|---:|---:|
| Payments | {direct} | {matched} |
| Distinct accounts | {a['direct_accounts']} | {a['qualifying_accounts']} |
| UTC dates with repayments | {a['direct_utc_dates']} | {a['qualifying_utc_dates']} |
| Repaid, USDC | {fmt(a['direct_payment_usdc'],2)} | {fmt(a['qualifying_payment_usdc'],2)} |
| Median payment, USDC | {fmt(a['direct_median_usdc'],2)} | {fmt(a['qualifying_median_usdc'],2)} |

Of the {matched} matches, **{a['zero_available_before']}** began with zero available USDC. The other **{matched-int(a['zero_available_before'])}** already held some available USDC. Each match had a distinct preceding transaction.

The preceding write occurred within five minutes in {direct-f['outside_window']} cases. The following categories account for every direct payment.

| Last trustline write | Repayments |
|---|---:|
| Balance rose and covered a shortfall within five minutes | {matched} |
| Write within five minutes, funds already sufficient | {f['already_sufficient']} |
| Write within five minutes, lower selling liabilities and unchanged balance | {f['balance_neutral_release']} |
| The last write was more than five minutes earlier | {f['outside_window']} |

[Download results by repayment outcome](appendix/usdc_funding.csv)

## A.6 Which operations increased the balance?

| Last operation to update the USDC trustline | Matches |
|---|---:|
{sources}

**{blend} of {matched}** qualifying payments followed a collateral withdrawal or borrow from a lending pool. Some borrowers already used lending operations to obtain liquidity. Counting every match as a potential collateral sale would overstate the opportunity.

We identified Classic operations by their successful result and Soroban calls by their Mainnet contract and function. For a pool call containing several actions, we used the last pool event matching both the position account and USDC. We reconciled net USDC transfers in the operation with the balance increase for all {c['qualifying_transfers_reconciled']} matches. These labels describe the immediate operation. They cannot establish who ultimately supplied the funds or trace individual tokens.

[Operation counts](appendix/usdc_funding_sources.csv) / [Classification code](src/usdc_history.cjs)

## A.7 Sensitivity to time, amount and repeated activity

### Time window

We kept the same {direct} payments and changed only the maximum elapsed time. The windows are cumulative. Five minutes is a descriptive choice.

| Maximum seconds | Writes in window | Shortfall covered | Share of all {direct} |
|---|---:|---:|---:|
{windows}

[Window counts and outcome splits](appendix/usdc_funding_windows.csv)

### Amount threshold

| Measure across the {matched} matches | USDC |
|---|---:|
| Amount applied to existing debt | {fmt(c['qualifying_payment_usdc'],2)} |
| Shortfall before the balance increase | {fmt(c['shortfall_before_usdc'],2)} |
| Net balance increases | {fmt(c['net_balance_increase_usdc'],2)} |
| Gross transfers to the pool | {fmt(c['gross_transfers_usdc'],2)} |

These amounts overlap and cannot be added together. In **{c['increase_below_payment']} matches**, the balance increase was smaller than the payment. In every match, the increase alone was at least as large as the shortfall.

In {c['gross_above_payment']} matches, the account transferred more than the amount applied to existing debt. Substituting gross transfers for `P` across all {direct} payments gave the same {c['gross_threshold_matches']} matches with zero changes in membership. Allowing a release of selling liabilities without a balance increase would raise the count to {c['include_flat_balance']}.

### Repeated activity

We grouped **all {direct} payments** by account in execution order. Each new group starts when the gap from the previous payment exceeds the specified interval. The shortfall test always uses five minutes.

| Maximum gap, minutes | Groups | Any payment matched | First payment matched |
|---|---:|---:|---:|
{groups}

A group can contain several repayments, including a withdrawal in one transaction that helps fund the next. Grouping cannot identify independent borrower decisions.

[Grouped results](appendix/usdc_funding_groups.csv)

## A.8 Sources and independent replay

The [base release](https://github.com/momimba/unborrow-blend-v21-repayment-exit-analytics/tree/37556c14a6daa8606d3f07ab5d463c5cf4a77320) supplies the frozen boundaries and debt classification. The appendix uses [Stellar Index](https://github.com/Stellar-Index/StellarIndex) to locate pool activity and the [public Stellar ledger archive](https://stellar.org/blog/developers/rpc-now-with-infinite-scroll) to verify execution and trustline changes.

The [replay](src/replay_usdc.cjs) checks the ordered inventory of {fmt(c['pool_event_ledgers'])} pool event ledgers through the cutoff. It decodes all {fmt(c['repayment_ledgers'])} ledgers containing repayments, verifies headers, transaction results and pool event commitments, then follows the preceding trustline writes. No price feed or preselected list of accounts, transactions or matches is required. One index page carried a stale flag. The historical inventory matched the original discovery data exactly. See the [source checks](SOURCES.md).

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
- **Repeated accounts.** One person or automated service may control several accounts. The {direct} observations come from {a['direct_accounts']} accounts in one pool and one historical window.
- **Timing and attribution.** An intervening write can hide an earlier inflow. Ledger close times cannot establish intent or a causal link.
- **Alternatives.** Other wallets, collateral withdrawals and existing credit may have been available. Historical payment volume cannot estimate revenue or adoption.

## A.10 Implications for Unborrow

The finding supports testing repayment from collateral for both partial repayments and full closes. A Mainnet pilot should offer a conventional alternative alongside an executable atomic quote with all costs disclosed. Measure borrower choice, quote acceptance, successful settlement and repeat use. Separately measure independent dealer participation and realized margins after execution costs.
""")
