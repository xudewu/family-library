'use strict';
// 生成改造前各接口响应快照，供逐阶段回归比对（固定数据、固定排序，只读）。
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const SRV = process.env.SRV_DIR || path.join(__dirname, '..', 'server');
const { openDatabase } = require(path.join(SRV, 'db.cjs'));
const { createApp } = require(path.join(SRV, 'app.cjs'));

const OUT = process.argv[2] || 'C:/Users/welland/AppData/Local/Temp/baseline-before.json';
const dataDir = 'C:/Users/welland/AppData/Local/Temp/baseline-data';
fs.rmSync(dataDir, { recursive: true, force: true });
fs.mkdirSync(dataDir, { recursive: true });

// 用 demo 数据构造有代表性的家庭书房（含图书、读者、阅读、笔记、计划、里程碑、自定义分类/字段）
const { loadDemoData } = (() => {
  try { return require(path.join(SRV, 'demo.cjs')); } catch { return {}; }
})();

const db = openDatabase(dataDir);
const now = new Date().toISOString();
db.exec('BEGIN IMMEDIATE');
const insR = db.prepare('INSERT INTO readers(id,name,relation,color,emoji,birth_year,yearly_goal,is_demo,created_at) VALUES(?,?,?,?,?,?,?,?,?)');
[['爸爸','本人'],['妈妈','配偶'],['小雅','女儿'],['小宝','儿子']].forEach((r,i)=>insR.run(i+1,r[0],r[1],'#B4532A','📖',1980+i*5,12,0,now));
const insB = db.prepare('INSERT INTO books(id,isbn,title,subtitle,authors,publisher,published_date,pages,word_count,list_price,purchase_price,purchase_date,purchase_channel,category,genre,description,location,tags,shelf_state,age_min,age_max,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
const titles = ['三体','哈利波特与魔法石','小王子','人类简史','百年孤独','窗边的小豆豆','西游记','明朝那些事儿','猜猜我有多爱你','Java编程思想','原则','活着','围城','城南旧事','昆虫记','史记','海底两万里','夏洛的网','高效能人士的七个习惯','论语'];
titles.forEach((t,i)=>{
  const id=i+1;
  insB.run(id, String(9787000000000+id), t, '副标题'+i, '作者'+(i%5), '出版社'+(i%3), `${1990+i}-05-01`, 200+i*20, 100000+i*5000, 39.8, 28.6, '2025-0'+(1+i%9)+'-10', i%2?'京东':'当当', ['文学','童书与绘本','历史与人文'][i%3], ['写实主义','童话','科普说明'][i%3], '简介'+t, '书架'+(i%4), '经典,推荐', i===18?'wishlist':i===19?'archived':'shelf', i%3===0?6:null, i%3===0?12:null, `2025-0${1+i%9}-01T00:00:00.000Z`, `2025-0${1+i%9}-01T00:00:00.000Z`);
});
const insRead = db.prepare('INSERT INTO readings(id,book_id,reader_id,status,started_at,finished_at,current_page,progress,rating,review,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)');
const insSess = db.prepare('INSERT INTO sessions(id,reading_id,date,start_time,minutes,pages_read,from_page,to_page,mode,partner_reader_id,note,quote,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)');
let rid=0,sid=0;
for(let i=1;i<=12;i++){
  rid++;
  const st = i%3===0?'finished':i%3===1?'reading':'paused';
  insRead.run(rid,i,(i%4)+1,st,'2025-01-01',st==='finished'?'2025-02-01':null,120,st==='finished'?100:40,st==='finished'?5:null,st==='finished'?'读后感'+i:'',now,now);
  for(let s=0;s<3;s++){sid++;insSess.run(sid,rid,`2025-01-0${s+1}`,'20:00:00',25,30,s*30,s*30+30,s%2?'together':'solo', s%2?((i%4)+1):null, '笔记'+s, '摘抄'+s, now);}
}
const insPlan = db.prepare('INSERT INTO reading_plans(kind,title,book_id,reader_id,start_date,end_date,target_pages,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)');
for(let i=1;i<=4;i++) insPlan.run(i%2?'plan':'queue','计划'+i,i,(i%4)+1,'2025-01-01','2025-12-31',200,'active',now,now);
insPlan.run('goal','年度目标',null,1,'2025-01-01','2025-12-31',null,'active',now,now);
const insCat = db.prepare('INSERT INTO custom_categories(id,name,color,description,sort_order,created_at) VALUES(?,?,?,?,?,?)');
insCat.run(1,'亲子共读','#B4532A','一起读',1,now);
insCat.run(2,'经典重读','#1E3A33','反复读',2,now);
const insBC = db.prepare('INSERT INTO book_categories(book_id,category_id) VALUES(?,?)');
insBC.run(1,1);insBC.run(2,1);insBC.run(1,2);
const insF = db.prepare('INSERT INTO custom_fields(id,name,label,type,options,sort_order,created_at) VALUES(?,?,?,?,?,?,?)');
insF.run(1,'rating_custom','我的评级','select','["爱不释手","还不错"]',1,now);
const insFV = db.prepare('INSERT INTO book_field_values(book_id,field_id,value) VALUES(?,?,?)');
insFV.run(1,1,'爱不释手');insFV.run(2,1,'还不错');
const insM = db.prepare('INSERT INTO milestones(reader_id,book_id,date,title,category,note,created_at) VALUES(?,?,?,?,?,?,?)');
insM.run(3,1,'2025-02-01','第一次读完','auto','',now);
const insRev = db.prepare('INSERT INTO reviews(period_type,start_date,end_date,reader_id,summary,highlights,next_goal,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)');
insRev.run('monthly','2025-01-01','2025-01-31',1,'本月总结','亮点','下月',now,now);
db.exec('COMMIT');
db.close();

(async()=>{
  const { app, db } = createApp({ dataDir });
  db.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES('auto_backup_enabled','0')").run();
  const server = await new Promise(r=>{const x=app.listen(0,'127.0.0.1',()=>r(x));});
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const get = (p)=>new Promise((res,rej)=>http.get(base+p,r=>{let b='';r.on('data',c=>b+=c);r.on('end',()=>res({status:r.statusCode,body:b}));}).on('error',rej));
  const eps = [
    '/overview','/books','/books?query=三体','/books?shelfState=owned','/books?genre=童话',
    '/books?customCategory=1','/books?customField=rating_custom&customFieldValue=爱不释手',
    '/books?sort=title','/books?status=reading','/books?missing=purchase','/books?readerId=1',
    '/readers','/readings','/notes','/analytics','/analytics?readerId=1&range=30d',
    '/plans','/collection/stats','/journey','/journey?readerId=1','/milestones','/reviews',
    '/taxonomy','/custom-categories','/custom-fields','/export/backup','/export/books.csv',
  ];
  const out = {};
  for (const ep of eps) {
    const r = await get(ep);
    let parsed;
    try { parsed = JSON.parse(r.body); } catch { parsed = r.body; }
    // 对含时间戳/导出时间的字段做归一，避免动态值干扰比对
    out[ep] = { status: r.status, body: parsed };
  }
  fs.writeFileSync(OUT, JSON.stringify(out, null, 2), 'utf8');
  console.log('baseline saved:', OUT, 'endpoints:', eps.length);
  app.locals.backupManager?.close();
  await new Promise(r=>server.close(r));
  db.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
})().catch(e=>{console.error(e);process.exit(1);});
