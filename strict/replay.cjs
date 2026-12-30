'use strict';
// Run from the root of the study. Only aggregate outputs are checked or written.
// There is no default remote call. The private raw cache never enters the release.
const os=require('node:os'),fs=require('node:fs'),path=require('node:path'),A=require('node:assert/strict');

async function main(){
 process.umask(0o077);
 A.equal(process.cwd(),path.dirname(__dirname),'Run from the root of the study');
 const args=process.argv.slice(2);
 const remote=args[0]==='--network',cached=args[0]==='--cached';
 A(remote||cached,'Use --network or --cached PRIVATE_DIRECTORY');
 A(args.length===(cached?2:1),'Unexpected arguments');
 const dir=remote?fs.mkdtempSync(path.join(os.tmpdir(),'strict-market-')):fs.realpathSync(args[1]);
 A(!dir.startsWith(process.cwd())&&fs.statSync(dir).isDirectory()&&!(fs.statSync(dir).mode&0o077));
 process.env.CMPDIR=dir;
 try {
   if(remote)await require('./sources.cjs').acquire();
   const data=require('./snapshot.cjs').extract();
   const generated=require('./compare.cjs').outputs(data);
   for(const [name,value] of Object.entries(generated)){
     const dest=path.join(__dirname,name);
     A(fs.readFileSync(dest,'utf8')===value,'Aggregate mismatch in '+name);
   }
   console.log('Both historical windows and all aggregate scenario checks matched.');
 }finally{
   if(remote)fs.rmSync(dir,{recursive:true,force:true});
 }
}
main().catch(e=>{
 // Do not leak SDK values or request parameters into logs.
 const safe=String(e.message).match(/^(Aggregate mismatch in [a-z]+\.[a-z]+|locator window exhausted or missing|index stale|Classic state could not be established|Use --network or --cached PRIVATE_DIRECTORY)$/);
 console.error(safe?safe[0]:'Replay failed. Check source coverage, permissions and installed dependencies.');
 process.exitCode=1;
});

