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
), draws AS (
 SELECT t.symbol,e.pos,e.amt,
   CASE WHEN e.amt<100000000 THEN 1 WHEN e.amt<1000000000 THEN 2
        WHEN e.amt<5000000000 THEN 3 WHEN e.amt<10000000000 THEN 4
        WHEN e.amt<50000000000 THEN 5 WHEN e.amt<100000000000 THEN 6
        WHEN e.amt<1000000000000 THEN 7 WHEN e.amt<10000000000000 THEN 8 ELSE 9 END AS band_order
 FROM ev e JOIN tokens t ON e.token=t.token WHERE e.k='borrow'
)
SELECT symbol,band_order,count(*) AS draws,count(DISTINCT pos) AS unique_positions,
       sum(amt) AS draw_base_units FROM draws GROUP BY 1,2 ORDER BY 1,2;
