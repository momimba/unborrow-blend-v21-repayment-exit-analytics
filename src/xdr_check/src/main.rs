//! Offline guard against projecting guessed field names into the SQL test.
//! Input is an ephemeral pipe from Node. Output contains totals only.
use serde_json::{json, Value};
use std::io::{self, BufRead};
use stellar_xdr::{Limits, ReadXdr, ScVal};

fn decode(raw: &Value) -> Result<Value, &'static str> {
    let val = ScVal::from_xdr_base64(raw.as_str().ok_or("missing")?, Limits::none())
        .map_err(|_| "invalid XDR")?;
    serde_json::to_value(val).map_err(|_| "invalid scval")
}

fn run() -> Result<(), &'static str> {
    let mut count = 0u32;
    let mut fields = 0u32;
    let mut auctions = 0u32;
    for line in io::stdin().lock().lines() {
        let q: Value =
            serde_json::from_str(&line.map_err(|_| "input")?).map_err(|_| "bad record")?;
        let topics: Vec<Value> = q[0]
            .as_array()
            .ok_or("topics")?
            .iter()
            .map(decode)
            .collect::<Result<_, _>>()?;
        if Value::Array(topics.clone()) != q[2] {
            eprintln!("event type {} after {} checks", topics[0]["symbol"], count);
            return Err("topic decoder mismatch");
        }
        let data = decode(&q[1])?;
        if topics[0]["symbol"] == "fill_auction" {
            auctions += 1;
            if data["vec"][0] != q[3]["vec"][0]
                || data["vec"][2]["map"][0]["key"]["symbol"] != "bid"
                || data["vec"][2]["map"][0] != q[3]["vec"][2]["map"][0]
                || data["vec"][2]["map"][2] != q[3]["vec"][2]["map"][2]
            {
                eprintln!("auction kind {} after {} checks", topics[1]["u32"], count);
                return Err("auction decoder mismatch");
            }
        } else if q[3] != Value::Null && data != q[3] {
            eprintln!("event type {} after {} checks", topics[0]["symbol"], count);
            return Err("amount or status decoder mismatch");
        }
        count += 1;
        fields += topics.len() as u32 + 1;
    }
    if count == 0 {return Err("empty");}
    println!("{}",json!({"stellar_xdr":"30.0.0","events":count,"scvals":fields,"auction_fills":auctions,"mismatches":0}));
    Ok(())
}
fn main() {
    if let Err(why)=run() {
        eprintln!("{}",why);
        std::process::exit(1)
    }
}
