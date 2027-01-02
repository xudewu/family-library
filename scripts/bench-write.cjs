'use strict';
// 只读基准：100 次连续写操作的 P95 延迟 + 自动备份最终一致性（逐表比对）
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),http=require('node:http');
const {openDatabase}=require(path.join(__dirname, '..', 'server/db.cjs'));
const {createApp}=require(path.join(__dirname, '..', 'server/app.cjs'));
const {exportBackup}=require(path.join(__dirname, '..', 'server/backup-payload.cjs'));
const DESC='这是一本关于家庭阅读与成长的小说，讲述了在漫长的岁月里，一家人如何围绕书架建立彼此的联结、共同经历欢喜与困惑。'.repeat(3);
(async()=>{
const n=20000,dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'fs-wr-'));
const db0=openDatabase(dataDir);const now=new Date().toISOString();
db0.exec('BEGIN IMMEDIATE');
for(let i=1;i<=6;i++)db0.prepare('INSERT INTO readers(id,name,created_at) VALUES(?,?,?)').run(i,`读者${i}`,now);
const ins=db0.prepare('INSERT INTO books(id,isbn,title,authors,publisher,published_date,pages,word_count,list_price,purchase_price,category,genre,description,shelf_state,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
for(let i=1;i<=n;i++)ins.run(i,String(9787000000000+i),`书 ${i}`,`作者 ${i}`,'出版社','2020-01-01',300,100000,39.8,28.6,'文学','写实主义',DESC,'shelf',now,now);
const insR=db0.prepare('INSERT INTO readings(id,book_id,reader_id,status,started_at,finished_at,current_page,progress,rating,review,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)');
const insS=db0.prepare('INSERT INTO sessions(id,reading_id,date,start_time,minutes,pages_read,from_page,to_page,mode,note,quote,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)');
let rid=0,sid=0;
for(let i=1;i<=n;i+=2){rid++;insR.run(rid,i,(i%6)+1,i%4===1?'finished':'reading','2025-01-01','2025-02-01',120,50,4,'读后感',now,now);for(let s=0;s<3;s++){sid++;insS.run(sid,rid,`2025-01-0${s+1}`,'20:00:00',25,30,0,30,'solo','笔记','摘抄',now);}}
db0.exec('COMMIT');db0.close();
const {app}=createApp({dataDir});const d=app.locals.db;
const server=await new Promise(r=>{const x=app.listen(0,'127.0.0.1',()=>r(x));});
const base=`http://127.0.0.1:${server.address().port}/api`;
const post=(p,body)=>new Promise((res,rej)=>{const data=JSON.stringify(body);const t=process.hrtime.bigint();const req=http.request(base+p,{method:'POST',headers:{'Content-Type':'application/json','Content-Length':Buffer.byteLength(data)}},r=>{let b='';r.on('data',c=>b+=c);r.on('end',()=>res({ms:Number(process.hrtime.bigint()-t)/1e6,status:r.statusCode,body:b}));});req.on('error',rej);req.end(data);});
const times=[];
for(let k=1;k<=100;k++){const r=await post('/books',{title:`连续写 ${k}`,authors:'测试'});times.push(r.ms);if(r.status!==201)console.log('ERR',r.status,r.body.slice(0,200));}
times.sort((a,b)=>a-b);
const p50=times[49].toFixed(1),p95=times[94].toFixed(1),max=times[99].toFixed(1);
console.log(`100 次连续写 (20k 本): P50=${p50}ms P95=${p95}ms max=${max}ms`);
// 等待后台自动备份落盘
let files=[];for(let i=0;i<40;i++){files=fs.readdirSync(path.join(dataDir,'backups')).filter(x=>/^auto-.*\.json$/.test(x));if(files.length>=1){const st=fs.statSync(path.join(dataDir,'backups',files[files.length-1]));if(st.size>1000000)break;}await new Promise(r=>setTimeout(r,200));}
console.log('自动备份文件:',files);
// 逐表比对备份与实时库
const snap=JSON.parse(fs.readFileSync(path.join(dataDir,'backups',files[files.length-1]),'utf8'));
const live=exportBackup(d);
const tables=['readers','books','readings','sessions','plans','milestones','reviews','custom_categories','book_categories','custom_fields','book_field_values'];
let allEq=true;
for(const t of tables){const a=JSON.stringify(snap[t]),b=JSON.stringify(live[t]);if(a!==b){console.log('DIFF',t,'backup',snap[t].length,'live',live[t].length);allEq=false;}}
console.log('逐表一致性:',allEq?'PASS':'FAIL');
app.locals.backupManager?.close();
await new Promise(r=>server.close(r));d.close();
fs.rmSync(dataDir,{recursive:true,force:true});
})().catch(e=>{console.error(e);process.exit(1);});
