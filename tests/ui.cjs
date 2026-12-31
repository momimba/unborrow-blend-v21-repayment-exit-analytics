'use strict';
// Browser regression checks of the static package. No remote service or wallet.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {pathToFileURL}=require('node:url');
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const root=fs.realpathSync(path.resolve(__dirname,'..'));
const output=process.argv[2]&&fs.realpathSync(process.argv[2]);
if(output)assert(!output.startsWith(root+path.sep)&&output!==root,'Save screenshots outside the release');
const prefix='/unborrow-blend-v21-repayment-exit-analytics/';
const local=pathToFileURL(root+path.sep).href;
const reader=['report.html','appendix.html','strict/method.html','methodology.html','data.html','sources.html'];
const tabs={overview:'Overview',size:'Loan sizes',exit:'Collateral',product:'Exit feasibility',rates:'Rates',checks:'Checks'};
const problems=[],links=new Set();
const formats={'.html':'text/html','.svg':'image/svg+xml','.md':'text/plain','.txt':'text/plain',
 '.woff2':'font/woff2','.json':'application/json','.csv':'text/csv','.sql':'text/plain'};
const testServer=http.createServer((req,res)=>{
 try{
   const url=new URL(req.url,'http://127.0.0.1');
   assert(url.pathname.startsWith(prefix)&&req.method==='GET');
   const relative=decodeURIComponent(url.pathname.slice(prefix.length))||'index.html';
   assert(!relative.split('/').some(s=>s.startsWith('.')||!s));
   const file=fs.realpathSync(path.resolve(root,relative));
   assert(file.startsWith(root+path.sep)&&fs.statSync(file).isFile());
   res.writeHead(200,{'Content-Type':formats[path.extname(file)]||'text/plain','Cache-Control':'no-store'});
   res.end(fs.readFileSync(file));
 }catch{res.writeHead(404);res.end();}
});
async function openPage(browser,base,width,scheme='dark'){
 const mobile=width<=768;
 const page=await browser.newPage({viewport:{width,height:mobile?844:980},colorScheme:scheme,
   isMobile:mobile,hasTouch:mobile,locale:'en-US',deviceScaleFactor:1,offline:base===local});
 page.setDefaultTimeout(5500);
 page.on('pageerror',e=>problems.push([width,'script',e.message]));
 page.on('console',e=>{if(e.type()==='error')problems.push([width,'console',e.text().slice(0,200)]);});
 page.on('response',r=>{if(r.status()>=400)problems.push([r.status(),r.url()]);});
 await page.route('**/*',r=>{
   const url=r.request().url();
   if(url.startsWith(base)||url.startsWith('data:'))return r.continue();
   problems.push(['Unexpected request',url.slice(0,100)]);return r.abort();
 });
 return page;
}
async function ready(page){
 await page.evaluate(()=>document.fonts.ready);
 const status=await page.evaluate(()=>[...document.fonts].map(f=>[f.family,f.weight,f.status]));
 assert(status.some(([f,w,s])=>f.includes('Overused Grotesk')&&w==='400'&&s==='loaded'),JSON.stringify(status));
 assert(!status.some(a=>a[2]==='error'));
}
async function scan(page,label){
 const bad=await page.evaluate(()=>{
   const errors=[],all=selector=>[...document.querySelectorAll(selector)];
   if(document.documentElement.scrollWidth>innerWidth+1)errors.push('page overflow');
   const stale=document.body.innerText.match(/\b(?:NaN|undefined|Infinity)\b|__STUDY|__DASHBOARD|\u00b7|[\u0400-\u04ff]|Dune guide|Of which unresolved|Strict addendum/i);
   if(stale)errors.push(['stale label',stale[0]]);
   for(const e of all('main,footer,header,#theme,.tabs a,.table,.scroll,.inset,.fine,.kpis strong,summary,.hrow,select,figure,.statrow,#steps>div,.view .links a')){
     const b=e.getBoundingClientRect();
     if(!b.width||e.closest('details:not([open])')&&e.tagName!=='SUMMARY')continue;
     // The theme button extends its touch target 8px into the header gutter.
     const bleed=e.matches('header')?8:0;
     if(b.left< -1||b.right>innerWidth+1||((!e.matches('.scroll')||innerWidth<=800)&&e.scrollWidth>e.clientWidth+bleed+2))
       errors.push([e.tagName,e.id,e.className,e.scrollWidth,e.clientWidth,e.textContent.slice(0,34)]);
   }
   for(const selector of ['.tabs a','.wcol .wk','.wcol .value','.kpis strong','.statrow dd','#steps strong']){
     const bounds=all(selector).map(e=>e.getBoundingClientRect()).filter(b=>b.width);
     bounds.forEach((b,i)=>bounds.slice(i+1).forEach(k=>{
       if(Math.min(b.right,k.right)-Math.max(b.left,k.left)>1&&Math.min(b.bottom,k.bottom)-Math.max(b.top,k.top)>2)
         errors.push(['text collision',selector]);
     }));
   }
   return errors;
 });
 if(bad.length)problems.push([page.viewportSize().width,label,bad.slice(0,6)]);
}
async function collect(page,base){
 for(const href of await page.locator('a[href],link[href]').evaluateAll(list=>list.map(e=>e.href))){
   if(href.startsWith('data:')||href.startsWith('https://'))continue;
   assert(href.startsWith(base),href);
   const url=new URL(href);
   if(url.hash&&url.pathname===new URL(page.url()).pathname)
     assert(await page.evaluate(id=>!!document.getElementById(id),url.hash.slice(1)),href);
   links.add(url.origin+url.pathname);
 }
}
async function checkCharts(page,label){
 const invalid=await page.evaluate(()=>{
   const issues=[];
   for(const svg of document.querySelectorAll('svg.research,#rates svg')){
     const frame=svg.getBoundingClientRect();
     if(!frame.width)continue;
     const bounds=[...svg.querySelectorAll('text')].map(e=>[e.getBoundingClientRect(),e.textContent]);
     if(!bounds.length)issues.push('missing chart labels');
     for(const [i,[b,text]] of bounds.entries()){
       if(b.left<frame.left-1||b.top<frame.top-1||b.right>frame.right+1||b.bottom>frame.bottom+1)issues.push(['clipped',text]);
       for(const [k,other] of bounds.slice(i+1)){
         if(Math.min(b.right,k.right)-Math.max(b.left,k.left)>2&&Math.min(b.bottom,k.bottom)-Math.max(b.top,k.top)>3)
           issues.push([text,other]);
       }
     }
   }
   return issues;
 });
 if(invalid.length)problems.push([page.viewportSize().width,label,invalid.slice(0,8)]);
}
const number=(n,d=0)=>Number(n).toLocaleString('en-US',{minimumFractionDigits:d,maximumFractionDigits:d});
const percent=n=>number(100*+n,2)+'%';
const tokens=['USDC','XLM','EURC'];
async function views(page,base,width,theme){
 const txt=id=>page.locator('#'+id).innerText();
 const choose=(key,value)=>page.locator('#'+key).selectOption(value);
 const db=await page.locator('#data').evaluate(e=>JSON.parse(e.textContent));
 const where=(key,filter)=>db[key].filter(r=>Object.entries(filter).every(([k,v])=>r[k]===v));
 const go=async id=>{
   const a=page.locator('.tabs a[href="#'+id+'"]');
   if(width<=768)await a.tap();else await a.click();
   assert.equal(await a.getAttribute('aria-current'),'page');
   assert.equal(await page.locator('.view:visible').count(),1);
   assert.equal(await page.locator('.view:visible').getAttribute('id'),id);
   assert.equal(new URL(page.url()).hash,'#'+id);
 };
 assert.equal(await page.locator('html').getAttribute('data-theme'),theme);
 assert.deepEqual(await page.locator('.tabs a').allTextContents(),Object.values(tabs));
 assert.equal(await page.locator('select').count(),7);
 assert.deepEqual(await page.locator('select').evaluateAll(list=>list.map(s=>s.options.length)),[2,3,6,5,2,3,3]);
 assert.equal(await page.locator('a[href="strict/method.html"]').last().innerText(),'Historical exit analysis');
 for(const id of Object.keys(tabs)){
   await go(id);const tag=theme+' '+id;
   await scan(page,tag);
   if(output&&[390,1360].includes(width))
     await page.screenshot({path:path.join(output,[width,theme,id].join('-')+'.png'),fullPage:true});
   const summaries=await page.locator('#'+id+' details>summary').all();
   if(id==='checks')assert.equal(await page.locator('#market-fit').evaluate(e=>e.open),false);
   for(const s of summaries){await s.focus();await page.keyboard.press('Enter');}
   assert.equal(await page.locator('#'+id+' details[open]').count(),summaries.length);
   await scan(page,tag+' expanded');
   if(id==='overview'){
     assert.match(await txt('funding-window'),/79 of 125 direct USDC repayments \(63\.2%\)/);
     assert.equal(await page.locator('#funding-window a').getAttribute('href'),'appendix.html');
     assert.equal(await txt('total'),'387');assert.equal(await txt('position-count'),'50');
     assert.equal(await page.locator('#volume').textContent(),'$842,004.48');
     assert.match(await txt('concentration'),/One position.*58\.5%.*full repayment volume in USD/);
     assert.equal(await page.locator('#wd-matrix circle').count(),168);
     assert.equal(await page.locator('#wd-matrix circle[fill="var(--ok)"]').count(),55);
     assert.match(await txt('matrix'),/Fully repaid/);assert.match(await txt('bridge'),/11,732/);
     assert.match(await txt('flash-insight'),/16 partial repayments and 0 full/);
     assert.equal(await page.locator('#week-table tbody tr').count(),13);
     for(const mode of ['usd','count']){
       await choose('week-mode',mode);
       const buttons=page.locator('.wcol');assert.equal(await buttons.count(),13);
       for(const i of [0,6,12]){
         const b=buttons.nth(i);await b.focus();await page.keyboard.press('Enter');
         assert.equal(await txt('week-caption'),await b.getAttribute('aria-label'));
         assert.equal(await b.getAttribute('aria-pressed'),'true');
         assert.equal((await txt('week-caption')).includes('$'),mode==='usd');
         await page.keyboard.press('Enter');
         assert.equal(await b.getAttribute('aria-pressed'),'false');
       }
       await scan(page,tag+' '+mode);
     }
   }else if(id==='size'){
     for(const asset of tokens){
       await choose('token',asset);
       for(const measure of await page.locator('#metric option').evaluateAll(o=>o.map(x=>x.value))){
         await choose('metric',measure);
         const [row]=where('loan_size_summary',{asset,measure});
         assert.deepEqual(await page.locator('#distribution dd').allTextContents(),[number(row.n),number(row.unique_positions),number(row.p50,2)]);
         assert.deepEqual(await page.locator('#hist b').allTextContents(),where('loan_size_bins',{asset,measure}).map(r=>number(r.count)));
         assert((await txt('hist-title')).endsWith('in '+asset));
         await scan(page,tag+' '+asset+'/'+measure);
       }
     }
     await choose('metric','borrow_draw');await choose('token','USDC');
   }else if(id==='exit'){
     for(const cohort of await page.locator('#cohort option').evaluateAll(o=>o.map(e=>e.value))){
       await choose('cohort',cohort);
       const observed=await page.locator('#window-bars .muted').allTextContents();
       assert.deepEqual(observed,['same_tx','same_tx_all_collateral','same_or_after_5m','same_or_after_1h','same_or_after_24h'].map(window=>{
         const [row]=where('closure_windows',{cohort,window});return row.matched+' / '+row.denominator;
       }));
       await scan(page,tag+' '+cohort);
     }
     await choose('cohort','pool');
   }else if(id==='product'){
     await page.locator('#lookback').focus();await page.keyboard.press('6');
     assert.equal(await page.locator('#lookback').inputValue(),'60');
     for(const m of ['60','5']){
       await choose('lookback',m);
       assert((await txt('step-note')).startsWith(m+' min before'));
       assert.match(await txt('signal'),/3,707\.53[\s\S]*1 episode had a prior liquidation[\s\S]*2 of 2 closes were at status 0[\s\S]*requires status 1/);
       assert.match(await txt('status-note'),/0 of 2.*status 1/);
       const note=(await txt('counterfactual')).replace(/\s+/g,' ');
       assert.match(note,/Observed.*168 of 387 repayments.*Modeled.*Demand remains unproven/);
       assert.match(note,/60\/60 direct Classic comparisons.*10 separate snapshots.*29–30 Dec/);
       assert.match(note,/5 bp opening premium.*0\/234 scenarios.*savings and dealer profit/);
       const block=page.locator('#counterfactual');
       assert.equal(await block.getByRole('link',{name:'60/60 direct Classic comparisons'}).getAttribute('href'),'report.html#dealer-economics');
       assert.equal(await block.getByRole('link',{name:'Dealer Economics on GitHub'}).getAttribute('href'),'https://github.com/momimba/unborrow-dealer-economics');
       assert.equal(await page.locator('#strict-table tbody tr').count(),4);
       for(const h of ['1','30','7']){
         await choose('horizon',h);
         const [r]=where('first_observed_pair',{horizon_days:h,entry:'all'});
         assert((await txt('cohort-note')).startsWith(h+'-day window. '+r.full+' of '+r.eligible));
         await scan(page,tag+' '+m+'/'+h);
       }
     }
   }else if(id==='rates'){
     for(const asset of tokens){
       await choose('rate-asset',asset);
       const samples=where('lendwise_daily',{asset,observed:'1'}),values=samples.map(r=>+r.borrow_base).sort((a,b)=>a-b);
       assert.equal(values.length,85);
       const max=percent(values.at(-1)),median=percent(values[42]),note=await txt('rate-note');
       assert(note.includes('Median borrow APY was '+median)&&note.includes('peaked at '+max),note);
       assert.equal(await page.locator('#apy svg').getAttribute('aria-label'),'Maximum '+max);
       assert.equal(await txt('liquidity-title'),'Supply less debt ('+asset+')');
       assert((await txt('liquidity-note')).includes('Daily means in '+asset+'.'));
       assert.deepEqual(await page.locator('#daily-gap tbody td:nth-child(2)').evaluateAll(c=>c.map(x=>x.textContent.endsWith(' bp'))),[true,true,true,false]);
       assert((await txt('daily-gap')).includes('%'));
       assert.equal(await page.locator('#hourly th').last().textContent(),'Supply less debt (USD)');
       const hourly=where('lendwise_hourly_check',{asset});
       for(const [col,localKey,external,d,scale] of [[2,'local_util','lw_util',3,100],[3,'local_borrow_apy','lw_base_borrow',3,100],[4,'local_supply_apy','lw_post_fee_supply',4,100],[5,'local_liquidity_proxy_usd','lw_liquidity_proxy_usd',2,1]]){
         const cells=await page.locator('#hourly tbody td:nth-child('+col+')').allTextContents();
         const expected=hourly.map(r=>number(+r[localKey]*scale,d)+' / '+(r[external]===''?'—':number(+r[external]*scale,d)));
         assert.deepEqual(cells,expected);
       }
       await checkCharts(page,tag+' '+asset);await scan(page,tag+' '+asset);
     }
     await choose('rate-asset','USDC');
   }else if(id==='checks'){
     assert.match(await txt('history'),/Previously unclassified/);
     assert.deepEqual(await page.locator('#audit dt').allTextContents(),['Event-bearing ledgers checked','Local SQL mismatches','Unclassified actions']);
     assert.deepEqual(await page.locator('#audit dd').allTextContents(),['43,827','0','0']);
   }
   for(const s of summaries)await s.click();
   assert.equal(await page.locator('#'+id+' details[open]').count(),0);
 }
 await go('overview');await page.locator('.exit-card').click();
 assert(await page.locator('#exit').isVisible());
 await page.goBack();await page.locator('#overview').waitFor();
 await page.goForward();await page.locator('#exit').waitFor();
 await go('overview');
}
async function run(){
 const browser=await chromium.launch({args:['--disable-background-networking','--disable-component-update']});
 try{
   await new Promise((ok,fail)=>testServer.once('error',fail).listen(0,'127.0.0.1',ok));
   const base='http://127.0.0.1:'+testServer.address().port+prefix;
   const widths=[320,360,390,430,660,768,980,1360];
   for(const width of widths){
     const page=await openPage(browser,base,width);
     await page.goto(base);await ready(page);
     if(width===320)await collect(page,base);
     await views(page,base,width,'dark');
     await page.locator('#theme').click();
     await views(page,base,width,'light');
     await page.close();
     console.log('Dashboard',width,'px, both themes, all filters. Issues so far',problems.length);
   }
   for(const width of [320,390,768,1360]){
     const page=await openPage(browser,base,width);
     for(const doc of reader){
       await page.goto(base+doc);await ready(page);await collect(page,base);
       if(await page.locator('summary').count())await page.locator('summary').click();
       for(const theme of ['dark','light']){
         if(theme==='light')await page.locator('#theme').click();
         await scan(page,doc+' '+theme);await checkCharts(page,doc+' '+theme);
         if(doc==='appendix.html'){
           assert.equal(await page.locator('article h2').count(),10);
           assert.match(await page.locator('article').innerText(),/79 of 125 direct USDC repayments \(63\.2%\)/);
           assert.equal(await page.locator('article a[href^="appendix/"][href$=".csv"]').count(),5);
           if(output&&[390,1360].includes(width))
             await page.screenshot({path:path.join(output,width+'-'+theme+'-appendix.png')});
         }
         if(doc==='report.html'){
           assert.equal(await page.locator('figure svg:visible').count(),7);
           if(output&&[390,1360].includes(width))await page.locator('figure').nth(3).screenshot({path:path.join(output,width+'-'+theme+'-withdrawals.png')});
         }
       }
     }
     await page.close();
   }
   for(const theme of ['dark','light']){
     const page=await openPage(browser,base,1120,theme);
     for(const folder of ['charts','charts/mobile']){
       for(const file of fs.readdirSync(path.join(root,folder)).filter(f=>f.endsWith('.svg'))){
         await page.goto(base+folder+'/'+file);
         assert.equal(await page.locator('svg.research').count(),1);
         await checkCharts(page,folder+'/'+file+' '+theme);
       }
     }
     await page.close();
   }
   for(const url of links){
     const res=await fetch(url,{redirect:'error'});assert.equal(res.status,200,url);
     const rel=decodeURIComponent(url.slice(base.length))||'index.html';
     assert.deepEqual(Buffer.from(await res.arrayBuffer()),fs.readFileSync(path.join(root,rel)),url);
   }
   for(const baseUrl of [base,local]){
     const page=await openPage(browser,baseUrl,390);
     await page.goto(baseUrl+'index.html#overview');await ready(page);
     await page.locator('#funding-window a').tap();
     await page.waitForURL(baseUrl+'appendix.html');await ready(page);
     assert.match(await page.locator('h1').innerText(),/Appendix A/);
     await page.locator('summary').tap();
     await page.locator('details nav a').filter({hasText:'A.8 Sources'}).tap();
     await page.waitForURL(baseUrl+'appendix.html#a8');
     assert.match(await page.locator('h2#a8').innerText(),/Sources and independent replay/);
     await page.goto(baseUrl+'index.html#product');
     for(const dest of ['report','sources']){
       const href=dest+'.html#dealer-economics';
       await page.locator('a[href="'+href+'"]').tap();
       await page.waitForURL(baseUrl+href);
       await ready(page);
       const heading=page.locator('h2#dealer-economics');
       assert.equal(await heading.innerText(),'Dealer Economics');
       const {y}=await heading.boundingBox();
       assert(y>=-1&&y<page.viewportSize().height-90,'Dealer comparison anchor');
       if(dest==='report'){
         const body=await page.locator('article').innerText();
         for(const s of ['0.0338 XLM','all 60 direct Classic comparisons','1.50 to 2.46','6.51 to 7.47','0 of 234'])assert(body.includes(s),s);
       }
     }
     await page.close();
   }
   const offline=await openPage(browser,local,390);
   await offline.goto(local+'index.html#product');await ready(offline);
   assert(await offline.locator('#product').isVisible());
   await offline.locator('.skip').focus();await offline.keyboard.press('Enter');
   assert.equal(await offline.evaluate(()=>document.activeElement.id),'main');
   assert.equal(new URL(offline.url()).hash,'#product');
   assert(await offline.locator('#product').isVisible());
   await offline.locator('.tabs a[href="#rates"]').tap();await offline.locator('#rate-asset').selectOption('XLM');
   assert.match(await offline.locator('#rate-note').innerText(),/0\.11%/);
   for(const file of reader){
     await offline.goto(local+file);await ready(offline);await scan(offline,'offline '+file);
   }
   await offline.close();
   console.log('Reader pages',reader.length,'| HTTP targets',links.size,'| SVG variants 14 | offline file access');
 }finally{
   testServer.close();await browser.close();
   if(problems.length){console.error(JSON.stringify({total:problems.length,issues:problems.slice(0,20)}));process.exitCode=1;}
 }
}
run().catch(e=>{console.error(e.message.slice(0,600),e.stack?.split('\n').slice(-4));process.exitCode=1;});
