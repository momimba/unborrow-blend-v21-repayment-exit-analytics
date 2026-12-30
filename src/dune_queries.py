"""Generate self-contained Dune queries. Keep the replay logic in one file."""
from pathlib import Path
src=Path(__file__).parent
sql=src.parent/'sql'
base=(src/'dune_base.sql').read_text()
def make(name,body):
    prefix=base.split(', auction_debt AS')[0] if name.startswith('04') else base
    (sql/(name+'.sql')).write_text(prefix+body.strip()+';\n')

make('01_dune_legs',"""
, tagged AS (
 SELECT l.pos,l.tx,l.symbol,l.events,l.event_units,o.debt_result,o.pool_flash,
   CASE WHEN o.debt_result='unclassified' THEN 'unclassified'
        WHEN l.delta < -l.given AND l.burned>0 THEN o.payment
        WHEN l.taken>0 OR l.given>0 THEN 'liquidation'
        WHEN l.flashes>0 THEN 'flash_no_reduction'
        WHEN (CASE l.idx WHEN 0 THEN o.x_before WHEN 1 THEN o.u_before ELSE o.e_before END)=0
             AND l.delta=0 THEN 'other_zero_zero' ELSE 'other_no_reduction' END AS leg_result,
   CASE WHEN o.payment IN ('full','partial') AND l.delta < -l.given THEN
     CASE WHEN l.burned=-l.delta-l.given THEN l.event_units END ELSE 0 END AS clean_amount
 FROM leg l JOIN labeled o ON l.tx=o.tx AND l.pos=o.pos
 WHERE l.events>0
)
SELECT symbol,leg_result,debt_result,pool_flash,sum(events) AS repay_events,
       count(*) AS position_actions,count(DISTINCT tx) AS transactions,
       count(DISTINCT pos) AS unique_positions,
       sum(event_units) AS gross_base_units,sum(clean_amount) AS unmixed_payment_base_units,
       count_if(clean_amount IS NULL) AS legs_needing_rate
FROM tagged GROUP BY 1,2,3,4 ORDER BY 1,2,3,4
""")
make('02_dune_positions',"""
SELECT payment,debt_result,pool_flash,
       sum(repay_events) AS repay_events, count(*) AS position_actions,
       count(DISTINCT tx) AS transactions,count(DISTINCT pos) AS unique_positions,
       count_if(withdrawals>0) AS same_tx_withdrawals,
       count_if(xlm_out>0) AS same_tx_xlm,
       count_if(usdc_events>0) AS actions_with_usdc_repay,
       sum(CASE WHEN payment IN ('full','partial') THEN clean_usdc ELSE 0 END) AS unmixed_usdc_base_units
FROM labeled WHERE repay_events>0 GROUP BY 1,2,3 ORDER BY 1,2,3
""")
make('03_dune_weekly',"""
SELECT CAST(date_trunc('week',day) AS date) AS week_utc,
       sum(repay_events) AS raw_repay_events,sum(flash_events) AS flash_loan_events,
       count_if(payment='full') AS closures,count_if(payment='partial') AS partials,
       count_if(payment='full' AND withdrawals>0) AS close_with_withdrawal,
       count_if(payment='full' AND tx_flash>0) AS close_with_pool_flash,
       count_if(payment='partial' AND tx_flash>0) AS partial_with_pool_flash,
       count_if(payment='unclassified') AS unclassified,
       count(DISTINCT CASE WHEN payment IN ('full','partial') THEN pos END) AS unique_positions,
       sum(CASE WHEN payment IN ('full','partial') THEN clean_usdc ELSE 0 END) AS usdc_base_units,
       count_if(received>0) AS actions_receiving_liquidation_debt
FROM labeled GROUP BY 1 ORDER BY 1
""")
make('04_dune_draws',"""
, draws AS (
 SELECT t.symbol,e.pos,e.amt,
   CASE WHEN e.amt<100000000 THEN 1 WHEN e.amt<1000000000 THEN 2
        WHEN e.amt<5000000000 THEN 3 WHEN e.amt<10000000000 THEN 4
        WHEN e.amt<50000000000 THEN 5 WHEN e.amt<100000000000 THEN 6
        WHEN e.amt<1000000000000 THEN 7 WHEN e.amt<10000000000000 THEN 8 ELSE 9 END AS band_order
 FROM ev e JOIN tokens t ON e.token=t.token WHERE e.k='borrow'
)
SELECT symbol,band_order,count(*) AS draws,count(DISTINCT pos) AS unique_positions,
       sum(amt) AS draw_base_units FROM draws GROUP BY 1,2 ORDER BY 1,2
""")
make('05_dune_withdrawals',"""
, flags AS (
 SELECT c.tid,c.pos,c.withdrawals,c.ts,
        max(CASE WHEN w.tid IS NOT NULL THEN 1 ELSE 0 END) AS is_near,
        max(CASE WHEN w.tid<c.tid THEN 1 ELSE 0 END) AS earlier,
        max(CASE WHEN w.tid>c.tid THEN 1 ELSE 0 END) AS later
 FROM labeled c LEFT JOIN per_position w ON w.pos=c.pos AND w.withdrawals>0
      AND w.ts BETWEEN c.ts - INTERVAL '300' SECOND AND c.ts + INTERVAL '300' SECOND
 WHERE c.payment='full' AND c.repay_events>0
 GROUP BY 1,2,3,4
)
-- Broad time association, even after reborrowing. See the stricter continuity
-- and right-censoring rules in the locally verified closure_windows.csv.
SELECT count(*) AS full_debt_closes,count(DISTINCT pos) AS unique_closed,
       count_if(withdrawals>0) AS same_tx,sum(is_near) AS near_5m,
       sum(earlier) AS before_5m,sum(later) AS after_5m,
       100.0*count_if(withdrawals>0)/nullif(count(*),0) AS same_tx_pct
FROM flags
""")

make('06_dune_episodes',"""
, episodes AS (
 SELECT l.*,
   max(CASE WHEN greatest(x_before,u_before,e_before)=0 AND greatest(x_after,u_after,e_after)>0 THEN ts END)
      OVER (PARTITION BY pos ORDER BY ledger,tid ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS opened_at,
   max(CASE WHEN greatest(x_before,u_before,e_before)=0 AND greatest(x_after,u_after,e_after)>0 THEN ledger END)
      OVER (PARTITION BY pos ORDER BY ledger,tid ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS opened_ledger
 FROM labeled l
), age AS (
 SELECT pos,tid,opened_ledger,ledger,withdrawals,
    CASE WHEN opened_at IS NULL THEN 0
         WHEN ts<=opened_at+INTERVAL '300' SECOND THEN 1
         WHEN ts<=opened_at+INTERVAL '3600' SECOND THEN 2
         WHEN ts<=opened_at+INTERVAL '86400' SECOND THEN 3
         WHEN ts<=opened_at+INTERVAL '604800' SECOND THEN 4
         WHEN ts<=opened_at+INTERVAL '2592000' SECOND THEN 5 ELSE 6 END AS band_order
 FROM episodes WHERE payment='full'
)
-- Right-closed intervals: 0–5min, >5min–1h, >1h–1d, >1d–7d, >7d–30d, >30d.
SELECT band_order,count(*) AS closes,count(DISTINCT pos) AS unique_positions,
       count_if(ledger=opened_ledger) AS same_ledger_separate_tx,
       count_if(withdrawals>0) AS same_tx_withdrawals
FROM age GROUP BY 1 ORDER BY 1
""")

make('07_dune_auctions',"""
, auction_rows AS (
 SELECT k,kind,tx,pos,json_extract_scalar(payload,'$.vec[0].address') AS filler
 FROM ev WHERE k IN ('new_auction','fill_auction','delete_auction')
), tx_summary AS (
 SELECT tx,sum(repay_events) AS cnt,sum(flash_events) AS flash_cnt FROM labeled GROUP BY 1
)
SELECT a.kind,count_if(k='new_auction') AS created,count_if(k='delete_auction') AS deleted,
       count_if(k='fill_auction') AS fills,
       count(DISTINCT CASE WHEN k='fill_auction' THEN a.tx END) AS fill_transactions,
       count(DISTINCT CASE WHEN k='fill_auction' THEN a.pos END) AS targets,
       count(DISTINCT CASE WHEN k='fill_auction' THEN a.filler END) AS fillers,
       count(DISTINCT CASE WHEN k='fill_auction' AND t.cnt>0 THEN t.tx END) AS fill_tx_with_repay,
       count(DISTINCT CASE WHEN k='fill_auction' AND t.flash_cnt>0 THEN t.tx END) AS fill_tx_with_pool_flash
FROM auction_rows a LEFT JOIN tx_summary t ON a.tx=t.tx GROUP BY 1 ORDER BY 1
""")

make('08_dune_market_fit',"""
, windows(sample,lo,hi) AS (
 VALUES ('original',66003353,66093352),
        ('previously_unknown',66003353,66079352),
        ('known_suffix',66079353,66093352),
        ('later_sample',66107952,66197951)
), usdc AS (
 SELECT sample,lo,hi,c.tid,c.pos,c.ts,c.usdc_events,c.payment,
        u.flashes,c.u_before,c.u_after,u.delta,u.given,u.burned
 FROM labeled c JOIN leg u ON c.tid=u.tid AND c.pos=u.pos AND u.idx=1
 JOIN windows w ON c.ledger BETWEEN w.lo AND w.hi
 WHERE c.usdc_events>0
), hits AS (
 SELECT r.sample,r.tid,r.pos,r.usdc_events,r.payment,r.flashes,r.u_before,r.u_after,r.delta,r.given,r.burned,
     max(CASE WHEN w.tid IS NOT NULL THEN 1 ELSE 0 END) AS near_xlm,
     max(CASE WHEN w.tid=r.tid THEN 1 ELSE 0 END) AS same_tx
 FROM usdc r LEFT JOIN per_position w ON w.pos=r.pos AND w.xlm_out>0
    AND w.ledger BETWEEN r.lo AND r.hi
    AND w.ts BETWEEN r.ts-INTERVAL '300' SECOND AND r.ts+INTERVAL '300' SECOND
 GROUP BY 1,2,3,4,5,6,7,8,9,10,11
)
SELECT sample,sum(usdc_events) AS repay_events,count(DISTINCT tid) AS transactions,
       count(DISTINCT pos) AS unique_positions,count_if(flashes>0) AS same_usdc_flash,
       count_if(flashes>0 AND u_before=0 AND u_after=0) AS flash_zero_zero,
       count_if(payment='full' AND delta < -given AND burned>0) AS full_all_debts,
       count_if(payment='partial' AND delta < -given AND burned>0) AS partial,
       sum(near_xlm) AS near_5m,count(DISTINCT CASE WHEN near_xlm>0 THEN pos END) AS near_positions,
       sum(same_tx) AS same_tx
FROM hits GROUP BY 1 ORDER BY 1
""")

make('09_dune_balances',"""
, point(label,through_ledger) AS (
 VALUES ('2026-12-24T22:57:47Z',66172327),('2026-12-26T10:33:34Z',66197951),
        ('2026-12-26-recheck',66198175),('end_of_scope',2147483647)
), balances AS (
 SELECT c.label,l.pos,sum(l.dx) AS x,sum(l.du) AS u,sum(l.de) AS e
 FROM point c JOIN labeled l ON l.ledger<=c.through_ledger GROUP BY 1,2
)
SELECT label,count_if(greatest(x,u,e)>0) AS indebted_positions,
       count_if(u>0) AS usdc_positions,sum(x) AS xlm_shares_raw,sum(u) AS usdc_shares_raw,
       sum(e) AS eurc_shares_raw,count_if(least(x,u,e)<0) AS negative_balances
FROM balances GROUP BY 1 ORDER BY 1
""")

make('10_dune_exit_windows',"""
, active AS (
 SELECT l.*,
   max(CASE WHEN greatest(x_after,u_after,e_after)>0 THEN tid END) OVER
     (PARTITION BY pos ORDER BY ledger,tid ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS last_indebted
 FROM labeled l
), collateral AS (
 SELECT pos,tid,ts,idx,wd,
   max(CASE WHEN dep>0 THEN tid END) OVER
     (PARTITION BY pos,idx ORDER BY ledger,tid ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS last_deposit
 FROM leg
), outs AS (
 SELECT v.pos,v.tid,v.ts,v.idx,a.last_indebted,v.last_deposit
 FROM collateral v JOIN active a ON a.pos=v.pos AND a.tid=v.tid
 WHERE v.wd>0
), flags AS (
 SELECT c.tid,c.pos,c.ts,c.withdrawals,
    min(o.ts) AS next_withdrawal
 FROM active c LEFT JOIN outs o ON c.pos=o.pos AND o.tid>c.tid
    AND o.ts<=c.ts+INTERVAL '86400' SECOND
    AND (o.last_indebted IS NULL OR o.last_indebted<c.tid)
    AND (o.last_deposit IS NULL OR o.last_deposit<c.tid)
 WHERE c.payment='full'
 GROUP BY 1,2,3,4
)
-- Output below uses one observation per confirmed close. A later withdrawal
-- must precede further borrowing and any new deposit of that collateral asset.
-- A deposit in the close itself also disqualifies a later matching withdrawal.
-- Net balance checks live in the independent XDR pipeline.
SELECT count(*) AS full_debt_closes,
       count_if(withdrawals>0) AS same_tx,
       count_if(ts+INTERVAL '300' SECOND < TIMESTAMP '2026-12-30 00:00:00 UTC') AS eligible_5m,
       count_if(ts+INTERVAL '300' SECOND < TIMESTAMP '2026-12-30 00:00:00 UTC'
         AND (withdrawals>0 OR next_withdrawal<=ts+INTERVAL '300' SECOND)) AS same_or_after_5m,
       count_if(ts+INTERVAL '3600' SECOND < TIMESTAMP '2026-12-30 00:00:00 UTC') AS eligible_1h,
       count_if(ts+INTERVAL '3600' SECOND < TIMESTAMP '2026-12-30 00:00:00 UTC'
         AND (withdrawals>0 OR next_withdrawal<=ts+INTERVAL '3600' SECOND)) AS same_or_after_1h,
       count_if(ts+INTERVAL '86400' SECOND < TIMESTAMP '2026-12-30 00:00:00 UTC') AS eligible_24h,
       count_if(ts+INTERVAL '86400' SECOND < TIMESTAMP '2026-12-30 00:00:00 UTC'
         AND (withdrawals>0 OR next_withdrawal IS NOT NULL)) AS same_or_after_24h
FROM flags
""")
make('11_dune_payment_origin',"""
, openings AS (
 SELECT l.*,
    CASE WHEN greatest(x_before,u_before,e_before)=0 AND greatest(x_after,u_after,e_after)>0 THEN 1 ELSE 0 END AS opened
 FROM labeled l
), ids AS (
 SELECT o.*,
        sum(opened) OVER (PARTITION BY pos ORDER BY ledger,tid ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS episode
 FROM openings o
), by_episode AS (
 SELECT i.*,
    max(CASE WHEN opened=1 THEN
        CASE WHEN received>0 AND draws>0 THEN 'mixed'
             WHEN received>0 THEN 'liquidation'
             WHEN flash_events>0 AND draws>0 THEN 'mixed'
             WHEN flash_events>0 THEN 'flash_remainder'
             WHEN draws>0 THEN 'borrow' ELSE 'unclassified' END END)
       OVER (PARTITION BY i.pos,i.episode) AS episode_origin
 FROM ids i LEFT JOIN
     (SELECT tid,pos,count(*) AS draws FROM ev WHERE k='borrow' GROUP BY 1,2) v
  ON i.tid=v.tid AND i.pos=v.pos
)
SELECT episode_origin,count(*) AS position_actions,count(DISTINCT pos) AS unique_positions,
       count_if(payment='full') AS full_payments,count_if(payment='partial') AS partial_payments,
       count_if(tx_flash>0) AS with_pool_flash,
       sum(clean_usdc) AS unmixed_usdc_base_units
FROM by_episode WHERE payment IN ('full','partial')
GROUP BY 1 ORDER BY 1
""")

assets=(src/'dune_assets.sql').read_text()
make('12_dune_single_pair',assets+"""
-- Structure before the payment, independent of wallet balances or product eligibility.
SELECT substr(l.pos,1,1) AS address_type,l.payment,
       count(*) AS position_actions,count(DISTINCT l.pos) AS unique_positions,
       count_if(l.xlm_out>0 AND h.cx1<h.cx0) AS xlm_out_in_tx,
       count_if(l.tx_flash>0) AS pool_flash_in_tx,
       sum(l.clean_usdc) AS unmixed_usdc_base_units
FROM labeled l JOIN portfolio h ON h.tid=l.tid AND h.pos=l.pos
WHERE l.payment IN ('full','partial')
  AND l.x_before=0 AND l.u_before>0 AND l.e_before=0
  AND h.cx0>0 AND h.cu0=0 AND h.ce0=0 AND h.sx0=0 AND h.su0=0 AND h.se0=0
GROUP BY 1,2 ORDER BY 1,2
""")
make('13_dune_asset_check',assets+"""
-- Negative balances or a mismatch with end_state.csv indicate an unusable replay.
, ranked AS (
 SELECT p.*,row_number() OVER (PARTITION BY pos ORDER BY ledger DESC,tid DESC) AS r
 FROM portfolio p
)
SELECT count_if(least(cx1,cu1,ce1,sx1,su1,se1)<0) AS negative_balances,
   sum(CASE WHEN r=1 THEN cx1+sx1 ELSE 0 END) AS xlm_b_supply,
   sum(CASE WHEN r=1 THEN cu1+su1 ELSE 0 END) AS usdc_b_supply,
   sum(CASE WHEN r=1 THEN ce1+se1 ELSE 0 END) AS eurc_b_supply
FROM ranked
""")

panel=assets.split(', asset_states AS')[0]+'\n'+(src/'dune_panel.sql').read_text()
make('14_dune_open_pairs',panel+"""
, ranked AS (
 SELECT s.*,sum(CASE WHEN strict_pair THEN 1 ELSE 0 END) OVER (PARTITION BY pos ORDER BY anchor) AS seen
 FROM snapshots s
)
SELECT anchor,count(*) AS open_positions,count_if(u>0) AS usdc_positions,
       count_if(strict_pair) AS strict_pair_g,count_if(strict_pair AND seen=1) AS new_positions
FROM ranked GROUP BY 1 ORDER BY 1
""")
make('15_dune_followup',panel+"""
-- Entry is the first UTC midnight at which the position is observed as a strict G pair.
-- No use of future activity to select membership. Stay within that debt episode.
, entrants AS (
 SELECT s.*,row_number() OVER (PARTITION BY pos ORDER BY anchor) AS visit
 FROM snapshots s WHERE strict_pair
), windows AS (
 SELECT horizon_days,anchor+INTERVAL '1' DAY * horizon_days AS until_ts,
        episode_end,close_at,next_partial
 FROM entrants CROSS JOIN (VALUES (1),(7),(30)) AS h(horizon_days) WHERE visit=1
), horizon AS (
 SELECT w.*,until_ts < TIMESTAMP '2026-12-30 00:00:00 UTC' AS usable FROM windows w
)
SELECT horizon_days,count(*) AS unique_positions,count_if(usable) AS eligible,count_if(NOT usable) AS censored,
       count_if(usable AND close_at<=until_ts) AS full_closes,
       count_if(usable AND (episode_end IS NULL OR episode_end>until_ts) AND next_partial<=until_ts) AS partial_only,
       count_if(usable AND episode_end<=until_ts AND close_at IS NULL) AS nonpayment_end,
       count_if(usable AND (episode_end IS NULL OR episode_end>until_ts)
           AND (next_partial IS NULL OR next_partial>until_ts)) AS no_payment_open
FROM horizon GROUP BY 1 ORDER BY 1
""")

make('16_dune_debt_share_supply',"""
SELECT symbol,
   sum(CASE WHEN k='borrow' THEN delta ELSE 0 END) AS ordinary_mint,
   sum(CASE WHEN k='flash_loan' THEN delta ELSE 0 END) AS flash_mint,
   sum(CASE WHEN k='auction_in' THEN delta ELSE 0 END) AS incoming_auction,
   sum(CASE WHEN k='auction_out' THEN -delta ELSE 0 END) AS outgoing_auction,
   sum(CASE WHEN k='repay' THEN -delta ELSE 0 END) AS burned,
   sum(delta) AS final_supply
FROM movement JOIN tokens USING(token)
GROUP BY 1 ORDER BY 1
""")

make('17_dune_external_flash',"""
-- Optional and potentially expensive. This extra scan reads topics of other
-- contracts. Do not execute with paid compute or without a free cost cap.
, tx_marker AS (
 SELECT DISTINCT e.transaction_hash AS tx
 FROM stellar.history_contract_events e
 JOIN (SELECT DISTINCT tx FROM ev WHERE k='repay') r ON r.tx=e.transaction_hash
 WHERE e.closed_at_date BETWEEN DATE '2026-10-06' AND DATE '2026-12-29'
   AND e.ledger_sequence>=64792948 AND e.type=1 AND e.successful AND e.in_successful_contract_call
   AND e.contract_id<>'CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO'
   AND json_extract_scalar(e.topics_decoded,'$[0].symbol') IN ('flash_loan','flashloan')
), combined AS (
 SELECT l.pos,l.tx,l.payment,l.debt_result,l.repay_events,
    CASE WHEN l.tx_flash>0 THEN l.pool_flash WHEN m.tx IS NOT NULL THEN 'other_contract_in_tx'
         ELSE 'no_observed_flash' END AS flash_evidence,
    CASE WHEN m.tx IS NULL THEN 0 ELSE 1 END AS external_flag
 FROM labeled l LEFT JOIN tx_marker m ON l.tx=m.tx
 WHERE l.repay_events>0
)
SELECT payment,debt_result,flash_evidence,count(*) AS position_actions,count(DISTINCT pos) AS unique_positions,
       count(DISTINCT tx) AS transactions,sum(repay_events) AS raw_repay_events,
       sum(external_flag) AS with_external_marker
FROM combined GROUP BY 1,2,3 ORDER BY 1,2,3
""")
make('18_dune_pair_withdrawals',assets+"""
, active AS (
 SELECT l.*,
   max(CASE WHEN greatest(x_after,u_after,e_after)>0 THEN tid END) OVER
     (PARTITION BY pos ORDER BY ledger,tid ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS last_indebted
 FROM labeled l
), xlm AS (
 SELECT pos,tid,wd,max(CASE WHEN dep>0 THEN tid END) OVER
     (PARTITION BY pos ORDER BY ledger,tid ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS last_deposit
 FROM leg WHERE idx=0
), markers AS (
 SELECT a.pos,a.ts,a.tid,a.last_indebted,x.last_deposit,
        coalesce(x.wd,0)>0 AND h.cx1<h.cx0 AS out_xlm,
        a.payment='full' AND a.u_before>0 AND a.x_before=0 AND a.e_before=0
         AND h.cx0>0 AND h.cu0=0 AND h.ce0=0 AND h.sx0=0 AND h.su0=0 AND h.se0=0 AS strict_close
 FROM active a JOIN portfolio h ON h.tid=a.tid AND h.pos=a.pos
 LEFT JOIN xlm x ON x.tid=a.tid AND x.pos=a.pos
 WHERE substr(a.pos,1,1)='G'
), matched AS (
 SELECT a.pos,a.tid,a.ts,a.out_xlm,min(b.ts) AS next_out
 FROM markers a LEFT JOIN markers b ON b.pos=a.pos AND b.tid>a.tid AND b.out_xlm
   AND b.ts<=a.ts+INTERVAL '86400' SECOND
   AND (b.last_indebted IS NULL OR b.last_indebted<a.tid)
   AND (b.last_deposit IS NULL OR b.last_deposit<a.tid)
 WHERE a.strict_close GROUP BY 1,2,3,4
), horizon AS (
 SELECT pos,sec,ts+INTERVAL '1' SECOND*sec<TIMESTAMP '2026-12-30 00:00:00 UTC' AS usable,
        out_xlm OR (sec>0 AND next_out<=ts+INTERVAL '1' SECOND*sec) AS hit
 FROM matched CROSS JOIN (VALUES (0),(300),(3600),(86400)) AS w(sec)
)
SELECT sec,count(*) AS all_closures,count_if(usable) AS eligible,count_if(usable AND hit) AS with_xlm_out,
       count(DISTINCT CASE WHEN usable AND hit THEN pos END) AS unique_matched
FROM horizon GROUP BY 1 ORDER BY 1
""")

make('19_dune_headline',"""
-- Whole-window distinct counts must be computed here, never by summing weeks.
, repay_actions AS (
 SELECT payment,tx,pos,repay_events,tx_flash,withdrawals,
        payment IN ('full','partial') AS paid
 FROM labeled WHERE repay_events>0
)
SELECT sum(repay_events) AS raw_repay_events,count(*) AS all_actions,
       count_if(paid) AS prior_payments,
       count(DISTINCT CASE WHEN paid THEN tx END) AS payment_transactions,
       count(DISTINCT CASE WHEN paid THEN pos END) AS unique_positions,
       count_if(payment='full') AS full_payments,
       count(DISTINCT CASE WHEN payment='full' THEN pos END) AS closing_positions,
       count_if(payment='partial') AS partial_payments,
       count(DISTINCT CASE WHEN payment='partial' THEN pos END) AS partial_positions,
       count_if(payment='full' AND tx_flash>0) AS full_with_pool_flash,
       count_if(payment='partial' AND tx_flash>0) AS partial_with_pool_flash,
       count_if(payment='flash_no_reduction') AS flash_no_reduction,
       count_if(payment='liquidation') AS liquidation_settlements,
       count_if(payment='unclassified') AS unclassified,
       count_if(payment='full' AND withdrawals>0) AS closed_with_withdrawal,
       count_if(payment='partial' AND withdrawals>0) AS partial_with_withdrawal,
       count_if(NOT paid AND payment NOT IN ('flash_no_reduction','liquidation','unclassified')) AS other_actions
FROM repay_actions
""")

make('20_dune_quantiles',"""
-- Exact nearest-rank percentiles. Keep counts next to the number of skipped legs.
, measures AS (
 SELECT symbol,'borrow_draw' AS measure,e.pos,e.amt AS amount
 FROM ev e JOIN tokens t ON e.token=t.token WHERE e.k='borrow'
 UNION ALL
 SELECT l.symbol,'payment',l.pos,
    CASE WHEN l.burned=-l.delta-l.given THEN l.event_units END AS amount
 FROM leg l JOIN labeled p ON p.tid=l.tid AND p.pos=l.pos
 WHERE p.payment IN ('full','partial') AND l.delta < -l.given AND l.burned>0
), ranks AS (
 SELECT symbol,measure,pos,amount,
    row_number() OVER (PARTITION BY symbol,measure ORDER BY amount NULLS LAST) AS rn,
    count(amount) OVER (PARTITION BY symbol,measure) AS n
 FROM measures
)
SELECT symbol,measure,count(*) AS observed,count(amount) AS priced,
       count_if(amount IS NULL) AS need_reserve_rate,
       count(DISTINCT pos) AS unique_positions,
       sum(amount) AS sum_base_units,
       max(CASE WHEN rn=ceil(n*0.10) THEN amount END) AS p10_base_units,
       max(CASE WHEN rn=ceil(n*0.25) THEN amount END) AS p25_base_units,
       max(CASE WHEN rn=ceil(n*0.50) THEN amount END) AS p50_base_units,
       max(CASE WHEN rn=ceil(n*0.75) THEN amount END) AS p75_base_units,
       max(CASE WHEN rn=ceil(n*0.90) THEN amount END) AS p90_base_units
FROM ranks GROUP BY 1,2 ORDER BY 1,2
""")
