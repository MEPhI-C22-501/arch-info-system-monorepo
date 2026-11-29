import { Navigate, Route, Routes, createPath, parsePath, useLocation, useNavigate } from 'react-router-dom';
import { useCallback, useEffect, useState } from 'react';
import { auth, request } from './api';
import type { Status, Priority, User } from './api';
import { can, emptyContext, selectPerson } from './context';
import type { Context } from './context';
import { Icon } from './components/Icon';
import { Personalization } from './screens/Personalization';
import { readPreference, savePreference } from './preferences';
import { Backlog } from './screens/Backlog';
import { Board } from './screens/Board';
import { Iterations } from './screens/Iterations/Iterations';
import { Notifications } from './screens/Notifications';
import { Admin } from './screens/Admin';
import { ItemDialog } from './screens/ItemDialog/ItemDialog';

type Screen = 'backlog' | 'board' | 'iterations' | 'notifications' | 'admin';
const getError = (e: unknown): string => (e instanceof Error ? e.message : 'Неизвестная ошибка');

export function App() {
  const [ready, setReady] = useState(false);
  const [context, setContext] = useState<Context>(emptyContext);
  const location = useLocation();
  const navigate = useNavigate();
  const [compactViewport, setCompactViewport] = useState(() => window.matchMedia('(max-width: 1100px)').matches);
  useEffect(() => {
    const media = window.matchMedia('(max-width: 1100px)');
    const update = () => setCompactViewport(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  const [sidebarMode, setSidebarMode] = useState(() => readPreference('sidebar'));
  const collapsed = sidebarMode === 'collapsed' || (sidebarMode !== 'expanded' && compactViewport);
  const toggleSidebar = () => {
    const next = collapsed ? 'expanded' : 'collapsed';
    setSidebarMode(next);
    savePreference('sidebar', next);
  };
  const sidebarAction = collapsed ? 'Развернуть навигацию' : 'Свернуть навигацию';
  const params = new URLSearchParams(location.search);
  const personalizing = params.get('panel') === 'personalization';
  const showPersonalization = (show: boolean) => {
    if (show) params.set('panel', 'personalization');
    else params.delete('panel');
    void navigate({ pathname: location.pathname, search: params.toString() }, { state: location.state });
  };
  const parts = location.pathname.split('/');
  const selected = parts[1] === 'work-items' ? parts[2] || null : null;
  const workspaceUrl = selected ? location.state?.from || '/backlog' : createPath(location);
  const workspacePath = parsePath(workspaceUrl).pathname || '/backlog';
  const section = workspacePath.split('/')[1];
  const screen = (['board','iterations','notifications','admin'].includes(section) ? section : 'backlog') as Screen;
  const setScreen = (value: Screen) => { void navigate(`/${value}`); };
  const select = (id: string | null) => {
    if (id) void navigate(`/work-items/${id}`, { state: { from: workspaceUrl } });
    else void navigate(workspaceUrl);
  };
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState('');
  const refresh = useCallback(() => setRevision(value => value + 1), []);
  const reloadContext = useCallback(async () => {
    const [me, statuses, priorities, users, types] = await Promise.all([
      request<{ roles: string[]; userId: string; permissions: string[] }>('/me'), request<Status[]>('/statuses'),
      request<Priority[]>('/priorities'), request<User[]>('/users'), request<Context['types']>('/types'),
    ]);
    setContext({ ...me, statuses, priorities, users, types });
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        if (window.location.pathname === '/auth/callback') {
          await auth.signinRedirectCallback();
          void navigate(sessionStorage.getItem('returnTo') || '/backlog', {replace: true});
          sessionStorage.removeItem('returnTo');
        }
        const user = await auth.getUser();
        if (!user || user.expired) { sessionStorage.setItem('returnTo', window.location.pathname + window.location.search); await auth.signinRedirect(); return; }
        await reloadContext();
        if (!cancelled) setReady(true);
      } catch (e) { if (!cancelled) setError(getError(e)); }
    })();
    return () => { cancelled = true; };
  }, [reloadContext, navigate]);

  useEffect(() => auth.events.addUserLoaded(() => {
    void reloadContext().then(() => { setReady(true); setError(''); refresh(); }).catch(error => {
      setContext(emptyContext);
      setReady(false);
      setError(getError(error));
    });
  }), [reloadContext, refresh]);

  if (!ready) {
    return <main className="startup"><div className="spinner" /><h1>Task Tracker</h1><p>{error || 'Загрузка рабочего пространства…'}</p>
      {error && <button className="button primary" onClick={() => void auth.signinRedirect()}>Войти снова</button>}</main>;
  }

  if(location.pathname==='/') return <Navigate to="/backlog" replace />;

  const titles: Record<Screen, string> = { backlog: 'Бэклог', board: 'Канбан-доска', iterations: 'Итерации', notifications: 'Уведомления', admin: 'Администрирование' };
  const nav: Screen[] = ['backlog', 'board', 'iterations', 'notifications', 'admin'];
  const visible = (key: Screen) => key === 'admin'
    ? ['access.admin', 'status.admin', 'priority.admin', 'type.admin', 'directory.admin'].some(permission => can(context, permission))
    : key === 'iterations' ? can(context, 'iteration.read')
    : key === 'notifications' ? can(context, 'notifications.read')
    : can(context, 'item.read');

  const itemOpen = Boolean(selected && !personalizing);
  return <div className="app-shell" data-sidebar={collapsed ? 'collapsed' : 'expanded'}>
    <a className="skip-link" href="#workspace" inert={itemOpen}>К содержимому</a>
    <aside className="sidebar-frame" inert={itemOpen}>
      <div className="sidebar">
        <div className="sidebar-head">
          <div className="brand"><span className="brand-icon"><Icon name="workspace" /></span><strong>Task Tracker</strong></div>
        </div>
        <nav id="app-navigation" aria-label="Основная навигация">{nav.filter(visible).map(key =>
          <button key={key} data-section={key} className={`nav-link ${!personalizing && screen === key ? 'active' : ''}`}
            aria-label={titles[key]} aria-current={!personalizing && screen === key ? 'page' : undefined} title={titles[key]}
            onClick={() => personalizing && key === screen ? showPersonalization(false) : setScreen(key)}>
            <Icon name={key} /><span className="nav-label">{titles[key]}</span>
          </button>)}
          <button type="button" className={`nav-link ${personalizing ? 'active' : ''}`}
            aria-current={personalizing ? 'page' : undefined} aria-label="Персонализация" title="Персонализация"
            onClick={() => { if (!personalizing) showPersonalization(true); }}>
            <Icon name="appearance" /><span className="nav-label">Персонализация</span>
          </button>
        </nav>
        <div className="sidebar-footer">
          <div className="avatar" aria-hidden="true">{selectPerson(context.users, context.userId).charAt(0)}</div>
          <div className="user-info"><strong>{selectPerson(context.users, context.userId)}</strong><small>{context.roles.join(', ')}</small></div>
          <button className="sign-out" aria-label="Выйти" title="Выйти" onClick={() => void auth.signoutRedirect()}><Icon name="logout" /></button>
        </div>
      </div>
      <button type="button" className="rail-toggle" aria-label={sidebarAction} title={sidebarAction}
        aria-expanded={!collapsed} aria-controls="app-navigation" onClick={toggleSidebar}><Icon name="chevron" /></button>
    </aside>
    <main className="main" id="workspace" tabIndex={-1} inert={itemOpen}>
      {personalizing && <Personalization />}
      <div hidden={personalizing}>
        <Routes location={workspaceUrl}>
          <Route path="board/*" element={<Board context={context} revision={revision} open={select} refresh={refresh} />} />
          <Route path="iterations/*" element={<Iterations key={workspacePath} context={context} revision={revision} open={select} refresh={refresh} />} />
          <Route path="notifications/*" element={<Notifications open={select} revision={revision} refresh={refresh} />} />
          <Route path="admin/*" element={<Admin context={context} refreshAll={() => { void reloadContext(); refresh(); }} />} />
          <Route path="*" element={<Backlog context={context} revision={revision} open={select} refresh={refresh} />} />
        </Routes>
      </div>
    </main>
    {selected && !personalizing && <ItemDialog key={selected} id={selected} context={context} close={() => select(null)} open={select} refresh={refresh} />}
  </div>;
}
