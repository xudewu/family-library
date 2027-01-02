import React, { useEffect, useRef, useState } from 'react';
import {
  Database, Download, Upload, FolderOpen, Info, AlertTriangle, RefreshCw, Sparkles, Trash2, ShieldCheck, FileJson, FileSpreadsheet, BookOpen, CheckCircle2, ExternalLink, HardDrive, Smartphone, QrCode, Layers,
} from 'lucide-react';
import { api } from '../api.js';
import { ConfirmModal, Field, SectionHead, Spinner, Tag } from '../components/ui.jsx';
import TaxonomyManager from '../components/TaxonomyManager.jsx';
import BackupPanel from '../components/BackupPanel.jsx';
import UpdatePanel from '../components/UpdatePanel.jsx';
import { todayStr } from '../utils.js';

async function downloadUrl(url, filename) {
  const res = await fetch(url);
  if (!res.ok) throw new Error('下载失败，请稍后再试');
  const blob = await res.blob();
  const a = document.createElement('a');
  const objUrl = URL.createObjectURL(blob);
  a.href = objUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(objUrl), 8000);
}

export default function Settings({ overview, refresh, bump, toast, focus = '', onMobilePair }) {
  const [familyName, setFamilyName] = useState(overview?.familyName || '');
  const [savingName, setSavingName] = useState(false);
  const [appInfo, setAppInfo] = useState(null);
  const [busy, setBusy] = useState('');
  const [importResult, setImportResult] = useState(null);
  const [pendingRestore, setPendingRestore] = useState(null);
  const [confirm, setConfirm] = useState(null); // {type:'demo-clear'|'demo-load'|'reset'}
  const [resetText, setResetText] = useState('');
  const [taxonomyOpen, setTaxonomyOpen] = useState(false);
  const backupInputRef = useRef(null);
  const csvInputRef = useRef(null);
  const importSectionRef = useRef(null);

  useEffect(() => { setFamilyName(overview?.familyName || ''); }, [overview?.familyName]);
  useEffect(() => {
    window.familyShelf?.getInfo?.().then(setAppInfo).catch(() => {});
    if (focus === 'import' && importSectionRef.current) {
      setTimeout(() => importSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 200);
    }
  }, [focus]);

  const saveName = async () => {
    if (!familyName.trim()) { toast?.('家庭名称不能为空', 'error'); return; }
    setSavingName(true);
    try {
      await api('/settings', { method: 'PUT', body: { familyName: familyName.trim() } });
      toast?.('书房名称已更新', 'success');
      await refresh?.();
    } catch (err) { toast?.(err.message || '保存失败', 'error'); } finally { setSavingName(false); }
  };

  const doDownload = async (url, filename, label) => {
    setBusy(label);
    try {
      await downloadUrl(url, filename);
      toast?.('文件已开始下载，请查看浏览器的下载目录', 'success');
    } catch (err) { toast?.(err.message || '下载失败', 'error'); } finally { setBusy(''); }
  };

  const onBackupFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const data = JSON.parse(text);
      if (data.app !== 'family-shelf' || !Array.isArray(data.books) || !Array.isArray(data.readers)) throw new Error('这不是有效的家藏书架备份文件');
      setPendingRestore(data);
    } catch (err) {
      toast?.(err.message || '读取备份失败', 'error');
    }
  };

  const restoreBackup = async () => {
    if (!pendingRestore) return;
    setBusy('restore');
    try {
      const res = await api('/import/backup', { method: 'POST', body: { data: pendingRestore } });
      toast?.(`已恢复备份：${res.books} 本书、${res.readers} 位家人、${res.sessions} 条阅读记录`, 'success');
      setPendingRestore(null);
      await refresh?.();
      bump?.();
    } catch (err) { toast?.(err.message || '恢复失败', 'error'); } finally { setBusy(''); }
  };

  const onCsvFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) { toast?.('CSV 文件不能超过 8MB', 'error'); return; }
    setBusy('csv');
    setImportResult(null);
    try {
      const csv = await file.text();
      const res = await api('/import/books', { method: 'POST', body: { csv } });
      setImportResult(res);
      toast?.(`导入完成：新增 ${res.imported} 本${res.skipped ? `，跳过 ${res.skipped} 本` : ''}${res.failed ? `，${res.failed} 行有问题` : ''}`, res.imported ? 'success' : 'info');
      await refresh?.();
      bump?.();
    } catch (err) { toast?.(err.message || '导入失败', 'error'); } finally { setBusy(''); }
  };

  const runConfirm = async () => {
    const type = confirm?.type;
    if (!type) return;
    setBusy(type);
    try {
      if (type === 'demo-clear') {
        const res = await api('/demo/clear', { method: 'POST', body: {} });
        toast?.(res.remaining === 0 ? '示例数据已清空，可以开始建立自己的书房了' : '示例数据已清空，你自己的藏书和读者都保留着', 'success');
      } else if (type === 'demo-load') {
        const res = await api('/demo/load', { method: 'POST', body: {} });
        toast?.(`示例书房已载入：${res.books} 本书、${res.readers} 位家人`, 'success');
      } else if (type === 'reset') {
        await api('/data/reset', { method: 'POST', body: { confirm: 'RESET' } });
        toast?.('所有数据已清空', 'success');
      }
      setConfirm(null);
      setResetText('');
      await refresh?.();
      bump?.();
    } catch (err) { toast?.(err.message || '操作失败', 'error'); } finally { setBusy(''); }
  };

  const stats = overview?.stats || {};

  return (
    <div className="page settings-page">
      <header className="page-head">
        <div>
          <span className="eyebrow">书房管理</span>
          <h1>设置与数据</h1>
          <p>你的藏书、阅读记录和笔记全部保存在这台电脑上；这里可以备份、迁移和整理它们。</p>
        </div>
      </header>

      <div className="settings-grid">
        <section className="panel settings-card">
          <SectionHead title="书房信息" subtitle="给这座家庭图书馆起个名字" />
          <div className="settings-form-row">
            <Field label="家庭名称"><input className="input" value={familyName} onChange={(e) => setFamilyName(e.target.value)} maxLength={40} /></Field>
            <button type="button" className="btn btn-primary" onClick={saveName} disabled={savingName || !familyName.trim() || familyName.trim() === overview?.familyName}>{savingName ? <Spinner size={15} /> : <CheckCircle2 size={15} />}保存名称</button>
          </div>
          <div className="settings-facts">
            <div><span>藏书</span><strong>{stats.books || 0} 本</strong></div>
            <div><span>家庭成员</span><strong>{stats.readers || 0} 位</strong></div>
            <div><span>阅读记录</span><strong>{stats.totalSessions || 0} 次</strong></div>
            <div><span>当前版本</span><strong>v{overview?.version || '1.4.0'}</strong></div>
          </div>
          {appInfo?.dataDir && (
            <div className="data-dir-box">
              <HardDrive size={17} />
              <div><span>数据保存位置</span><code>{appInfo.dataDir}</code></div>
              <button type="button" className="btn btn-outline btn-sm" onClick={() => window.familyShelf?.openDataDir?.()}><FolderOpen size={15} />打开文件夹</button>
            </div>
          )}
          <p className="settings-hint"><ShieldCheck size={14} />应用不需要注册账号，也不会把藏书或阅读数据上传到任何服务器。</p>
        </section>

        <UpdatePanel currentVersion={appInfo?.version || overview?.version || '1.4.0'} toast={toast} />

        <section className="panel settings-card mobile-entry-card">
          <SectionHead title="手机扫码录入" subtitle="用手机相机扫书背条形码，比电脑摄像头和扫码枪都方便" />
          <div className="settings-action-row">
            <span className="sa-icon tone-clay"><Smartphone size={20} /></span>
            <div>
              <strong>在同一 WiFi 下用手机录入图书</strong>
              <p>扫一下书背 ISBN 立即查重，自动从豆瓣读书 / NeoDB / Open Library / Google Books 补全书目，还可手动补充作者国家与年代、丛书系列、购置档案等深度信息。数据直接保存在这台电脑，不经过云端。</p>
            </div>
            <button type="button" className="btn btn-primary btn-sm" onClick={onMobilePair}><QrCode size={15} />查看二维码与配对码</button>
          </div>
        </section>

        <section className="panel settings-card">
          <SectionHead title="分类体系与自定义字段" subtitle="系统自带细分类、风格、适龄词表，也可以按自家习惯自由扩充" />
          <div className="settings-action-row">
            <span className="sa-icon tone-blue"><Layers size={20} /></span>
            <div>
              <strong>管理自定义分类与自定义字段</strong>
              <p>系统提供分类树（如「中国当代小说」「绘本」「少儿科普」）、风格体裁与适读年龄分档；你还能建立多个自定义分类给同一本书打标，并新增文本、数字、日期、下拉等自定义字段，用于录入、筛选、统计和 CSV 导出。</p>
            </div>
            <button type="button" className="btn btn-outline btn-sm" onClick={() => setTaxonomyOpen(true)}><Layers size={15} />配置分类与字段</button>
          </div>
        </section>

        <BackupPanel toast={toast} onRestored={() => { refresh?.(); bump?.(); }} />

        <section className="panel settings-card">
          <SectionHead title="完整备份与恢复" subtitle="迁移电脑或重装系统前，先导出一份完整备份" />
          <div className="settings-action-list">
            <div className="settings-action-row">
              <span className="sa-icon tone-green"><FileJson size={20} /></span>
              <div><strong>导出完整备份（JSON）</strong><p>包含全部藏书、读者、阅读记录、场次笔记、自定义分类与自定义字段值。封面图片位于数据文件夹的 covers 目录。</p></div>
              <button type="button" className="btn btn-outline btn-sm" onClick={() => doDownload('/api/export/backup', `family-shelf-backup-${todayStr()}.json`, 'backup')} disabled={Boolean(busy)}>{busy === 'backup' ? <Spinner size={15} /> : <Download size={15} />}导出备份</button>
            </div>
            <div className="settings-action-row">
              <span className="sa-icon tone-gold"><Upload size={20} /></span>
              <div><strong>从备份恢复</strong><p>选择之前导出的 JSON 备份文件。恢复会替换当前的全部数据，建议先导出当前备份。</p></div>
              <input ref={backupInputRef} type="file" accept=".json,application/json" hidden onChange={onBackupFile} />
              <button type="button" className="btn btn-outline btn-sm" onClick={() => backupInputRef.current?.click()} disabled={Boolean(busy)}><Upload size={15} />选择备份文件</button>
            </div>
          </div>
        </section>

        <section className="panel settings-card" ref={importSectionRef}>
          <SectionHead title="藏书导入与导出" subtitle="从 Excel / 豆瓣 / 其他书架整理出的 CSV 可以一次导入" />
          <div className="settings-action-list">
            <div className="settings-action-row">
              <span className="sa-icon tone-clay"><FileSpreadsheet size={20} /></span>
              <div><strong>导出藏书清单（CSV）</strong><p>包含书目信息、馆藏位置、标签，以及每本书的阅读次数、读完次数和累计阅读时长，可用 Excel 打开。</p></div>
              <button type="button" className="btn btn-outline btn-sm" onClick={() => doDownload('/api/export/books.csv', `family-shelf-books-${todayStr()}.csv`, 'csv-export')} disabled={Boolean(busy)}>{busy === 'csv-export' ? <Spinner size={15} /> : <Download size={15} />}导出 CSV</button>
            </div>
            <div className="settings-action-row">
              <span className="sa-icon tone-blue"><Upload size={20} /></span>
              <div>
                <strong>导入藏书（CSV）</strong>
                <p>必须包含「书名」列；可选列：作者、作者国家、作者年代、作者生年、作者卒年、译者、ISBN、出版社、出版日期、页数、字数、定价数值、实付金额、购买渠道、装帧、丛书、系列序号、语言、分类、风格、自定义分类、适读年龄下限/上限、自定义字段（按字段显示名命名列）、位置、标签、简介、备注、封面链接。已有相同 ISBN 的书会自动跳过。</p>
              </div>
              <div className="sa-actions-col">
                <input ref={csvInputRef} type="file" accept=".csv,text/csv" hidden onChange={onCsvFile} />
                <button type="button" className="btn btn-primary btn-sm" onClick={() => csvInputRef.current?.click()} disabled={Boolean(busy)}>{busy === 'csv' ? <Spinner size={15} /> : <Upload size={15} />}{busy === 'csv' ? '导入中…' : '选择 CSV 文件'}</button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => doDownload('/api/export/books-template.csv', 'family-shelf-books-template.csv', 'template')} disabled={Boolean(busy)}><Download size={14} />下载模板</button>
              </div>
            </div>
          </div>
          {importResult && (
            <div className="import-result">
              <div><strong>上次导入结果</strong><span>新增 {importResult.imported} 本 · 跳过 {importResult.skipped} 本 · 失败 {importResult.failed} 行</span></div>
              {importResult.errors?.length > 0 && <ul>{importResult.errors.slice(0, 6).map((e, i) => <li key={i}>{e}</li>)}</ul>}
            </div>
          )}
        </section>

        <section className="panel settings-card">
          <SectionHead title="示例书房" subtitle="用一套虚构的家庭藏书与阅读数据，快速体验所有功能" />
          <div className="demo-card">
            <div>
              <strong>{overview?.demoLoaded ? '当前包含示例数据' : '还没有载入示例数据'}</strong>
              <p>{overview?.demoLoaded ? '示例数据包含 9 本书、4 位家人和最近两个多月的阅读记录。清空时只会删除来源为「示例数据」的书和示例读者，你自己添加的内容不受影响。' : '载入后会添加 9 本示例藏书、4 位示例读者，以及分布在最近两个多月的阅读记录和笔记，方便直接查看阅读分析效果。'}</p>
            </div>
            {overview?.demoLoaded ? (
              <button type="button" className="btn btn-outline" onClick={() => setConfirm({ type: 'demo-clear' })} disabled={Boolean(busy)}><Trash2 size={15} />清空示例数据</button>
            ) : (
              <button type="button" className="btn btn-outline" onClick={() => setConfirm({ type: 'demo-load' })} disabled={Boolean(busy)}><Sparkles size={15} />载入示例数据</button>
            )}
          </div>
        </section>

        <section className="panel settings-card">
          <SectionHead title="书目信息来源" subtitle="扫码或搜索时，同时向以下公开书目服务查询并合并结果" />
          <div className="source-list">
            <div className="source-row"><span className="source-badge">豆瓣读书</span><div><strong>国内网络首选来源</strong><p>中国大陆网络可直接访问；中文 ISBN 与关键词搜索优先使用，通常能拿到出版社、出版时间、页数、装帧、定价、原作名、丛书、简介、评分与封面。</p></div></div>
            <div className="source-row"><span className="source-badge alt">NeoDB</span><div><strong>中文书目补充来源</strong><p>中文 ISBN 同时查询，通常能拿到出版社、出版日期、页数、装帧、定价、丛书、简介、标签与封面。</p></div></div>
            <div className="source-row"><span className="source-badge alt">Open Library</span><div><strong>开放图书馆目录</strong><p>由 Internet Archive 维护，覆盖大量英文与多语言版本，提供出版社、出版地、页数、主题与封面。</p></div></div>
            <div className="source-row"><span className="source-badge gold">Google Books</span><div><strong>补充书目与封面</strong><p>用于补充简介、页数、分类、评分与封面。可通过环境变量 GOOGLE_BOOKS_API_KEY 配置自己的 API Key。</p></div></div>
          </div>
          <p className="settings-hint"><Info size={14} />查询时只会把 ISBN 或关键词发送给上述服务，不会发送你的藏书、读者或阅读记录。网络不可用时仍可手动录入全部信息，并使用自动生成的封面。</p>
        </section>

        <section className="panel settings-card danger-card">
          <SectionHead title="危险操作" subtitle="以下操作无法撤销，请谨慎使用" />
          <div className="settings-action-row">
            <span className="sa-icon tone-red"><AlertTriangle size={20} /></span>
            <div><strong>清空全部数据</strong><p>删除所有藏书、读者、阅读记录、笔记与设置，应用回到初次打开时的状态。操作前会自动留存保护快照，建议同时导出完整备份。</p></div>
            <button type="button" className="btn btn-danger-outline btn-sm" onClick={() => { setResetText(''); setConfirm({ type: 'reset' }); }} disabled={Boolean(busy)}><Trash2 size={15} />清空全部数据</button>
          </div>
        </section>

        <section className="panel settings-card about-card">
          <SectionHead title="关于家藏书架" subtitle="本地优先的家庭图书馆与阅读记录桌面应用" />
          <div className="about-grid">
            <div><span>版本</span><strong>v{overview?.version || '1.4.0'}</strong></div>
            <div><span>技术栈</span><strong>Electron · React · Node.js · SQLite</strong></div>
            <div><span>开源许可</span><strong>AGPL-3.0</strong></div>
            <div><span>项目主页</span><a href="https://github.com/xudewu/family-library" target="_blank" rel="noreferrer">github.com/xudewu/family-library<ExternalLink size={13} /></a></div>
          </div>
          <p className="settings-hint">产品设计参考了开源项目 <a href="https://github.com/dgahagan/shelf" target="_blank" rel="noreferrer">dgahagan/shelf</a> 的多来源元数据级联、封面管线与阅读日志模型，并重新实现为可安装的桌面应用。感谢所有让阅读变得更好的开源作者。</p>
        </section>
      </div>

      <TaxonomyManager
        open={taxonomyOpen}
        onClose={() => setTaxonomyOpen(false)}
        toast={toast}
        onChanged={() => { bump?.(); }}
      />

      <ConfirmModal
        open={Boolean(pendingRestore)}
        onClose={() => setPendingRestore(null)}
        onConfirm={restoreBackup}
        title="用备份替换当前全部数据？"
        message={pendingRestore ? `备份包含 ${pendingRestore.books.length} 本书、${pendingRestore.readers.length} 位家人、${pendingRestore.readings?.length || 0} 次阅读和 ${pendingRestore.sessions?.length || 0} 条阅读场次。当前数据会被完全替换，建议先导出当前备份。` : ''}
        confirmLabel="确认恢复"
        danger
        busy={busy === 'restore'}
      />

      <ConfirmModal
        open={Boolean(confirm)}
        onClose={() => { if (!busy) { setConfirm(null); setResetText(''); } }}
        onConfirm={runConfirm}
        title={confirm?.type === 'reset' ? '清空全部数据？' : confirm?.type === 'demo-clear' ? '清空示例数据？' : '载入示例数据？'}
        message={
          confirm?.type === 'reset'
            ? '所有藏书、读者、阅读记录与笔记都会被永久删除。此操作无法撤销，请输入「清空」以确认。'
            : confirm?.type === 'demo-clear'
              ? '将删除所有来源为「示例数据」的图书，以及只读过示例书的示例读者。你自己添加的藏书、读者和阅读记录会保留。'
              : '将向当前书房添加 9 本示例图书和 4 位示例读者，并生成最近两个多月的示例阅读记录。'
        }
        confirmLabel={confirm?.type === 'reset' ? '永久清空' : confirm?.type === 'demo-clear' ? '清空示例数据' : '载入示例数据'}
        danger={confirm?.type !== 'demo-load'}
        busy={Boolean(busy) && ['reset', 'demo-clear', 'demo-load'].includes(busy)}
        confirmDisabled={confirm?.type === 'reset' && resetText.trim() !== '清空'}
      >
        {confirm?.type === 'reset' && (
          <div className="reset-confirm-input">
            <input className="input" placeholder="输入「清空」两个字" value={resetText} onChange={(e) => setResetText(e.target.value)} autoFocus />
          </div>
        )}
      </ConfirmModal>
    </div>
  );
}
