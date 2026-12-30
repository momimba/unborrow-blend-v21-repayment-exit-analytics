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
), asset_states AS (
 SELECT m.*,sum(dcx) OVER w AS cx1,sum(dcu) OVER w AS cu1,sum(dce) OVER w AS ce1,
    sum(dsx) OVER w AS sx1,sum(dsu) OVER w AS su1,sum(dse) OVER w AS se1
 FROM asset_moves m
 WINDOW w AS (PARTITION BY pos ORDER BY ledger,tid ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)
), portfolio AS (
 SELECT a.*,cx1-dcx AS cx0,cu1-dcu AS cu0,ce1-dce AS ce0,
             sx1-dsx AS sx0,su1-dsu AS su0,se1-dse AS se0
 FROM asset_states a
)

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
FROM horizon GROUP BY 1 ORDER BY 1;
