-- DuneSQL, Stellar Mainnet. The output is aggregated. Never publish CTE rows.
-- Specific to this pool and cutoff. Run 00 first and verify against local XDR.
-- No event ordinal is required: signs are combined inside each transaction.
-- Preserve multiplicity: the pool emitted identical withdrawals within single transactions.
-- Stop if the 00 source_rows and distinct_xdr_in_tx counts differ from the XDR profile.
-- If new reserves, bad debt, defaults or unrecognized transfers appear, stop and extend the model.
WITH raw_events AS (
 SELECT closed_at_date AS day, closed_at AS ts, ledger_sequence AS ledger,
        transaction_id AS tid, transaction_hash AS tx,
        topics_decoded AS topics, data_decoded AS payload
 FROM stellar.history_contract_events
 WHERE contract_id='CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO'
   AND closed_at_date BETWEEN DATE '2026-10-06' AND DATE '2026-12-29'
   AND ledger_sequence>=64792948 AND type=1 AND successful AND in_successful_contract_call
), ev AS (
 SELECT day,ts,ledger,tid,tx,payload,
        json_extract_scalar(topics,'$[0].symbol') AS k,
        json_extract_scalar(topics,'$[1].address') AS token,
        json_extract_scalar(topics,'$[2].address') AS pos,
        try_cast(json_extract_scalar(topics,'$[1].u32') AS integer) AS kind,
        try_cast(json_extract_scalar(payload,'$.vec[0].i128') AS decimal(38,0)) AS amt,
        try_cast(json_extract_scalar(payload,'$.vec[1].i128') AS decimal(38,0)) AS units
 FROM raw_events
), tokens(token,idx,symbol) AS (
 VALUES
   ('CAS3J7GYLGXMF6TDJBBYYSE3HQ6BBSMLNUQ34T6TZMYMW2EVH34XOWMA',0,'XLM'),
   ('CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75',1,'USDC'),
   ('CDTKPWPLOURQA2SGTKTUQOWRCBZEORB4BWBOMJ3D3ZTQQSGE5F6JBQLV',2,'EURC')
), auction_debt AS (
 -- Fill type 0 relocates dTokens from liquidated user to filler. No cash implied.
 SELECT e.day,e.ts,e.ledger,e.tid,e.tx,e.pos AS victim,
        json_extract_scalar(e.payload,'$.vec[0].address') AS filler,
        json_extract_scalar(item,'$.key.address') AS token,
        CAST(json_extract_scalar(item,'$.val.i128') AS decimal(38,0)) AS moved
 FROM ev e
 CROSS JOIN UNNEST(CAST(json_extract(e.payload,'$.vec[2].map[0].val.map') AS ARRAY(JSON))) AS m(item)
 WHERE e.k='fill_auction' AND e.kind=0
   AND json_extract_scalar(e.payload,'$.vec[2].map[0].key.symbol')='bid'
), movement AS (
 SELECT day,ts,ledger,tid,tx,pos,token,k,amt,
        CASE WHEN k='repay' THEN -units WHEN k IN ('borrow','flash_loan') THEN units ELSE 0 END AS delta
 FROM ev WHERE k IN ('borrow','flash_loan','repay','withdraw_collateral','supply_collateral')
 UNION ALL
 SELECT day,ts,ledger,tid,tx,victim,token,'auction_out',0,-moved FROM auction_debt
 UNION ALL
 SELECT day,ts,ledger,tid,tx,filler,token,'auction_in',0,moved FROM auction_debt
), leg AS (
 SELECT day,ts,ledger,tid,tx,pos,idx,symbol,
    sum(delta) AS delta, sum(CASE WHEN k='auction_out' THEN -delta ELSE 0 END) AS given,
    sum(CASE WHEN k='auction_in' THEN delta ELSE 0 END) AS taken,
    sum(CASE WHEN k='repay' THEN -delta ELSE 0 END) AS burned,
    sum(CASE WHEN k='repay' THEN amt ELSE 0 END) AS event_units,
    sum(CASE WHEN k='borrow' THEN amt ELSE 0 END) AS borrow_units,
    count_if(k='repay') AS events, count_if(k='flash_loan') AS flashes,
    count_if(k='withdraw_collateral' AND amt>0) AS wd,
    count_if(k='supply_collateral' AND amt>0) AS dep
 FROM movement JOIN tokens USING(token)
 GROUP BY 1,2,3,4,5,6,7,8
), per_position AS (
 SELECT day,ts,ledger,tid,tx,pos,
        sum(CASE WHEN idx=0 THEN delta ELSE 0 END) AS dx,
        sum(CASE WHEN idx=1 THEN delta ELSE 0 END) AS du,
        sum(CASE WHEN idx=2 THEN delta ELSE 0 END) AS de,
        sum(events) AS repay_events, sum(flashes) AS flash_events, sum(wd) AS withdrawals,
        sum(dep) AS deposits, sum(given) AS sent, sum(taken) AS received,
        count_if(delta < -given AND burned>0) AS repaid_reserves,
        sum(CASE WHEN idx=1 THEN events ELSE 0 END) AS usdc_events,
        sum(CASE WHEN idx=0 THEN wd ELSE 0 END) AS xlm_out,
        sum(CASE WHEN idx=1 THEN event_units ELSE 0 END) AS usdc_event_units,
        sum(CASE WHEN idx=1 AND delta < -given AND burned=-delta-given THEN event_units ELSE 0 END) AS clean_usdc,
        sum(CASE WHEN idx=1 THEN borrow_units ELSE 0 END) AS drawn_usdc
 FROM leg GROUP BY 1,2,3,4,5,6
), states AS (
 SELECT p.*,
   sum(dx) OVER w AS x_after, sum(du) OVER w AS u_after, sum(de) OVER w AS e_after,
   sum(flash_events) OVER (PARTITION BY tx) AS tx_flash
 FROM per_position p
 WINDOW w AS (PARTITION BY pos ORDER BY ledger,tid ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)
), outcomes AS (
 SELECT s.*,x_after-dx AS x_before,u_after-du AS u_before,e_after-de AS e_before,
 CASE
   WHEN least(x_after,u_after,e_after,x_after-dx,u_after-du,e_after-de)<0 THEN 'unclassified'
   WHEN greatest(x_after-dx,u_after-du,e_after-de)=0 AND greatest(x_after,u_after,e_after)=0 THEN 'zero_zero'
   WHEN greatest(x_after-dx,u_after-du,e_after-de)=0 THEN 'opened'
   WHEN greatest(x_after,u_after,e_after)=0 THEN 'full'
   WHEN least(dx,du,de)<0 AND greatest(dx,du,de)>0 THEN 'rotation'
   WHEN least(dx,du,de)<0 THEN 'partial'
   WHEN greatest(dx,du,de)>0 THEN 'increased' ELSE 'unchanged' END AS debt_result,
 CASE WHEN flash_events>0 THEN 'pool_same_position' WHEN tx_flash>0 THEN 'pool_other_position'
      ELSE 'no_pool_flash' END AS pool_flash
 FROM states s
), labeled AS (
 SELECT o.*,
 CASE WHEN debt_result='unclassified' THEN 'unclassified'
      WHEN repaid_reserves>0 AND sent>0 THEN 'mixed_transfer'
      WHEN repaid_reserves>0 THEN debt_result
      WHEN sent>0 OR received>0 THEN 'liquidation'
      WHEN flash_events>0 THEN 'flash_no_reduction'
      WHEN debt_result='zero_zero' THEN 'other_zero_zero' ELSE 'other_no_reduction' END AS payment
 FROM outcomes o
)
, auction_assets AS (
 -- A type-0 liquidation moves bTokens. Interest auction lots are not deposits.
 SELECT e.ledger,e.tid,e.pos AS victim,
        json_extract_scalar(e.payload,'$.vec[0].address') AS filler,
        json_extract_scalar(item,'$.key.address') AS token,
        CAST(json_extract_scalar(item,'$.val.i128') AS decimal(38,0)) AS moved
 FROM ev e
 CROSS JOIN UNNEST(CAST(json_extract(e.payload,'$.vec[2].map[2].val.map') AS ARRAY(JSON))) AS m(item)
 WHERE e.k='fill_auction' AND e.kind=0
   AND json_extract_scalar(e.payload,'$.vec[2].map[2].key.symbol')='lot'
), asset_events AS (
 -- Preserve real repeated events. Repay also creates a row with zero bToken change.
 SELECT ledger,tid,pos,token,
   CASE WHEN k='supply_collateral' THEN units WHEN k='withdraw_collateral' THEN -units ELSE 0 END AS dc,
   CASE WHEN k='supply' THEN units WHEN k='withdraw' THEN -units ELSE 0 END AS ds
 FROM ev WHERE k IN ('supply','withdraw','supply_collateral','withdraw_collateral','repay')
 UNION ALL
 SELECT ledger,tid,victim,token,-moved,0 FROM auction_assets
 UNION ALL
 SELECT ledger,tid,filler,token,moved,0 FROM auction_assets
), asset_moves AS (
 SELECT ledger,tid,pos,
   sum(CASE WHEN idx=0 THEN dc ELSE 0 END) AS dcx,
   sum(CASE WHEN idx=1 THEN dc ELSE 0 END) AS dcu,
   sum(CASE WHEN idx=2 THEN dc ELSE 0 END) AS dce,
   sum(CASE WHEN idx=0 THEN ds ELSE 0 END) AS dsx,
   sum(CASE WHEN idx=1 THEN ds ELSE 0 END) AS dsu,
   sum(CASE WHEN idx=2 THEN ds ELSE 0 END) AS dse
 FROM asset_events JOIN tokens USING(token)
 GROUP BY 1,2,3
)
, dated AS (
 SELECT tid,max(ts) AS instant FROM ev GROUP BY tid
), movements_by_tx AS (
 SELECT tid,pos,dx,du,de,0 AS dcx,0 AS dcu,0 AS dce,0 AS dsx,0 AS dsu,0 AS dse,
       CASE WHEN greatest(x_before,u_before,e_before)=0 AND greatest(x_after,u_after,e_after)>0 THEN 1 ELSE 0 END AS opened,
       CASE WHEN greatest(x_before,u_before,e_before)>0 AND greatest(x_after,u_after,e_after)=0 THEN 1 ELSE 0 END AS ended,
       CASE WHEN payment='full' AND repay_events>0 THEN 1 ELSE 0 END AS closed_by_payment,
       CASE WHEN payment='partial' AND repay_events>0 THEN 1 ELSE 0 END AS paid_part
 FROM labeled
 UNION ALL
 SELECT tid,pos,0,0,0,dcx,dcu,dce,dsx,dsu,dse,0,0,0,0 FROM asset_moves
), shifts AS (
 SELECT tid,pos,sum(dx) AS dx,sum(du) AS du,sum(de) AS de,
       sum(dcx) AS dcx,sum(dcu) AS dcu,sum(dce) AS dce,
       sum(dsx) AS dsx,sum(dsu) AS dsu,sum(dse) AS dse,
       max(opened) AS opened,max(ended) AS ended,max(closed_by_payment) AS closed_by_payment,max(paid_part) AS paid_part
 FROM movements_by_tx GROUP BY 1,2
), inventory AS (
 SELECT tid,pos,instant,ended,closed_by_payment,paid_part,
       sum(dx) OVER w AS x,sum(du) OVER w AS u,sum(de) OVER w AS e,
       sum(dcx) OVER w AS cx,sum(dcu) OVER w AS cu,sum(dce) OVER w AS ce,
       sum(dsx) OVER w AS sx,sum(dsu) OVER w AS su,sum(dse) OVER w AS se,
       sum(opened) OVER w AS episode,
       lead(instant) OVER (PARTITION BY pos ORDER BY tid) AS next_update
 FROM shifts JOIN dated USING (tid)
 WINDOW w AS (PARTITION BY pos ORDER BY tid ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)
), dated_states AS (
 SELECT i.*,
       min(CASE WHEN ended=1 THEN instant END) OVER w2 AS episode_end,
       min(CASE WHEN closed_by_payment=1 THEN instant END) OVER w2 AS close_at,
       min(CASE WHEN paid_part=1 THEN instant END) OVER w2 AS next_partial
 FROM inventory i
 WINDOW w2 AS (PARTITION BY pos,episode ORDER BY tid ROWS BETWEEN 1 FOLLOWING AND UNBOUNDED FOLLOWING)
), midnight_grid AS (
 SELECT TIMESTAMP '2026-10-07 00:00:00 UTC' + INTERVAL '1' DAY * n AS anchor
 FROM UNNEST(sequence(0,83)) AS days(n)
), snapshots AS (
 SELECT anchor,pos,u,episode_end,close_at,next_partial,
        (x=0 AND u>0 AND e=0 AND cx>0 AND cu=0 AND ce=0 AND sx=0 AND su=0 AND se=0 AND substr(pos,1,1)='G') AS strict_pair
 FROM midnight_grid JOIN dated_states
   ON instant<=anchor AND (next_update IS NULL OR next_update>anchor)
 WHERE greatest(x,u,e)>0
)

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
FROM horizon GROUP BY 1 ORDER BY 1;
