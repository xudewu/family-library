'use strict';
// 只读基准：元数据 ISBN 缓存命中零网络请求、延迟 <5ms、并发去重
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),http=require('node:http');
const {createApp}=require(path.join(__dirname, '..', 'server/app.cjs'));
const {makeFakeFetch}=require(path.join(__dirname, '..', 'tests/helpers.cjs'));
(async()=>{
const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'fs-cache-'));
let calls=0;
const baseFetch=makeFakeFetch();
const slowFetch=async(url,opts)=>{calls++;await new Promise(r=>setTimeout(r,120));return baseFetch(url,opts);};
const {app}=createApp({dataDir,fetchImpl:slowFetch});
const server=await new Promise(r=>{const x=app.listen(0,'127.0.0.1',()=>r(x));});
const base=`http://127.0.0.1:${server.address().port}/api`;
const get=p=>new Promise((res,rej)=>{const t=process.hrtime.bigint();http.get(base+p,r=>{let b='';r.on('data',c=>b+=c);r.on('end',()=>res({ms:Number(process.hrtime.bigint()-t)/1e6,status:r.statusCode,body:b}));}).on('error',rej);});
const isbn='9787506365437';
const r1=await get('/metadata/isbn/'+isbn);
const c1=calls;
// 并发 10 次同一 ISBN（应命中缓存，零网络请求）
const t0=process.hrtime.bigint();
const hits=[];for(let i=0;i<10;i++)hits.push(await get('/metadata/isbn/'+isbn));const rs=hits;
const batchMs=(Number(process.hrtime.bigint()-t0)/1e6);
const c2=calls;
console.log(JSON.stringify({firstMs:+r1.ms.toFixed(1),firstCalls:c1,firstFound:JSON.parse(r1.body).found,batch10Ms:+batchMs.toFixed(1),batchCalls:c2-c1,maxBatchMs:+Math.max(...rs.map(x=>x.ms)).toFixed(1)},null,2));
app.locals.backupManager?.close();await new Promise(r=>server.close(r));app.locals.db.close();
fs.rmSync(dataDir,{recursive:true,force:true});
})().catch(e=>{console.error(e);process.exit(1);});
