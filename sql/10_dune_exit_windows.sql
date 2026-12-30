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
FROM flags;
