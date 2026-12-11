import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Building2, ClipboardList, LayoutDashboard, LogOut, PanelLeftClose, PanelLeftOpen, Search, Settings as SettingsIcon } from 'lucide-react';
import { api, ApiError } from './api';
import { Badge, Button, Dialog, Field, Input, Spinner } from './ui';
import { fiscalYearLabel } from './format';
import type { BusinessRecord, DirectoryData, SessionUser } from './types';
import { Login } from './Login';
import { Dashboard } from './views/Dashboard';
import { Businesses } from './views/Businesses';
import { Tasks } from './views/Tasks';
import { Settings, type ThemeChoice } from './views/Settings';

type Route = 'dashboard' | 'businesses' | 'tasks' | 'settings';
type SaveState = 'idle' | 'pending' | 'saving' | 'saved' | 'error';

const NAV: { id: Route; label: string; icon: typeof LayoutDashboard }[] = [
  { id: 'dashboard', label: 'ภาพรวม', icon: LayoutDashboard },
  { id: 'businesses', label: 'ทะเบียนกิจการ', icon: Building2 },
  { id: 'tasks', label: 'งานประจำปี', icon: ClipboardList },
  { id: 'settings', label: 'ตั้งค่า', icon: SettingsIcon },
];

const THEME_KEY = 'm101-theme';

function applyTheme(choice: ThemeChoice) {
  const dark = choice === 'dark' || (choice === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.classList.toggle('dark', dark);
}

export default function App() {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [checking, setChecking] = useState(true);
  const [data, setData] = useState<DirectoryData | null>(null);
  const [loadError, setLoadError] = useState('');
  const [year, setYear] = useState('');
  const [route, setRoute] = useState<Route>('dashboard');
  const [search, setSearch] = useState('');
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [saveError, setSaveError] = useState('');
  const [conflict, setConflict] = useState(false);
  const [addYearOpen, setAddYearOpen] = useState(false);
  const [newYear, setNewYear] = useState('');
  const [theme, setThemeState] = useState<ThemeChoice>(() => (localStorage.getItem(THEME_KEY) as ThemeChoice) || 'system');
  const searchRef = useRef<HTMLInputElement>(null);
  const dirty = useRef(false);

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
      const loaded = await api.loadData();
      dirty.current = false;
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
        setUser(me);
        if (me) await loadData();
      })
      .catch(() => setLoadError('เชื่อมต่อเซิร์ฟเวอร์ไม่ได้'))
      .finally(() => setChecking(false));
  }, [loadData]);

  // Apply a local edit. Marks the snapshot dirty so the debounced saver writes it.
  const update = useCallback((fn: (prev: DirectoryData) => DirectoryData) => {
    dirty.current = true;
    setSaveState('pending');
    setData((prev) => (prev ? fn(prev) : prev));
  }, []);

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
        if (err instanceof ApiError && err.conflict) {
          setConflict(true);
        }
        setSaveError(err instanceof Error ? err.message : 'บันทึกไม่สำเร็จ');
      }
    }, 600);
    return () => window.clearTimeout(timer);
  }, [data, conflict]);

  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (dirty.current || saveState === 'saving') {
        event.preventDefault();
      }
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [saveState]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setRoute('businesses');
        window.setTimeout(() => searchRef.current?.focus(), 0);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const retrySave = () => {
    if (!data) return;
    setConflict(false);
    update((prev) => ({ ...prev }));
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
  };

  if (checking) {
    return (
      <div className="grid h-full place-items-center">
        <Spinner label="กำลังโหลด…" />
      </div>
    );
  }

  if (!user) {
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

  return (
    <div className="flex h-full">
      <aside className={`flex shrink-0 flex-col border-r border-line bg-surface transition-all ${sidebarOpen ? 'w-60' : 'w-16'}`}>
        <div className="flex h-14 items-center justify-between px-4">
          {sidebarOpen && <span className="truncate text-sm font-semibold">ทะเบียนกิจการ</span>}
          <Button variant="ghost" className="p-1.5" onClick={() => setSidebarOpen((v) => !v)} aria-label="สลับแถบเมนู">
            {sidebarOpen ? <PanelLeftClose size={18} /> : <PanelLeftOpen size={18} />}
          </Button>
        </div>
        <nav className="flex flex-1 flex-col gap-1 p-2">
          {NAV.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => setRoute(id)}
              title={label}
              className={`flex items-center gap-3 rounded-md px-3 py-2 text-sm transition ${
                route === id ? 'bg-accent-soft font-medium text-accent' : 'text-ink-muted hover:bg-surface-muted hover:text-ink'
              }`}
            >
              <Icon size={18} className="shrink-0" />
              {sidebarOpen && <span className="truncate">{label}</span>}
            </button>
          ))}
        </nav>
        <div className="border-t border-line p-2">
          <button
            onClick={logout}
            title="ออกจากระบบ"
            className="flex w-full items-center gap-3 rounded-md px-3 py-2 text-sm text-ink-muted hover:bg-surface-muted hover:text-ink"
          >
            <LogOut size={18} className="shrink-0" />
            {sidebarOpen && <span className="truncate">ออกจากระบบ ({user.username})</span>}
          </button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center gap-3 border-b border-line bg-surface px-5">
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
            <span
              className={`text-xs ${saveState === 'error' ? 'text-danger' : 'text-ink-muted'}`}
              aria-live="polite"
            >
              {saveLabel[saveState]}
            </span>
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
            <Button onClick={() => setAddYearOpen(true)} className="py-1.5">
              เพิ่มรอบปี
            </Button>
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

        <main className="min-h-0 flex-1 overflow-y-auto p-6">
          {loadError && (
            <div className="mb-4">
              <Badge tone="danger">{loadError}</Badge>
            </div>
          )}
          {!data && !loadError && <Spinner label="กำลังโหลดข้อมูล…" />}
          {data && route === 'dashboard' && <Dashboard records={records} year={year} onNavigate={setRoute} />}
          {data && route === 'businesses' && (
            <Businesses records={records} year={year} search={search} onSearchChange={setSearch} onChange={setRecords} />
          )}
          {data && route === 'tasks' && <Tasks year={year} businesses={records} />}
          {data && route === 'settings' && (
            <Settings
              data={data}
              user={user}
              theme={theme}
              onThemeChange={setTheme}
              onReplaceData={(next) => {
                update(() => next);
                setYear(next.availableYears[0] || '69');
              }}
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
