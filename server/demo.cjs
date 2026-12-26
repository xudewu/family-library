'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { demoCover } = require('./covers.cjs');
const { transaction, setSetting, todayStr, addDays, nowISO } = require('./db.cjs');

const DEMO_READERS = [
  { name: '林爸', relation: '爸爸', color: '#B4532A', emoji: '🌿', birth_year: 1986, yearly_goal: 18 },
  { name: '苏妈', relation: '妈妈', color: '#2F6B5E', emoji: '📖', birth_year: 1988, yearly_goal: 24 },
  { name: '小满', relation: '女儿', color: '#C88A2E', emoji: '✨', birth_year: 2014, yearly_goal: 30 },
  { name: '阿远', relation: '儿子', color: '#3E6B8C', emoji: '🚀', birth_year: 2017, yearly_goal: 20 },
];

const DEMO_BOOKS = [
  {
    demo_key: 'huozhe', isbn: '9787506365437', title: '活着', subtitle: '', authors: '余华', translators: '',
    publisher: '作家出版社', published_date: '2012-08', pages: 191, price: 'CNY 20.00', binding: '平装',
    series: '余华作品（2012版）', language: '中文', category: '文学', location: '客厅书架 · 第二层',
    tags: '经典,中国文学', external_rating: 9.2, external_rating_count: 1017,
    description: '《活着》讲述了农村人福贵悲惨的人生遭遇。福贵本是个阔少爷，可他嗜赌如命，终于赌光了家业。此后更加悲惨的命运一次又一次降临到他身上，他的妻子、儿女和孙子相继死去，最后只剩福贵和一头老牛相依为命，但老人依旧活着，仿佛比往日更加洒脱与坚强。',
    extra: { orig_title: '', tags: ['文学', '小说', '中国文学', '经典', '人生'], providers: ['neodb'] },
  },
  {
    demo_key: 'honglou', isbn: '9787020002207', title: '红楼梦', subtitle: '', authors: '曹雪芹 / 高鹗', translators: '',
    publisher: '人民文学出版社', published_date: '1992', pages: 1606, price: '', binding: '平装',
    series: '中国古典文学读本丛书', language: '中文', category: '文学', location: '书房 · 典藏区',
    tags: '古典,经典,章回小说', external_rating: null, external_rating_count: null,
    description: '中国古典四大名著之一。以贾、史、王、薛四大家族的兴衰为背景，以贾宝玉、林黛玉、薛宝钗的爱情婚姻悲剧为主线，描绘了封建社会的人生百态。',
    extra: { tags: ['古典文学', '章回小说', '中国古典'], providers: ['openlibrary', 'neodb'] },
  },
  {
    demo_key: 'santi', isbn: '9787536692930', title: '三体', subtitle: '“地球往事”三部曲之一', authors: '刘慈欣', translators: '',
    publisher: '重庆出版社', published_date: '2008-01', pages: 302, price: '¥23.00', binding: '平装',
    series: '科幻世界·中国科幻基石丛书', language: '中文', category: '科幻', location: '小满书架',
    tags: '科幻,中国科幻,雨果奖', external_rating: 8.6, external_rating_count: 1569,
    description: '文化大革命如火如荼进行的同时，军方探寻外星文明的绝秘计划“红岸工程”取得了突破性进展。但在按下发射键的那一刻，历经劫难的叶文洁没有意识到，她彻底改变了人类的命运。四光年外，“三体文明”正苦苦挣扎……',
    extra: { orig_title: '三体', tags: ['科幻', '中国科幻', '硬科幻', '经典'], providers: ['neodb'] },
  },
  {
    demo_key: 'renleijianshi', isbn: '9787508647357', title: '人类简史', subtitle: '从动物到上帝', authors: '[以色列] 尤瓦尔·赫拉利', translators: '林俊宏',
    publisher: '中信出版社', published_date: '2014-11', pages: 440, price: 'CNY 68.00', binding: '平装',
    series: '“中信史学大师畅销经典”系列', language: '中文', category: '历史', location: '客厅书架 · 第一层',
    tags: '历史,人类学,通识', external_rating: 9.2, external_rating_count: 800,
    description: '十万年前，地球上有至少六种不同的人。但今日，世界舞台为什么只剩下了我们自己？从只能啃食虎狼吃剩的残骨的猿人，到跃居食物链顶端的智人，赫拉利用通俗而犀利笔触，讲述从认知革命到科学革命的宏大进程。',
    extra: { orig_title: 'A brief history of humankind', tags: ['历史', '人类学', '社科', '通识'], providers: ['neodb'] },
  },
  {
    demo_key: 'xiaoluodewang', isbn: '9787532767373', title: '夏洛的网', subtitle: '', authors: '[美] E·B·怀特', translators: '任溶溶',
    publisher: '上海译文出版社', published_date: '2014-08', pages: 176, price: 'CNY 26.00', binding: '平装',
    series: 'E·B·怀特童话', language: '中文', category: '儿童', location: '儿童房书架',
    tags: '儿童文学,友谊,亲子共读', external_rating: 9.2, external_rating_count: 16,
    description: '在朱克曼家的谷仓里，快乐地生活着一群动物，其中小猪威尔伯和蜘蛛夏洛建立了最真挚的友谊。然而，一个最丑恶的消息打破了谷仓的平静：威尔伯未来的命运竟然是成为熏肉火腿。看似渺小的夏洛却说：“我救你。”',
    extra: { orig_title: "Charlotte's web", tags: ['儿童文学', '小说', '友谊'], providers: ['neodb'] },
  },
  {
    demo_key: 'shenduxuexi', isbn: '9787115461476', title: '深度学习', subtitle: '', authors: '[美] 伊恩·古德费洛 / [加] 约书亚·本吉奥 / [加] 亚伦·库维尔', translators: '赵申剑 / 黎彧君 / 符天凡 / 李凯',
    publisher: '人民邮电出版社', published_date: '2017', pages: 500, price: 'CNY 168.00', binding: '平装',
    series: '', language: '中文', category: '技术', location: '书房 · 工作台',
    tags: '人工智能,机器学习,教材', external_rating: null, external_rating_count: null,
    description: '《深度学习》由全球知名的三位专家 Ian Goodfellow、Yoshua Bengio 和 Aaron Courville 撰写，是深度学习领域奠基性的经典教材。全书内容包括基本的数学工具、深度前馈网络、正则化、优化、卷积网络、循环网络与生成模型等。',
    extra: { tags: ['计算机', '人工智能', '机器学习'], providers: ['neodb'] },
  },
  {
    demo_key: 'weicheng', isbn: '9787020024759', title: '围城', subtitle: '', authors: '钱锺书', translators: '',
    publisher: '人民文学出版社', published_date: '1991', pages: 359, price: '', binding: '平装',
    series: '中国现代文学', language: '中文', category: '文学', location: '客厅书架 · 第三层',
    tags: '现代文学,讽刺,经典', external_rating: null, external_rating_count: null,
    description: '《围城》是钱锺书唯一的一部长篇小说。以抗战初期知识分子的生活为背景，围绕方鸿渐的恋爱、婚姻与职业展开，妙喻迭出，被誉为“新儒林外史”。',
    extra: { tags: ['现代文学', '讽刺', '经典'], providers: [] },
  },
  {
    demo_key: 'xiaowangzi', isbn: '9787020042494', title: '小王子', subtitle: '', authors: '[法] 安托万·德·圣-埃克苏佩里', translators: '马振骋',
    publisher: '人民文学出版社', published_date: '2003', pages: 97, price: '', binding: '平装',
    series: '', language: '中文', category: '文学', location: '儿童房书架',
    tags: '童话,哲学,亲子共读', external_rating: null, external_rating_count: null,
    description: '来自 B612 星球的小王子，离开自己心爱的玫瑰，游历了六个星球，最终来到地球。他与狐狸的相遇，让“驯养”与“责任”成为整本书最温柔的核心。',
    extra: { orig_title: 'Le Petit Prince', tags: ['童话', '外国文学', '哲学'], providers: [] },
  },
  {
    demo_key: 'chuangbiandexiaodoudou', isbn: '9787544270878', title: '窗边的小豆豆', subtitle: '', authors: '[日] 黑柳彻子', translators: '赵玉皎',
    publisher: '南海出版公司', published_date: '2011', pages: 280, price: '', binding: '平装',
    series: '', language: '中文', category: '儿童', location: '儿童房书架',
    tags: '儿童文学,教育,成长', external_rating: null, external_rating_count: null,
    description: '小豆豆因淘气被原学校退学后，来到巴学园。在小林校长的爱护和引导下，一般人眼里“怪怪”的小豆豆逐渐变成了一个大家都能接受的孩子。',
    extra: { tags: ['儿童文学', '教育', '成长'], providers: [] },
  },
];

const BOOK_ACQ = {
  huozhe: { word_count: 120000, list_price: 20, purchase_price: 9.9, purchase_date_offset: -620, purchase_channel: '当当', age_min: 16, age_max: null, copy_count: 1 },
  honglou: { word_count: 730000, list_price: 59.7, purchase_price: 32.8, purchase_date_offset: -1120, purchase_channel: '京东', age_min: 14, age_max: null, copy_count: 1 },
  santi: { word_count: 205000, list_price: 23, purchase_price: 15.9, purchase_date_offset: -890, purchase_channel: '当当', age_min: 12, age_max: null, copy_count: 1 },
  renleijianshi: { word_count: 380000, list_price: 68, purchase_price: 39.0, purchase_date_offset: -410, purchase_channel: '京东', age_min: 14, age_max: null, copy_count: 1 },
  xiaoluodewang: { word_count: 80000, list_price: 26, purchase_price: 15.6, purchase_date_offset: -85, purchase_channel: '京东', age_min: 7, age_max: 12, copy_count: 2 },
  shenduxuexi: { word_count: 650000, list_price: 168, purchase_price: 108, purchase_date_offset: -250, purchase_channel: '京东', age_min: 16, age_max: null, copy_count: 1 },
  weicheng: { word_count: 230000, list_price: 28, purchase_price: 18, purchase_date_offset: -1500, purchase_channel: '线下书店', age_min: 15, age_max: null, copy_count: 1 },
  xiaowangzi: { word_count: 45000, list_price: 25, purchase_price: 11.5, purchase_date_offset: -210, purchase_channel: '多抓鱼', age_min: 7, age_max: 14, copy_count: 1 },
  chuangbiandexiaodoudou: { word_count: 120000, list_price: 35, purchase_price: 17.5, purchase_date_offset: -45, purchase_channel: '当当', age_min: 7, age_max: 12, copy_count: 1 },
};

/**
 * 生成一条阅读记录及其阅读场次。
 */
function addReading(ctx, { bookKey, readerName, start, end, count, p0, p1, minutes, time, status, rating = null, notes = {}, mode = 'solo', partnerName = null }) {
  const { db, today, now } = ctx;
  const book = ctx.books[bookKey];
  const reader = ctx.readers[readerName];
  if (!book || !reader) throw new Error(`演示数据配置错误: ${bookKey}/${readerName}`);
  const offsets = [];
  for (let i = 0; i < count; i += 1) {
    const off = count === 1 ? end : Math.round(start - ((start - end) * i) / (count - 1));
    offsets.push(off);
  }
  const startedAt = addDays(today, -offsets[0]);
  const lastDate = addDays(today, -offsets[offsets.length - 1]);
  const finishedAt = status === 'finished' ? lastDate : null;
  const pages = book.pages || 250;
  const finalPage = Math.round((p1 / 100) * pages);
  const readingRes = db.prepare(`
    INSERT INTO readings(book_id, reader_id, status, started_at, finished_at, current_page, progress, rating, created_at, updated_at)
    VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(book.id, reader.id, status, startedAt, finishedAt, finalPage, p1, rating, now, now);
  const readingId = Number(readingRes.lastInsertRowid);

  let prevP = p0;
  const partnerId = partnerName && ctx.readers[partnerName] ? ctx.readers[partnerName].id : null;
  const insert = db.prepare(`
    INSERT INTO sessions(reading_id, date, start_time, minutes, pages_read, from_page, to_page, progress, mode, partner_reader_id, note, quote, created_at)
    VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (let i = 0; i < count; i += 1) {
    const p = Math.round((p0 + ((p1 - p0) * (i + 1)) / count) * 10) / 10;
    const extra = notes[i] || {};
    const mins = extra.minutes != null ? extra.minutes : Math.round(minutes[0] + ((minutes[1] - minutes[0]) * ((i * 7 + 3) % 11)) / 10);
    const fromPage = Math.round((prevP / 100) * pages);
    const toPage = Math.round((p / 100) * pages);
    const pagesRead = Math.max(1, toPage - fromPage);
    insert.run(
      readingId,
      addDays(today, -offsets[i]),
      time,
      mins,
      pagesRead,
      fromPage,
      toPage,
      p,
      extra.mode || mode,
      extra.partnerId !== undefined ? extra.partnerId : partnerId,
      extra.note || '',
      extra.quote || '',
      now
    );
    prevP = p;
  }
  return readingId;
}

function seedDemo(db, coversDir) {
  const today = todayStr();
  const now = nowISO();
  fs.mkdirSync(coversDir, { recursive: true });

  return transaction(db, () => {
    // 已有自己的藏书或读者时，载入示例数据不应覆盖用户的书房名称
    const hasOwnLibrary = db.prepare("SELECT COUNT(*) AS n FROM books WHERE source <> 'demo'").get().n > 0
      || db.prepare('SELECT COUNT(*) AS n FROM readers WHERE is_demo = 0').get().n > 0;
    // 清理旧的示例数据（只删除来源为 demo 的书与示例读者）
    db.prepare("DELETE FROM books WHERE source = 'demo'").run();
    db.prepare('DELETE FROM readers WHERE is_demo = 1 AND id NOT IN (SELECT DISTINCT reader_id FROM readings)').run();

    const readers = {};
    const insertReader = db.prepare('INSERT INTO readers(name, relation, color, emoji, birth_year, yearly_goal, is_demo, created_at) VALUES(?, ?, ?, ?, ?, ?, 1, ?)');
    for (const r of DEMO_READERS) {
      const existingDemo = db.prepare('SELECT id FROM readers WHERE name = ? AND is_demo = 1 ORDER BY id LIMIT 1').get(r.name);
      if (existingDemo) {
        db.prepare('UPDATE readers SET relation=?, color=?, emoji=?, birth_year=?, yearly_goal=? WHERE id=?')
          .run(r.relation, r.color, r.emoji, r.birth_year, r.yearly_goal, existingDemo.id);
        readers[r.name] = { id: existingDemo.id, ...r };
      } else {
        const res = insertReader.run(r.name, r.relation, r.color, r.emoji, r.birth_year, r.yearly_goal, now);
        readers[r.name] = { id: Number(res.lastInsertRowid), ...r };
      }
    }

    const books = {};
    const insertBook = db.prepare(`
      INSERT INTO books(isbn, title, subtitle, authors, translators, publisher, publish_place, published_date, pages, word_count, price, list_price,
        purchase_price, purchase_date, purchase_channel, currency, binding,
        series, language, category, description, cover_file, cover_url, location, tags, shelf_state, ownership, copy_count, age_min, age_max, source, source_url,
        external_rating, external_rating_count, extra, created_at, updated_at)
      VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const b of DEMO_BOOKS) {
      const coverFile = `demo-${b.demo_key}.svg`;
      fs.writeFileSync(path.join(coversDir, coverFile), demoCover(b), 'utf8');
      // 若用户自己的藏书中已有相同 ISBN，示例副本不再占用该 ISBN，避免冲突且不污染真实藏书
      const isbnTaken = db.prepare('SELECT 1 AS x FROM books WHERE isbn = ?').get(b.isbn);
      const isbnValue = isbnTaken ? null : b.isbn;
      const extra = isbnTaken ? { ...(b.extra || {}), original_isbn: b.isbn, demo_note: '示例副本（该 ISBN 已存在于你的藏书中）' } : (b.extra || {});
      const acq = BOOK_ACQ[b.demo_key] || {};
      const params = [
        isbnValue, b.title, b.subtitle || '', b.authors, b.translators || '', b.publisher, '', b.published_date, b.pages,
        acq.word_count || null, b.price || (acq.list_price ? `CNY ${acq.list_price}` : ''), acq.list_price || null,
        acq.purchase_price ?? null, acq.purchase_date_offset != null ? addDays(today, acq.purchase_date_offset) : '',
        acq.purchase_channel || '', 'CNY', b.binding,
        b.series || '', b.language, b.category, b.description, coverFile, '', b.location, b.tags,
        'shelf', 'owned', acq.copy_count || 1, acq.age_min ?? null, acq.age_max ?? null, 'demo',
        `https://neodb.social/search?q=${encodeURIComponent(b.title)}`,
        b.external_rating, b.external_rating_count, JSON.stringify(extra), now, now,
      ];
      if (params.length !== 37) throw new Error(`demo insertBook params mismatch: ${params.length}`);
      const res = insertBook.run(...params);
      books[b.demo_key] = { id: Number(res.lastInsertRowid), ...b };
    }

    const ctx = { db, books, readers, today, now };

    // 林爸：偏晚上阅读，重读《活着》《三体》，技术书读得慢
    addReading(ctx, {
      bookKey: 'huozhe', readerName: '林爸', start: 78, end: 58, count: 8, p0: 0, p1: 100, minutes: [22, 40], time: '22:10', status: 'finished', rating: 5,
      notes: {
        2: { note: '福贵把家产输光的那一刻，反而像是他真正活过来的开始。' },
        4: { note: '家珍被接回去那一段，读得很慢。余华不渲染苦难，只是平静地讲。', quote: '人是为活着本身而活着的，而不是为了活着之外的任何事物所活着。' },
        7: { note: '合上书很久没有缓过来。活着本身就是意义。' },
      },
    });
    addReading(ctx, {
      bookKey: 'huozhe', readerName: '林爸', start: 36, end: 16, count: 7, p0: 0, p1: 100, minutes: [18, 32], time: '22:30', status: 'finished', rating: 5,
      notes: {
        3: { note: '第二遍读，注意到很多第一次忽略的细节：有庆和凤霞的日常。' },
        6: { note: '重读依然被打动。下次想找余华的随笔来读。', quote: '做人还是平常点好，争这个争那个，争来争去赔了自己的命。' },
      },
    });
    addReading(ctx, {
      bookKey: 'santi', readerName: '林爸', start: 66, end: 42, count: 10, p0: 0, p1: 100, minutes: [25, 45], time: '22:00', status: 'finished', rating: 5,
      notes: {
        1: { note: '红岸基地的设定太抓人了，一晚上多读了三十页。' },
        5: { note: '三体游戏的部分很震撼，节奏比想象中快。', quote: '给岁月以文明，而不是给文明以岁月。' },
        9: { note: '第一部结尾的“你们是虫子”让人头皮发麻，立刻想读第二部。' },
      },
    });
    addReading(ctx, {
      bookKey: 'santi', readerName: '林爸', start: 24, end: 2, count: 6, p0: 0, p1: 34, minutes: [20, 35], time: '22:20', status: 'reading',
      notes: { 2: { note: '二刷《三体》，这次留意叶文洁的心理变化。' } },
    });
    addReading(ctx, {
      bookKey: 'renleijianshi', readerName: '林爸', start: 28, end: 1, count: 9, p0: 0, p1: 58, minutes: [20, 35], time: '21:40', status: 'reading',
      notes: {
        2: { note: '认知革命这一章很有意思：讲故事的能力让智人能够大规模协作。' },
        6: { note: '农业革命是“史上最大骗局”这个观点很犀利，值得和孩子们讨论。', quote: '虚构故事的能力，让大规模的人类合作成为可能。' },
      },
    });
    addReading(ctx, {
      bookKey: 'shenduxuexi', readerName: '林爸', start: 20, end: 6, count: 5, p0: 0, p1: 26, minutes: [25, 40], time: '23:00', status: 'reading',
      notes: { 1: { note: '数学基础部分需要边读边记笔记，进度比预想慢。' }, 4: { note: '线性代数回顾完，接下来进入深度前馈网络。' } },
    });
    addReading(ctx, {
      bookKey: 'weicheng', readerName: '林爸', start: 50, end: 31, count: 4, p0: 0, p1: 18, minutes: [15, 25], time: '22:15', status: 'paused',
      notes: { 1: { note: '暂时搁置，等读完《人类简史》再回来。' } },
    });
    addReading(ctx, {
      bookKey: 'honglou', readerName: '林爸', start: 88, end: 70, count: 9, p0: 0, p1: 100, minutes: [20, 35], time: '22:40', status: 'finished', rating: 4,
      notes: { 8: { note: '读完前八十回，后四十回读得快一些。人物关系还需要再理一遍。' } },
    });

    // 苏妈：周末早晨 + 工作日午休，读得最稳、读完最多
    addReading(ctx, {
      bookKey: 'huozhe', readerName: '苏妈', start: 55, end: 38, count: 6, p0: 0, p1: 100, minutes: [18, 30], time: '13:10', status: 'finished', rating: 4,
      notes: { 4: { note: '读的时候好几次想哭。福贵讲得越平静，越让人难受。' } },
    });
    addReading(ctx, {
      bookKey: 'honglou', readerName: '苏妈', start: 45, end: 0, count: 11, p0: 0, p1: 44, minutes: [25, 40], time: '09:30', status: 'reading',
      notes: {
        2: { note: '黛玉进贾府，处处都是人情世故，曹雪芹写得太细了。' },
        6: { note: '读到秦可卿之死，停下来查了查判词。', quote: '满纸荒唐言，一把辛酸泪。都云作者痴，谁解其中味？' },
        10: { note: '慢慢读，不舍得快。每天读一回，像赴一场约会。' },
      },
    });
    addReading(ctx, {
      bookKey: 'renleijianshi', readerName: '苏妈', start: 34, end: 12, count: 8, p0: 0, p1: 100, minutes: [20, 35], time: '13:20', status: 'finished', rating: 5,
      notes: {
        3: { note: '“想象的共同体”这一部分，解释了为什么陌生人之间可以合作。' },
        7: { note: '读完最大的感受：人类并没有变得更快乐，只是能力更强了。', quote: '人类以为自己驯化了植物，但其实是植物驯化了人类。' },
      },
    });
    addReading(ctx, {
      bookKey: 'weicheng', readerName: '苏妈', start: 44, end: 26, count: 7, p0: 0, p1: 100, minutes: [15, 28], time: '13:00', status: 'finished', rating: 4,
      notes: { 5: { note: '方鸿渐的每一次选择都让人又好笑又着急。', quote: '婚姻像一座围城，城外的人想进去，城里的人想出来。' } },
    });
    addReading(ctx, {
      bookKey: 'xiaowangzi', readerName: '苏妈', start: 60, end: 48, count: 4, p0: 0, p1: 100, minutes: [15, 22], time: '20:40', status: 'finished', rating: 5,
      notes: { 3: { note: '和小满阿远一起读的，狐狸那段他们听得很认真。', quote: '真正重要的东西，用眼睛是看不见的。' } },
    });
    addReading(ctx, {
      bookKey: 'chuangbiandexiaodoudou', readerName: '苏妈', start: 30, end: 18, count: 5, p0: 0, p1: 100, minutes: [18, 25], time: '20:50', status: 'finished', rating: 4,
      notes: { 4: { note: '小林校长听小豆豆讲了四个小时，这一段值得所有大人反思。' } },
    });
    addReading(ctx, {
      bookKey: 'xiaoluodewang', readerName: '苏妈', start: 22, end: 8, count: 5, p0: 0, p1: 100, minutes: [18, 25], time: '20:45', status: 'finished', rating: 5,
      notes: { 4: { note: '睡前和两个孩子一起读完。夏洛离开的时候，阿远安静了很久。', quote: '你一直是我的朋友，这本身就是一件了不起的事。' } },
    });

    // 小满：放学后到晚上，读得杂、读得快，最近连续阅读
    addReading(ctx, {
      bookKey: 'huozhe', readerName: '小满', start: 20, end: 0, count: 7, p0: 0, p1: 62, minutes: [15, 28], time: '19:10', status: 'reading',
      notes: { 1: { note: '爸爸说这是他最喜欢的书，我想自己读一遍。' }, 5: { note: '有庆的故事让我很难过，晚上和妈妈聊了很久。' } },
    });
    addReading(ctx, {
      bookKey: 'santi', readerName: '小满', start: 26, end: 1, count: 9, p0: 0, p1: 78, minutes: [20, 35], time: '20:10', status: 'reading',
      notes: {
        3: { note: '三体游戏里的“脱水”和“浸泡”设定太酷了，画了一张三体世界的草图。' },
        7: { note: '叶文洁按下发射键的时候，我一直在想她到底后不后悔。', quote: '弱小和无知不是生存的障碍，傲慢才是。' },
      },
    });
    addReading(ctx, {
      bookKey: 'xiaoluodewang', readerName: '小满', start: 46, end: 34, count: 4, p0: 0, p1: 100, minutes: [12, 20], time: '19:30', status: 'finished', rating: 5,
      notes: { 3: { note: '夏洛用网织出字来救威尔伯，友情原来可以这么有力量。' } },
    });
    addReading(ctx, {
      bookKey: 'xiaoluodewang', readerName: '小满', start: 16, end: 4, count: 4, p0: 0, p1: 100, minutes: [10, 18], time: '19:40', status: 'finished', rating: 5,
      notes: { 3: { note: '第二遍读，专门看了夏洛第一次出现时的描写，原来前面埋了那么多伏笔。' } },
    });
    addReading(ctx, {
      bookKey: 'xiaowangzi', readerName: '小满', start: 36, end: 24, count: 4, p0: 0, p1: 100, minutes: [12, 18], time: '20:00', status: 'finished', rating: 5,
      notes: { 3: { note: '“驯养”就是建立联系。我想成为狐狸说的那种朋友。' } },
    });
    addReading(ctx, {
      bookKey: 'chuangbiandexiaodoudou', readerName: '小满', start: 18, end: 2, count: 5, p0: 0, p1: 48, minutes: [15, 22], time: '19:20', status: 'reading',
      notes: { 2: { note: '巴学园的电车教室也太让人羡慕了！' } },
    });

    // 阿远：睡前 20:30，和妈妈共读，最近在读《夏洛的网》《小王子》
    addReading(ctx, {
      bookKey: 'xiaoluodewang', readerName: '阿远', start: 12, end: 0, count: 5, p0: 0, p1: 38, minutes: [12, 20], time: '20:30', status: 'reading', mode: 'together', partnerName: '苏妈',
      notes: { 0: { note: '威尔伯是一头春天出生的小猪，它不想变成熏肉火腿。' }, 4: { note: '夏洛说“我救你”，我希望它真的能做到。' } },
    });
    addReading(ctx, {
      bookKey: 'xiaowangzi', readerName: '阿远', start: 16, end: 1, count: 5, p0: 0, p1: 55, minutes: [12, 18], time: '20:40', status: 'reading', mode: 'together', partnerName: '苏妈',
      notes: { 2: { note: '小王子一天看了四十四次日落，他一定很伤心。' } },
    });
    addReading(ctx, {
      bookKey: 'chuangbiandexiaodoudou', readerName: '阿远', start: 34, end: 22, count: 5, p0: 0, p1: 100, minutes: [10, 18], time: '20:20', status: 'finished', rating: 4,
      notes: { 4: { note: '小豆豆的巴学园太好玩了，我也想去电车教室上课。', quote: '无论哪个孩子，当他出世的时候，都具有优良的品质。' } },
    });
    addReading(ctx, {
      bookKey: 'santi', readerName: '阿远', start: 30, end: 10, count: 8, p0: 0, p1: 100, minutes: [15, 25], time: '20:50', status: 'finished', rating: 5,
      notes: { 3: { note: '三体人把太阳弄得不稳定，那里的人好可怜。' }, 7: { note: '看不懂的地方问了爸爸，他说等我长大再读一遍会懂更多。' } },
    });

    // 读后总评（不占用阅读场次，不污染场次的分钟与字数统计）
    const reviewSamples = [
      ['林爸', 'huozhe', 78 - 0, '人到底能承受多少，又能留下什么。余华把苦难写得极轻，读的人却觉得极重。第二遍读更能体会家珍和凤霞的好。'],
      ['林爸', 'honglou', 0, '每次只读一点，像在老宅子里慢慢走。越往后越明白开篇“满纸荒唐言”的分量。'],
      ['苏妈', 'renleijianshi', 0, '非常好的家庭讨论引子。读完和先生聊了一晚上“虚构故事”这件事，也决定找一本反对观点的书对照着读。'],
      ['小满', 'xiaowangzi', 0, '我最喜欢狐狸。因为“驯养”就是花了时间，所以彼此才变得独一无二。'],
      ['阿远', 'chuangbiandexiaodoudou', 0, '巴学园的电车教室太酷了！校长听小豆豆说话的时候好有耐心。'],
    ];
    const reviewStmt = db.prepare('UPDATE readings SET review = ? WHERE id = ?');
    for (const [rname, bkey, , text] of reviewSamples) {
      const row = db.prepare("SELECT id FROM readings WHERE reader_id = ? AND book_id = ? AND status = 'finished' ORDER BY id LIMIT 1").get(readers[rname].id, books[bkey].id);
      if (row) reviewStmt.run(text, row.id);
    }

    // 示例计划：待读队列、限期读书计划、周期目标
    const insPlan = db.prepare(`
      INSERT INTO reading_plans(kind, title, book_id, reader_id, start_date, end_date, target_pages, target_minutes, target_books, target_days, base_progress, priority, status, note, created_at, updated_at)
      VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)
    `);
    insPlan.run('queue', '围城', books.weicheng.id, readers['小满'].id, '', '', null, 0, 0, 0, 0, 1, '先看钱锺书怎么写比喻，暑假想读完', now, now);
    insPlan.run('queue', '三体（陪爸爸二刷）', books.santi.id, readers['阿远'].id, '', '', null, 0, 0, 0, 0, 2, '和姐姐约好暑假再读一遍', now, now);
    insPlan.run('plan', '睡前读完《深度学习》前六章', books.shenduxuexi.id, readers['林爸'].id, addDays(today, -7), addDays(today, 21), 130, 0, 0, 0, 26, 1, '工作日晚上读 25 分钟，数学公式做摘记', now, now);
    insPlan.run('plan', '两周读完《三体》', books.santi.id, readers['小满'].id, addDays(today, -4), addDays(today, 10), 70, 0, 0, 0, 65, 1, '剩下一小半，每天 20 页左右', now, now);
    const mFirst = `${today.slice(0, 7)}-01`;
    const [yy, mm] = today.slice(0, 7).split('-').map(Number);
    const mLast = new Date(Date.UTC(yy, mm, 0)).toISOString().slice(0, 10);
    insPlan.run('goal', '小满本月阅读目标', null, readers['小满'].id, mFirst, mLast, null, 900, 3, 18, 0, 2, '每天放学后 20 分钟，争取读完 3 本书', now, now);
    insPlan.run('goal', '全家本月共读目标', null, null, mFirst, mLast, null, 2400, 0, 20, 0, 2, '不只拼本数，重在每天一起坐下来读一会儿', now, now);

    // 家长手记里程碑
    const insMs = db.prepare('INSERT INTO milestones(reader_id, book_id, date, title, category, note, created_at) VALUES(?,?,?,?,?,?,?)');
    insMs.run(readers['小满'].id, books.xiaoluodewang.id, addDays(today, -32), '在班级读书会分享了《夏洛的网》', 'award', '第一次站在全班同学面前讲一本自己喜欢的书，紧张但很开心。', now);
    insMs.run(readers['阿远'].id, books.chuangbiandexiaodoudou.id, addDays(today, -21), '第一次完全独立读完一本章节书', 'independent', '没有让爸爸妈妈陪读，自己分了四次读完，还主动讲了巴学园的故事。', now);
    insMs.run(readers['林爸'].id, null, addDays(today, -12), '客厅的阅读角正式启用', 'habit', '把最常读的几本书放到沙发边的小书架上，晚饭后全家一起读 20 分钟。', now);

    if (!hasOwnLibrary) setSetting(db, 'family_name', '书香之家');
    setSetting(db, 'demo_loaded', '1');
    setSetting(db, 'onboarded', '1');

    const stats = {
      readers: db.prepare('SELECT COUNT(*) AS n FROM readers WHERE is_demo = 1').get().n,
      books: db.prepare("SELECT COUNT(*) AS n FROM books WHERE source = 'demo'").get().n,
      readings: db.prepare('SELECT COUNT(*) AS n FROM readings').get().n,
      sessions: db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n,
      minutes: db.prepare('SELECT COALESCE(SUM(minutes),0) AS n FROM sessions').get().n,
    };
    return stats;
  });
}

module.exports = { seedDemo, DEMO_BOOKS, DEMO_READERS };
