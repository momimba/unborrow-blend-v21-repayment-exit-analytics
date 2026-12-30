"""Synthetic edge cases for the same SQL source. Runs only in isolated, in-memory DuckDB."""
from pathlib import Path
import json
import duckdb
import sqlglot

def run(root=Path(__file__).resolve().parents[1]):
    if not __debug__:raise SystemExit('Run tests without -O')
    q=root/'sql'
    def transpile(text):return sqlglot.transpile(text,read='trino',write='duckdb')[0]
    db=duckdb.connect(':memory:',config={'threads':1})
    db.execute("SET TimeZone='UTC'")
    db.execute('CREATE SCHEMA stellar')
    db.execute('''CREATE TABLE stellar.history_contract_events
        (closed_at_date DATE,closed_at TIMESTAMPTZ,ledger_sequence BIGINT,transaction_id BIGINT,
        transaction_hash BLOB,contract_event_xdr VARCHAR,topics_decoded VARCHAR,data_decoded VARCHAR,
        contract_id VARCHAR,successful BOOLEAN,in_successful_contract_call BOOLEAN,type BIGINT)''')
    pool='CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO'
    x,u,e=['CAS3J7GYLGXMF6TDJBBYYSE3HQ6BBSMLNUQ34T6TZMYMW2EVH34XOWMA',
           'CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75',
           'CDTKPWPLOURQA2SGTKTUQOWRCBZEORB4BWBOMJ3D3ZTQQSGE5F6JBQLV']
    # All operations in one synthetic ledger. Order cannot come from timestamps or hashes.
    n=65300000
    def add(order,who,op,t,v,successful=True):
        topics=[{'symbol':op},{'address':t},{'address':who}]
        payload={'vec':[{'i128':str(v)},{'i128':str(v)}]}
        if op=='fill_auction':
            topics[1]={'u32':0}
            bid={'map':[{'key':{'address':u},'val':{'i128':str(v)}}]}
            payload={'vec':[{'address':'C_fill'},{'i128':'100'},{'map':[
                {'key':{'symbol':'bid'},'val':bid},{'key':{'symbol':'block'},'val':{'u32':n}},
                {'key':{'symbol':'lot'},'val':{'map':[]}}]}]}
        db.execute('INSERT INTO stellar.history_contract_events VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
            ['2026-11-04','2026-11-04 01:00:00+00',n,n*2**32+order*2**12,bytes([200-order]),
            json.dumps([topics,payload]),json.dumps(topics),json.dumps(payload),pool,successful,True,1])
    add(1,'G_a','borrow',u,40)
    add(2,'G_a','flash_loan',u,80)
    add(2,'G_a','repay',u,120)
    add(3,'G_b','borrow',x,25)
    add(3,'G_b','borrow',e,2)
    add(4,'G_b','flash_loan',u,80)
    add(4,'G_b','repay',u,80)
    add(4,'G_b','repay',x,25)
    add(5,'G_b','repay',e,2)
    add(6,'G_c','flash_loan',u,30)
    add(6,'G_c','repay',u,30)
    add(7,'G_d','borrow',u,40)
    add(8,'G_d','repay',u,40)
    add(8,'G_d','borrow',e,7)
    add(9,'G_missing','repay',u,10)
    add(10,'G_old','borrow',u,3)
    add(11,'G_old','repay',u,3)
    add(11,'C_other','flash_loan',x,7)
    add(11,'C_other','repay',x,7)
    add(12,'G_liq','borrow',u,15)
    add(13,'G_liq','fill_auction',u,15)
    add(13,'C_fill','repay',u,15)
    add(14,'G_failed','repay',u,125,False)
    add(15,'G_open','flash_loan',u,60)
    add(15,'G_open','repay',u,50)
    source=(root/'src/dune_base.sql').read_text()
    actual=db.execute(transpile(source+"""
       SELECT payment,debt_result,pool_flash,repay_events,clean_usdc
       FROM labeled WHERE repay_events>0 ORDER BY tid,pos""")).fetchall()
    same,other,none='pool_same_position','pool_other_position','no_pool_flash'
    expected=[
      ('full','full',same,1,0),
      ('partial','partial',same,2,0),
      ('full','full',none,1,0),
      ('flash_no_reduction','zero_zero',same,1,0),
      ('rotation','rotation',none,1,40),
      ('unclassified','unclassified',none,1,10),
      ('flash_no_reduction','zero_zero',same,1,0),
      ('full','full',other,1,3),
      ('liquidation','zero_zero',none,1,0),
      ('flash_no_reduction','opened',same,1,0)]
    assert actual==expected,(actual,expected)
    legs=db.execute(transpile((q/'01_dune_legs.sql').read_text())).fetchall()
    mixed=[r for r in legs if r[0:4]==('USDC','full','full',same)]
    assert len(mixed)==1 and mixed[0][-3:]==(120,None,1)
    positions=db.execute(transpile((q/'02_dune_positions.sql').read_text())).fetchall()
    assert all(r[-1]==0 for r in positions if r[0] not in ('full','partial'))
    whole=db.execute(transpile((q/'19_dune_headline.sql').read_text())).fetchone()
    assert whole[:14]==(11,10,4,4,3,3,3,1,1,2,1,3,1,1),whole
    db.close()
    return {'actions':len(actual),'full_with_pool_marker':2,'partial_despite_zero_in_one_reserve':1,
            'mixed_volume_requires_rate':1,'failed_excluded':1,'mismatches':0}

if __name__=='__main__':print(run())
