'use strict';
// 只读基准：在临时目录构造不同规模数据，测量真实 API 延迟、DB/备份体积。不改动项目代码或数据。
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { openDatabase } = require(path.join(__dirname, '..', 'server/db.cjs'));
const { createApp } = require(path.join(__dirname, '..', 'server/app.cjs'));

const DESC = '这是一本关于家庭阅读与成长的小说，讲述了在漫长的岁月里，一家人如何围绕书架建立彼此的联结、共同经历欢喜与困惑。'.repeat(3); // ~150 字
function get(url) {
  return new Promise((resolve, reject) => {
    const t = process.hrtime.bigint();
    http.get(url, (res) => {
      let size = 0;
      res.on('data', (c) => { size += c.length; });
      res.on('end', () => {
        const ms = Number(process.hrtime.bigint() - t) / 1e6;
        resolve({ status: res.statusCode, ms, bytes: size });
      });
    }).on('error', reject);
  });
}

function seed(dataDir, nBooks) {
  const t0 = process.hrtime.bigint();
  const db = openDatabase(dataDir);
  const now = new Date().toISOString();
  db.exec('PRAGMA synchronous = NORMAL;');
  // 关闭自动备份（灌数据阶段不触发）
  db.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES('auto_backup_enabled','0')").run();
  db.exec('BEGIN IMMEDIATE');
  const readers = ['爸爸', '妈妈', '女儿', '儿子', '爷爷', '奶奶'];
  const insReader = db.prepare('INSERT INTO readers(id,name,relation,color,emoji,birth_year,yearly_goal,is_demo,created_at) VALUES(?,?,?,?,?,?,?,?,?)');
  readers.forEach((r, i) => insReader.run(i + 1, r, '家人', '#B4532A', '📖', 1980 + i, 12, 0, now));
  const insBook = db.prepare(`INSERT INTO books(id,isbn,title,subtitle,authors,publisher,published_date,pages,word_count,list_price,purchase_price,purchase_date,purchase_channel,category,genre,description,location,tags,shelf_state,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const cats = ['文学', '童书与绘本', '历史与人文', '社科与思想', '科学与技术', '艺术与生活', '工具与参考'];
  const genres = ['写实主义', '童话', '绘本', '随笔', '纪实非虚构', '科普说明'];
  for (let i = 1; i <= nBooks; i++) {
    insBook.run(i, String(9787000000000 + i), `测试图书 ${i}`, '副标题', `作者 ${i % 200}`, `出版社 ${i % 30}`,
      `${1980 + i % 45}-0${1 + i % 9}-15`, 180 + i % 400, 100000 + i * 100, 39.8, 28.6, '2025-06-01', '京东',
      cats[i % cats.length], genres[i % genres.length], DESC, `书架${i % 12}`, '标签A,标签B', 'shelf', now, now);
  }
  // 每 2 本有 1 条 reading，每 reading 3 条 session
  const insReading = db.prepare('INSERT INTO readings(id,book_id,reader_id,status,started_at,finished_at,current_page,progress,rating,review,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)');
  const insSession = db.prepare('INSERT INTO sessions(id,reading_id,date,start_time,minutes,pages_read,from_page,to_page,mode,note,quote,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)');
  let rid = 0, sid = 0;
  for (let i = 1; i <= nBooks; i += 2) {
    rid++;
    const finished = i % 4 === 1;
    insReading.run(rid, i, (i % 6) + 1, finished ? 'finished' : 'reading', '2025-01-01', finished ? '2025-02-01' : null,
      120, finished ? 100 : 35, 4, '读后有感 ' + DESC.slice(0, 60), now, now);
    for (let s = 0; s < 3; s++) {
      sid++;
      insSession.run(sid, rid, `2025-01-0${s + 1}`, '20:00:00', 25, 30, s * 30, s * 30 + 30, 'solo', '笔记 ' + DESC.slice(0, 40), '摘抄', now);
    }
  }
  // 计划
  const insPlan = db.prepare('INSERT INTO reading_plans(kind,title,book_id,reader_id,start_date,end_date,target_pages,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)');
  for (let i = 1; i <= Math.min(50, nBooks); i++) {
    insPlan.run('plan', `计划 ${i}`, i, (i % 6) + 1, '2025-01-01', '2025-12-31', 200, 'active', now, now);
  }
  db.exec('COMMIT');
  const dbBytes = fs.statSync(path.join(dataDir, 'library.db')).size;
  const seedMs = Number(process.hrtime.bigint() - t0) / 1e6;
  db.close();
  return { dbBytes, seedMs, readings: rid, sessions: sid };
}

(async () => {
  for (const n of [100, 1000, 5000, 20000]) {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-bench-'));
    const s = seed(dataDir, n);
    const { app, db } = createApp({ dataDir });
    const server = await new Promise((resolve) => { const x = app.listen(0, '127.0.0.1', () => resolve(x)); });
    const base = `http://127.0.0.1:${server.address().port}/api`;
    const endpoints = ['/books', '/overview', '/analytics', '/plans', '/collection/stats', '/journey', '/notes', '/readings', '/export/backup'];
    const res = {};
    for (const ep of endpoints) {
      // 预热 + 3 次取中位数
      await get(base + ep);
      const times = [];
      let bytes = 0;
      for (let k = 0; k < 3; k++) { const r = await get(base + ep); times.push(r.ms); bytes = r.bytes; }
      times.sort((a, b) => a - b);
      res[ep] = { ms: Math.round(times[1] * 10) / 10, KB: Math.round(bytes / 1024) };
    }
    // 测量导出备份文件大小
    const bdir = path.join(dataDir, 'backups');
    const { exportBackup } = require(path.join(__dirname, '..', 'server/app.cjs'));
    const payload = (() => {
      // 通过 HTTP export 已测，这里直接算 JSON 体积
      return res['/export/backup'].KB;
    })();
    console.log(JSON.stringify({
      nBooks: n, readings: s.readings, sessions: s.sessions,
      seedMs: Math.round(s.seedMs), dbMB: +(s.dbBytes / 1048576).toFixed(2),
      backupKB: payload, endpoints: res,
    }, null, 2));
    // 关闭备份定时器，避免退出挂起
    app.locals.backupManager?.close();
    await new Promise((r) => server.close(r));
    db.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
})().catch((e) => { console.error(e); process.exit(1); });
