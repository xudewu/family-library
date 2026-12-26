import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Info, RefreshCw, X } from 'lucide-react';
import { api } from './api.js';
import Sidebar from './components/Sidebar.jsx';
import Welcome from './components/Welcome.jsx';
import BookFormModal from './components/BookFormModal.jsx';
import { LogSessionModal, StartReadingModal } from './components/ReadingModals.jsx';
import ReviewModal from './components/ReviewModal.jsx';
import FocusTimer from './components/FocusTimer.jsx';
import MobilePairModal from './components/MobilePairModal.jsx';
import { Spinner } from './components/ui.jsx';
import Home from './pages/Home.jsx';
import Books from './pages/Books.jsx';
import BookDetail from './pages/BookDetail.jsx';
import Plans from './pages/Plans.jsx';
import Reading from './pages/Reading.jsx';
import Notes from './pages/Notes.jsx';
import Journey from './pages/Journey.jsx';
import Analytics from './pages/Analytics.jsx';
import Readers from './pages/Readers.jsx';
import Settings from './pages/Settings.jsx';

export default function App() {
  const [overview, setOverview] = useState(null);
  const [loading, setLoading] = useState(true);
  const [bootError, setBootError] = useState('');
  const [route, setRoute] = useState({ name: 'home' });
  const [dataVersion, setDataVersion] = useState(0);
  const [addState, setAddState] = useState({ open: false, defaultShelfState: 'shelf', defaultTab: 'scan' });
  const [startState, setStartState] = useState({ open: false, book: null, defaultReaderId: null });
  const [logState, setLogState] = useState({ open: false, reading: null, readingId: null, session: null, initial: null });
  const [reviewState, setReviewState] = useState({ open: false, reading: null, readingId: null });
  const [mobilePairOpen, setMobilePairOpen] = useState(false);
  const [toastState, setToastState] = useState(null);
  const toastTimer = useRef(null);

  const showToast = useCallback((message, type = 'success') => {
    setToastState({ message, type, id: Date.now() });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToastState(null), 3600);
  }, []);

  const refresh = useCallback(async () => {
    const data = await api('/overview');
    setOverview(data);
    return data;
  }, []);

  const bump = useCallback(async () => {
    setDataVersion((v) => v + 1);
    try { await refresh(); } catch { /* 页面各自会提示错误 */ }
  }, [refresh]);

  const boot = useCallback(async () => {
    setLoading(true);
    setBootError('');
    try {
      await refresh();
    } catch (err) {
      setBootError(err.message || '无法加载书房数据');
    } finally {
      setLoading(false);
    }
  }, [refresh]);

  useEffect(() => { boot(); }, [boot]);

  const navigate = useCallback((name, params = {}) => {
    setRoute({ name, ...params });
    window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });
  }, []);

  const openAdd = useCallback((opts = {}) => {
    setAddState({
      open: true,
      defaultShelfState: opts?.defaultShelfState || 'shelf',
      defaultTab: opts?.defaultTab || 'scan',
    });
  }, []);

  const openStart = useCallback((book, defaultReaderId = null) => {
    if (!book) return;
    setStartState({ open: true, book, defaultReaderId });
  }, []);

  const openLog = useCallback(async ({ reading = null, readingId = null, session = null, initial = null } = {}) => {
    if (!reading && readingId) {
      try {
        const res = await api(`/readings/${readingId}`);
        setLogState({ open: true, reading: res.item, readingId, session, initial });
      } catch (err) {
        showToast(err.message || '无法打开阅读记录', 'error');
      }
      return;
    }
    setLogState({ open: true, reading, readingId, session, initial });
  }, [showToast]);

  const openReview = useCallback(({ reading = null, readingId = null } = {}) => {
    setReviewState({ open: true, reading, readingId });
  }, []);

  const finishWelcome = async () => {
    await refresh();
    setDataVersion((v) => v + 1);
    setRoute({ name: 'home' });
  };

  if (loading && !overview) {
    return (
      <div className="boot-screen">
        <div className="boot-mark"><span className="brand-mark big"><i /><i /><i /></span></div>
        <h1>家藏书架</h1>
        <p><Spinner size={16} />正在打开你的书房…</p>
      </div>
    );
  }

  if (bootError && !overview) {
    return (
      <div className="boot-screen">
        <div className="boot-error"><AlertCircle size={30} /></div>
        <h1>书房没有打开</h1>
        <p>{bootError}</p>
        <button type="button" className="btn btn-primary" onClick={boot}><RefreshCw size={16} />重新加载</button>
      </div>
    );
  }

  if (!overview) return null;

  const readers = overview.readers || [];
  const welcome = !overview.onboarded;

  return (
    <div className="app-shell">
      <Sidebar route={route} overview={overview} navigate={navigate} onAdd={() => openAdd()} />
      <main className="main">
        {route.name === 'home' && (
          <Home
            overview={overview} navigate={navigate} onAdd={openAdd} onStartReading={openStart} onLog={openLog} onReview={openReview} bump={bump}
            onMobilePair={() => setMobilePairOpen(true)}
          />
        )}
        {route.name === 'books' && (
          <Books
            readers={readers} navigate={navigate} onAdd={openAdd} initialQuery={route.q || ''}
            initialMissing={route.missing || ''} initialShelfState={route.shelfState || 'owned'} initialGenre={route.genre || ''} dataVersion={dataVersion}
          />
        )}
        {route.name === 'book' && (
          <BookDetail
            bookId={route.id} readers={readers} navigate={navigate} bump={bump} toast={showToast} dataVersion={dataVersion}
            onStart={openStart} onLog={openLog} defaultReaderId={route.readerId || null}
          />
        )}
        {route.name === 'plans' && (
          <Plans readers={readers} navigate={navigate} onStart={openStart} onLog={openLog} bump={bump} toast={showToast} dataVersion={dataVersion} initialReaderId={route.readerId || ''} />
        )}
        {route.name === 'reading' && (
          <Reading readers={readers} navigate={navigate} onLog={openLog} onReview={openReview} onStart={openStart} bump={bump} toast={showToast} dataVersion={dataVersion} onAdd={openAdd} />
        )}
        {route.name === 'notes' && (
          <Notes readers={readers} onLog={openLog} onReview={openReview} bump={bump} toast={showToast} dataVersion={dataVersion} navigate={navigate} />
        )}
        {route.name === 'journey' && (
          <Journey readers={readers} initialReaderId={route.readerId || null} navigate={navigate} bump={bump} toast={showToast} dataVersion={dataVersion} />
        )}
        {route.name === 'analytics' && (
          <Analytics readers={readers} initialReaderId={route.readerId || null} initialTab={route.tab || 'report'} dataVersion={dataVersion} navigate={navigate} toast={showToast} onLog={openLog} />
        )}
        {route.name === 'readers' && (
          <Readers readers={readers} navigate={navigate} bump={bump} toast={showToast} dataVersion={dataVersion} onLog={openLog} />
        )}
        {route.name === 'settings' && (
          <Settings overview={overview} refresh={refresh} bump={bump} toast={showToast} focus={route.focus || ''} onMobilePair={() => setMobilePairOpen(true)} />
        )}
      </main>

      {welcome && <Welcome onDone={finishWelcome} toast={showToast} />}

      {!welcome && <FocusTimer onLog={openLog} toast={showToast} dataVersion={dataVersion} />}

      <BookFormModal
        open={addState.open}
        onClose={() => setAddState((s) => ({ ...s, open: false }))}
        onOpenBook={(id) => navigate('book', { id })}
        defaultShelfState={addState.defaultShelfState}
        defaultTab={addState.defaultTab}
        onSaved={(item, isEdit) => { bump(); if (!isEdit && item?.id) navigate('book', { id: item.id }); }}
        toast={showToast}
      />

      <StartReadingModal
        open={startState.open}
        onClose={() => setStartState((s) => ({ ...s, open: false }))}
        book={startState.book}
        readers={readers}
        defaultReaderId={startState.defaultReaderId}
        onSaved={() => bump()}
        onNeedLog={(id) => { openLog({ readingId: id }); }}
        toast={showToast}
      />

      <LogSessionModal
        open={logState.open}
        onClose={() => setLogState((s) => ({ ...s, open: false }))}
        reading={logState.reading}
        readingId={logState.readingId}
        session={logState.session}
        initial={logState.initial}
        readers={readers}
        onOpenReview={openReview}
        onSaved={() => bump()}
        toast={showToast}
      />

      <ReviewModal
        open={reviewState.open}
        reading={reviewState.reading}
        readingId={reviewState.readingId}
        onClose={() => setReviewState((s) => ({ ...s, open: false }))}
        onSaved={() => bump()}
        toast={showToast}
      />

      <MobilePairModal
        open={mobilePairOpen}
        onClose={() => setMobilePairOpen(false)}
        toast={showToast}
        onRefresh={bump}
      />

      {toastState && (
        <div className={`toast toast-${toastState.type}`} key={toastState.id} role="status">
          {toastState.type === 'error' ? <AlertCircle size={18} /> : toastState.type === 'info' ? <Info size={18} /> : <CheckCircle2 size={18} />}
          <span>{toastState.message}</span>
          <button type="button" onClick={() => setToastState(null)} aria-label="关闭提示"><X size={14} /></button>
        </div>
      )}
    </div>
  );
}
