import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Building2,
  ClipboardList,
  LayoutDashboard,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  Moon,
  Search,
  Settings as SettingsIcon,
  Sun,
  Undo2,
  Upload,
  Users,
} from 'lucide-react';
import { api, ApiError } from './api';
import { Badge, BrandMark, Button, Dialog, Field, Input, loadStoredState, Spinner } from './ui';
import { fiscalYearLabel } from './format';
import type { BusinessRecord, DirectoryData, SessionUser } from './types';
import { Login } from './Login';
import { normalizeDirectory } from './normalize';
import { Bootstrap } from './Bootstrap';
import { Dashboard } from './views/Dashboard';
import { Businesses, BUSINESS_FILTERS_KEY } from './views/Businesses';
import { Tasks } from './views/Tasks';
import { Import } from './views/Import';
import { Members } from './views/Members';
import { Settings, type ThemeChoice } from './views/Settings';

type Route = 'dashboard' | 'businesses' | 'import' | 'tasks' | 'members' | 'settings';
type SaveState = 'idle' | 'pending' | 'saving' | 'saved' | 'error';
type Snapshot = Pick<DirectoryData, 'recordsByYear' | 'availableYears'>;

const NAV: { id: Route; label: string; icon: typeof LayoutDashboard; ownerOnly?: boolean }[] = [
  { id: 'dashboard', label: 'ภาพรวม', icon: LayoutDashboard },
  { id: 'businesses', label: 'ทะเบียนกิจการ', icon: Building2 },
  { id: 'import', label: 'นำเข้าข้อมูล', icon: Upload, ownerOnly: true },
  { id: 'tasks', label: 'งานประจำปี', icon: ClipboardList },
  { id: 'members', label: 'สมาชิก', icon: Users, ownerOnly: true },
  { id: 'settings', label: 'ตั้งค่า', icon: SettingsIcon },
];

const THEME_KEY = 'm101-theme';
const HISTORY_LIMIT = 30;

function applyTheme(choice: ThemeChoice) {
  const dark = choice === 'dark' || (choice === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.classList.toggle('dark', dark);
}

export default function App() {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [checking, setChecking] = useState(true);
  const [needsBootstrap, setNeedsBootstrap] = useState(false);
  const [data, setData] = useState<DirectoryData | null>(null);
  const [loadError, setLoadError] = useState('');
  const [year, setYear] = useState('');
  const [route, setRoute] = useState<Route>('dashboard');
  const [search, setSearch] = useState(() => {
    const saved = loadStoredState(BUSINESS_FILTERS_KEY)?.search;
    return typeof saved === 'string' ? saved : '';
  });
  const [newSignal, setNewSignal] = useState(0);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [saveError, setSaveError] = useState('');
  const [conflict, setConflict] = useState(false);
  const [notice, setNotice] = useState('');
  const [addYearOpen, setAddYearOpen] = useState(false);
  const [newYear, setNewYear] = useState('');
  const [theme, setThemeState] = useState<ThemeChoice>(() => (localStorage.getItem(THEME_KEY) as ThemeChoice) || 'light');
  const searchRef = useRef<HTMLInputElement>(null);
  const dirty = useRef(false);
  const dataRef = useRef<DirectoryData | null>(null);
  dataRef.current = data;
  const history = useRef<Snapshot[]>([]);
  const [historyCount, setHistoryCount] = useState(0);

  const isOwner = user?.role === 'admin';

  const setTheme = useCallback((choice: ThemeChoice) => {
    localStorage.setItem(THEME_KEY, choice);
    setThemeState(choice);
  }, []);

  useEffect(() => {
    applyTheme(theme);
    if (theme !== 'system') return;
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => applyTheme('system');
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, [theme]);

  const loadData = useCallback(async () => {
    setLoadError('');
    try {
      const loaded = normalizeDirectory(await api.loadData());
      dirty.current = false;
      history.current = [];
      setHistoryCount(0);
      setData(loaded);
      setConflict(false);
      setSaveState('idle');
      setYear((current) => (current && loaded.availableYears.includes(current) ? current : loaded.availableYears[0] || '69'));
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'โหลดข้อมูลไม่สำเร็จ');
    }
  }, []);

  useEffect(() => {
    api
      .me()
      .then(async ({ user: me }) => {
        if (me) {
          setUser(me);
          await loadData();
          return;
        }
        const status = await api.bootstrapStatus().catch(() => null);
        setNeedsBootstrap(Boolean(status?.needsBootstrap && status.bootstrapReady));
      })
      .catch(() => setLoadError('เชื่อมต่อเซิร์ฟเวอร์ไม่ได้'))
      .finally(() => setChecking(false));
  }, [loadData]);

  /** Apply a local edit. `track` pushes the previous state onto the undo stack. */
  const update = useCallback((fn: (prev: DirectoryData) => DirectoryData, track = true) => {
    const prev = dataRef.current;
    if (!prev) return;
    if (track) {
      history.current = [...history.current.slice(-(HISTORY_LIMIT - 1)), { recordsByYear: prev.recordsByYear, availableYears: prev.availableYears }];
      setHistoryCount(history.current.length);
    }
    const next = fn(prev);
    dataRef.current = next;
    setData(next);
    dirty.current = true;
    setSaveState('pending');
  }, []);

  const undo = useCallback(() => {
    const snap = history.current.pop();
    setHistoryCount(history.current.length);
    if (!snap) return;
    update((prev) => ({ ...prev, recordsByYear: snap.recordsByYear, availableYears: snap.availableYears }), false);
    setYear((current) => (snap.availableYears.includes(current) ? current : snap.availableYears[0]));
  }, [update]);

  const records = useMemo<BusinessRecord[]>(() => (data && year ? data.recordsByYear[year] || [] : []), [data, year]);

  const setRecords = useCallback(
    (next: BusinessRecord[]) => update((prev) => ({ ...prev, recordsByYear: { ...prev.recordsByYear, [year]: next } })),
    [update, year],
  );

  // Debounced autosave. Sends the whole snapshot guarded by the directory revision.
  useEffect(() => {
    if (!data || !dirty.current || conflict) return;
    const snapshot = data;
    const timer = window.setTimeout(async () => {
      dirty.current = false;
      setSaveState('saving');
      try {
        await api.saveData({
          availableYears: snapshot.availableYears,
          recordsByYear: snapshot.recordsByYear,
          expectedDirectoryRevision: snapshot.directoryRevision,
        });
        setData((prev) => (prev ? { ...prev, directoryRevision: snapshot.directoryRevision + 1 } : prev));
        setSaveError('');
        setSaveState((state) => (state === 'pending' ? state : 'saved'));
      } catch (err) {
        dirty.current = true;
        setSaveState('error');
        if (err instanceof ApiError && err.conflict) setConflict(true);
        setSaveError(err instanceof Error ? err.message : 'บันทึกไม่สำเร็จ');
      }
    }, 600);
    return () => window.clearTimeout(timer);
  }, [data, conflict]);

  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (dirty.current || saveState === 'saving') event.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [saveState]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const mod = event.metaKey || event.ctrlKey;
      if (mod && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setRoute('businesses');
        window.setTimeout(() => searchRef.current?.focus(), 0);
      } else if (mod && event.key.toLowerCase() === 'z' && !event.shiftKey) {
        const target = event.target as HTMLElement | null;
        if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
        event.preventDefault();
        undo();
      } else if (!mod && !event.altKey && (event.key === '/' || event.key.toLowerCase() === 'n')) {
        // Single-key shortcuts: ignored while typing or while a dialog is open.
        const target = event.target as HTMLElement | null;
        if (target && (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable)) return;
        if (document.querySelector('[role="dialog"]')) return;
        if (event.key === '/') {
          const pageSearch = route === 'businesses' ? searchRef.current : route === 'tasks' ? document.querySelector<HTMLInputElement>('main input[type="search"]') : null;
          if (!pageSearch) return;
          event.preventDefault();
          pageSearch.focus();
        } else if (route === 'businesses') {
          event.preventDefault();
          setNewSignal((n) => n + 1);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo, route]);

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(''), 4000);
    return () => window.clearTimeout(t);
  }, [notice]);

  const retrySave = () => {
    if (!data) return;
    setConflict(false);
    update((prev) => ({ ...prev }), false);
  };

  const addYear = () => {
    const code = newYear.trim().replace(/^25/, '').slice(-2);
    if (!/^\d{2}$/.test(code) || !data) return;
    if (!data.availableYears.includes(code)) {
      update((prev) => ({
        ...prev,
        availableYears: [...prev.availableYears, code].sort((a, b) => Number(a) - Number(b)),
        recordsByYear: { ...prev.recordsByYear, [code]: [] },
      }));
    }
    setYear(code);
    setNewYear('');
    setAddYearOpen(false);
  };

  const logout = async () => {
    await api.logout().catch(() => undefined);
    setUser(null);
    setData(null);
    dirty.current = false;
    history.current = [];
  };

  // Sign out after 30 minutes without interaction. Unsaved edits postpone the sign-out.
  useEffect(() => {
    if (!user) return;
    const IDLE_MS = 30 * 60 * 1000;
    let timer = 0;
    const arm = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (dirty.current) arm();
        else logout();
      }, IDLE_MS);
    };
    const events: Array<keyof WindowEventMap> = ['pointerdown', 'keydown', 'scroll', 'touchstart'];
    events.forEach((event) => window.addEventListener(event, arm, { passive: true }));
    arm();
    return () => {
      window.clearTimeout(timer);
      events.forEach((event) => window.removeEventListener(event, arm));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  if (checking) {
    return (
      <div className="grid h-full place-items-center">
        <Spinner label="กำลังโหลด…" />
      </div>
    );
  }

  if (!user) {
    if (needsBootstrap) {
      return (
        <Bootstrap
          onDone={async (me) => {
            setNeedsBootstrap(false);
            setUser(me);
            await loadData();
          }}
        />
      );
    }
    return (
      <Login
        onSuccess={async (me) => {
          setUser(me);
          await loadData();
        }}
      />
    );
  }

  const saveLabel: Record<SaveState, string> = {
    idle: '',
    pending: 'มีการเปลี่ยนแปลง…',
    saving: 'กำลังบันทึก…',
    saved: 'บันทึกแล้ว',
    error: 'บันทึกไม่สำเร็จ',
  };

  const visibleNav = NAV.filter((n) => !n.ownerOnly || isOwner);

  return (
    <div className="flex h-full bg-canvas">
      <aside className={`flex shrink-0 flex-col border-r border-line bg-surface transition-all ${sidebarOpen ? 'w-56' : 'w-16'}`}>
        <div className="flex h-14 items-center justify-between px-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <BrandMark />
            {sidebarOpen && <span className="truncate text-sm font-semibold">ทะเบียนกิจการ</span>}
          </div>
          <Button variant="ghost" className="p-1.5" onClick={() => setSidebarOpen((v) => !v)} aria-label="สลับแถบเมนู">
            {sidebarOpen ? <PanelLeftClose size={18} /> : <PanelLeftOpen size={18} />}
          </Button>
        </div>
        {sidebarOpen && <p className="px-5 pt-3 pb-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-muted/80">เมนู</p>}
        <nav className="flex flex-1 flex-col gap-1 p-2">
          {visibleNav.map(({ id, label, icon: Icon }) => {
            const active = route === id;
            return (
              <button
                key={id}
                onClick={() => setRoute(id)}
                title={label}
                aria-current={active ? 'page' : undefined}
                className={`group relative flex items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors ${
                  active
                    ? 'bg-surface-muted font-medium text-ink'
                    : 'text-ink-muted hover:text-ink'
                }`}
              >
                {active && <span aria-hidden className="absolute inset-y-1.5 left-0 w-0.5 rounded-full bg-ink" />}
                <Icon size={16} className="shrink-0" />
                {sidebarOpen && <span className="truncate">{label}</span>}
              </button>
            );
          })}
        </nav>
        <div className="m-2 border-t border-line pt-2">
          <button
            onClick={logout}
            title="ออกจากระบบ"
            className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-sm text-ink-muted transition hover:bg-surface-muted hover:text-ink"
          >
            <span className="grid size-8 shrink-0 place-items-center rounded-full bg-surface-muted text-xs font-semibold text-ink">
              {(user.displayName || user.username).charAt(0).toUpperCase()}
            </span>
            {sidebarOpen && (
              <span className="flex min-w-0 flex-col items-start leading-tight">
                <span className="max-w-full truncate font-medium text-ink">{user.displayName || user.username}</span>
                <span className="text-xs">ออกจากระบบ</span>
              </span>
            )}
            {sidebarOpen && <LogOut size={16} className="ml-auto shrink-0 opacity-60" />}
          </button>
        </div>
      </aside>

      {saveState !== 'idle' && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed bottom-5 right-5 z-50 rounded-full px-4 py-2 text-xs shadow-sm ${
            saveState === 'error' ? 'bg-danger text-white' : 'bg-ink text-white'
          }`}
        >
          {saveLabel[saveState]}
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-10 flex h-14 shrink-0 items-center gap-3 border-b border-line bg-surface px-6">
          <div className="relative w-full max-w-sm">
            <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-muted" />
            <Input
              ref={searchRef}
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                if (route !== 'businesses') setRoute('businesses');
              }}
              placeholder="ค้นหาชื่อกิจการ หรือเลขผู้เสียภาษี  (Ctrl K)"
              className="pl-9"
            />
          </div>
          <div className="ml-auto flex items-center gap-3">
            <Button variant="ghost" className="py-1.5" onClick={undo} disabled={historyCount === 0} title="ย้อนกลับ (Ctrl Z)">
              <Undo2 size={16} />
            </Button>
            <Button
              variant="ghost"
              className="py-1.5"
              onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
              title={theme === 'dark' ? 'สลับเป็นโหมดสว่าง' : 'สลับเป็นโหมดมืด'}
              aria-label="สลับโหมดสี"
            >
              {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
            </Button>
            {data && (
              <select
                value={year}
                onChange={(event) => setYear(event.target.value)}
                className="rounded-md border border-line bg-surface px-2.5 py-1.5 text-sm"
                aria-label="รอบปีบัญชี"
              >
                {data.availableYears.map((code) => (
                  <option key={code} value={code}>
                    พ.ศ. {fiscalYearLabel(code)}
                  </option>
                ))}
              </select>
            )}
            {isOwner && (
              <Button onClick={() => setAddYearOpen(true)} className="py-1.5">
                เพิ่มรอบปี
              </Button>
            )}
          </div>
        </header>

        {conflict && (
          <div className="flex flex-wrap items-center gap-3 border-b border-line bg-warn/10 px-5 py-2.5 text-sm text-warn">
            <span>ข้อมูลถูกแก้ไขจากอุปกรณ์อื่นแล้ว การเปลี่ยนแปลงล่าสุดในเครื่องนี้ยังไม่ได้บันทึก</span>
            <div className="ml-auto flex gap-2">
              <Button variant="secondary" className="py-1" onClick={loadData}>
                โหลดข้อมูลล่าสุด
              </Button>
            </div>
          </div>
        )}
        {saveState === 'error' && !conflict && (
          <div className="flex flex-wrap items-center gap-3 border-b border-line bg-danger/10 px-5 py-2.5 text-sm text-danger">
            <span>{saveError}</span>
            <Button variant="secondary" className="ml-auto py-1" onClick={retrySave}>
              ลองบันทึกอีกครั้ง
            </Button>
          </div>
        )}
        {notice && (
          <div className="fade-up border-b border-line bg-success/10 px-5 py-2.5 text-sm text-success" role="status">
            {notice}
          </div>
        )}

        <main key={route} className="fade-up min-h-0 flex-1 overflow-y-auto p-6 md:p-8">
          {loadError && (
            <div className="mb-4">
              <Badge tone="danger">{loadError}</Badge>
            </div>
          )}
          {!data && !loadError && <Spinner label="กำลังโหลดข้อมูล…" />}
          {data && route === 'dashboard' && (
            <Dashboard records={records} year={year} displayName={user.displayName || user.username} onNavigate={setRoute} />
          )}
          {data && route === 'businesses' && (
            <Businesses records={records} year={year} search={search} onSearchChange={setSearch} onChange={setRecords} newSignal={newSignal} />
          )}
          {data && route === 'import' && isOwner && (
            <Import
              records={records}
              year={year}
              onApply={(next, s) => {
                update((prev) => ({ ...prev, recordsByYear: { ...prev.recordsByYear, [year]: next } }));
                setNotice(`นำเข้า ${s.fileName}: เพิ่มใหม่ ${s.created} · อัปเดต ${s.updated} · ข้าม ${s.skipped}`);
                setRoute('businesses');
              }}
            />
          )}
          {data && route === 'tasks' && <Tasks year={year} businesses={records} canEdit={isOwner} />}
          {data && route === 'members' && isOwner && <Members />}
          {data && route === 'settings' && (
            <Settings
              data={data}
              year={year}
              records={records}
              user={user}
              theme={theme}
              onThemeChange={setTheme}
              onReplaceData={(next) => {
                update(() => next);
                setYear(next.availableYears[0] || '69');
              }}
              onEditData={(fn) => update(fn)}
              onSelectYear={setYear}
            />
          )}
        </main>
      </div>

      <Dialog
        open={addYearOpen}
        title="เพิ่มรอบปีบัญชี"
        onClose={() => setAddYearOpen(false)}
        width="max-w-sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setAddYearOpen(false)}>
              ยกเลิก
            </Button>
            <Button variant="primary" onClick={addYear}>
              เพิ่ม
            </Button>
          </>
        }
      >
        <Field label="ปี พ.ศ. (เช่น 2570)" hint="ระบบเก็บเฉพาะเลขสองหลักท้าย เช่น 70">
          <Input value={newYear} onChange={(event) => setNewYear(event.target.value)} inputMode="numeric" placeholder="2570" />
        </Field>
      </Dialog>
    </div>
  );
}
