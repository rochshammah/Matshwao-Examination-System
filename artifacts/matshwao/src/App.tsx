import { useEffect, useRef, useState, createContext, useContext, type ReactNode, type FormEvent } from 'react';
import { ClerkProvider, SignIn, SignUp, useAuth, useClerk } from '@clerk/react';
import { publishableKeyFromHost } from '@clerk/react/internal';
import { shadcn } from '@clerk/themes';
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import {
  useClaimInitialAdmin, useGetCurrentUser, useGetDashboardSummary, useGetDashboardActivity,
  useGetSchools, useCreateSchool, useUpdateSchoolStatus, useInviteSchoolMember, useGetUsers,
  useUpdateUserStatus, useUpdateSchoolMemberStatus, useGetNotifications, useMarkNotificationRead, useHealthCheck,
  getGetCurrentUserQueryKey, getGetDashboardSummaryQueryKey, getGetDashboardActivityQueryKey,
  getGetSchoolsQueryKey, getGetUsersQueryKey, getGetNotificationsQueryKey, getHealthCheckQueryKey,
} from '@workspace/api-client-react';
import type { CurrentUser, School, SchoolInput } from '@workspace/api-client-react';
import {
  Activity, ArrowRight, Bell, BookOpenCheck, Check, ChevronDown,
  ChevronRight, CircleHelp, Clock3, DoorOpen, Eye, Filter, GraduationCap,
  LayoutDashboard, LoaderCircle, LockKeyhole, Mail, Menu, Moon, Plus, Search, School as SchoolIcon,
  ShieldCheck, Sun, Users, X, UserRoundPlus, Building2, RefreshCw, CalendarClock, BarChart3,
} from 'lucide-react';
import { Link, Redirect, Route, Switch, Router as WouterRouter, useLocation } from 'wouter';
import AcademicSetupPage from './pages/AcademicSetupPage';
import StudentsPage from './pages/StudentsPage';
import PromotionsPage from './pages/PromotionsPage';
import ExaminationsPage from './pages/ExaminationsPage';
import MarksEntryPage from './pages/MarksEntryPage';
import AnalysisPage from './pages/AnalysisPage';
import ExaminationComparisonPage from './pages/ExaminationComparisonPage';

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 20_000, retry: 1, refetchOnWindowFocus: false } },
});
const clerkPubKey = publishableKeyFromHost(window.location.hostname, import.meta.env.VITE_CLERK_PUBLISHABLE_KEY);
const clerkProxyUrl = import.meta.env.VITE_CLERK_PROXY_URL;
const basePath = import.meta.env.BASE_URL.replace(/\/$/, '');
function stripBase(path: string) {
  return basePath && path.startsWith(basePath) ? path.slice(basePath.length) || '/' : path;
}
if (!clerkPubKey) throw new Error('Missing VITE_CLERK_PUBLISHABLE_KEY in .env file');

const clerkAppearance = {
  theme: shadcn,
  cssLayerName: 'clerk',
  options: {
    logoPlacement: 'inside' as const,
    logoLinkUrl: basePath || '/',
    logoImageUrl: `${window.location.origin}${basePath}/logo.svg`,
  },
  variables: {
    colorPrimary: '#245f50', colorForeground: '#28333a', colorMutedForeground: '#68737a',
    colorDanger: '#b6403b', colorBackground: '#ffffff', colorInput: '#fbfaf7',
    colorInputForeground: '#28333a', colorNeutral: '#28333a', fontFamily: 'DM Sans, sans-serif',
    borderRadius: '0.8rem',
  },
  elements: {
    rootBox: 'w-full flex justify-center',
    cardBox: 'bg-white dark:bg-[#202833] rounded-2xl w-[440px] max-w-full overflow-hidden border border-[#e8e5dc] dark:border-[#35404b]',
    card: '!shadow-none !border-0 !bg-transparent !rounded-none',
    footer: '!shadow-none !border-0 !bg-transparent !rounded-none',
    headerTitle: 'text-[#28333a] dark:text-[#f1eee7] font-semibold tracking-tight',
    headerSubtitle: 'text-[#68737a] dark:text-[#adb5bb]',
    socialButtonsBlockButtonText: 'text-[#28333a] dark:text-[#f1eee7] font-medium',
    formFieldLabel: 'text-[#354249] dark:text-[#d7d9d7] font-medium',
    footerActionLink: 'text-[#245f50] dark:text-[#91c9b5] font-semibold',
    footerActionText: 'text-[#68737a] dark:text-[#adb5bb]',
    dividerText: 'text-[#68737a] dark:text-[#adb5bb]',
    identityPreviewEditButton: 'text-[#245f50] dark:text-[#91c9b5]',
    formFieldSuccessText: 'text-[#245f50] dark:text-[#91c9b5]',
    alertText: 'text-[#8e3732] dark:text-[#f2a9a3]',
    logoBox: 'mb-2',
    logoImage: 'h-9 w-auto',
    socialButtonsBlockButton: 'border-[#e5e2d9] dark:border-[#39434c] bg-[#fff] dark:bg-[#252e38] rounded-xl',
    formButtonPrimary: 'bg-[#245f50] hover:bg-[#1b4c40] text-white rounded-xl shadow-none',
    formFieldInput: 'bg-[#fbfaf7] dark:bg-[#171e26] border-[#e3e0d8] dark:border-[#39434c] text-[#28333a] dark:text-[#f1eee7] rounded-xl',
    footerAction: 'border-t border-[#ebe8e0] dark:border-[#38414b]',
    dividerLine: 'bg-[#e5e2d9] dark:bg-[#39434c]',
    alert: 'border-[#ead4d0] dark:border-[#633d3b] rounded-xl',
    otpCodeFieldInput: 'rounded-lg border-[#e3e0d8] dark:border-[#39434c]',
    formFieldRow: 'gap-1.5',
    main: 'gap-4',
  },
};

const CurrentUserContext = createContext<CurrentUser | null>(null);
function useCurrentUser() {
  const current = useContext(CurrentUserContext);
  if (!current) throw new Error('Current user context is not available');
  return current;
}
function ThemeProvider({ children }: { children: ReactNode }) {
  const [dark, setDark] = useState(false);
  useEffect(() => {
    const saved = localStorage.getItem('matshwao-theme');
    setDark(saved === 'dark');
  }, []);
  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    localStorage.setItem('matshwao-theme', dark ? 'dark' : 'light');
  }, [dark]);
  return <ThemeContext.Provider value={{ dark, toggle: () => setDark((value) => !value) }}>{children}</ThemeContext.Provider>;
}
const ThemeContext = createContext({ dark: false, toggle: () => {} });
function useTheme() { return useContext(ThemeContext); }

function ClerkQueryClientCacheInvalidator() {
  const { addListener } = useClerk();
  const cache = useQueryClient();
  const previous = useRef<string | null | undefined>(undefined);
  useEffect(() => addListener(({ user }) => {
    const userId = user?.id ?? null;
    if (previous.current !== undefined && previous.current !== userId) cache.clear();
    previous.current = userId;
  }), [addListener, cache]);
  return null;
}
function SignInPage() {
  return <div className="auth-screen"><div className="auth-aside"><Brand /><div><span className="eyebrow">MATSHWAO · SCHOOL WORKSPACE</span><h1>Every record,<br />in its right place.</h1><p>A secure workspace for the people who guide learning across Botswana.</p><div className="auth-trust"><ShieldCheck size={18} /> School-scoped by design</div></div><div className="auth-footer">Diphetogo Primary School · Gaborone</div></div><div className="auth-form-wrap"><SignIn routing="path" path={`${basePath}/sign-in`} signUpUrl={`${basePath}/sign-up`} /></div></div>;
}
function SignUpPage() {
  return <div className="auth-screen"><div className="auth-aside"><Brand /><div><span className="eyebrow">A CLEARER WAY TO WORK</span><h1>Made for the work<br />that matters.</h1><p>Join your school team in one dependable place for examination operations.</p><div className="auth-trust"><LockKeyhole size={18} /> Access is managed by your school</div></div><div className="auth-footer">Matshwao · School assessment workspace</div></div><div className="auth-form-wrap"><SignUp routing="path" path={`${basePath}/sign-up`} signInUrl={`${basePath}/sign-in`} /></div></div>;
}
function LogoutButton() {
  const { signOut } = useClerk();
  return <button className="signout" type="button" data-testid="button-sign-out" onClick={() => signOut({ redirectUrl: basePath || '/' })}><DoorOpen size={16} /><span>Sign out</span></button>;
}

function Brand({ compact = false }: { compact?: boolean }) {
  return <Link href="/" className={`brand ${compact ? 'brand-compact' : ''}`} data-testid="link-brand"><img src={`${basePath}/logo.svg`} alt="" /><span><strong>matshwao</strong><small>EXAMINATION WORKSPACE</small></span></Link>;
}
function HomeRedirect() {
  const { isLoaded, isSignedIn } = useAuth();
  if (!isLoaded) return <PageLoader />;
  return isSignedIn ? <Redirect to="/dashboard" /> : <Landing />;
}
function Landing() {
  const { dark, toggle } = useTheme();
  return <main className="landing">
    <header className="landing-nav"><Brand /><nav><a href="#approach" data-testid="link-approach">Our approach</a><a href="#schools" data-testid="link-schools">For schools</a><button className="landing-theme" type="button" aria-label={dark ? 'Switch to light theme' : 'Switch to dark theme'} onClick={toggle} data-testid="button-theme-toggle">{dark ? <Sun size={16} /> : <Moon size={16} />}</button><Link href="/sign-in" className="nav-signin" data-testid="link-sign-in">Sign in <ArrowRight size={15} /></Link></nav></header>
    <section className="landing-hero">
      <div className="hero-copy page-in"><span className="eyebrow"><span className="live-dot" /> BUILT FOR BOTSWANA SCHOOLS</span><h1>Clarity for the work<br />behind <em>every result.</em></h1><p>Matshwao gives school teams a secure, considered place to manage examination operations—together.</p><div className="hero-actions"><Link href="/sign-up" className="button-primary" data-testid="link-get-started">Get started <ArrowRight size={17} /></Link><a href="#approach" className="text-link" data-testid="link-learn-more">See how it works <ChevronRight size={16} /></a></div><div className="hero-assurance"><ShieldCheck size={17} /><span>Private to your school. Built for dependable records.</span></div></div>
      <div className="hero-art" aria-label="Illustration of a school workspace"><div className="art-paper"><div className="paper-top"><div className="paper-logo">M</div><div><b>DIPHETOGO PRIMARY</b><small>ASSESSMENT OFFICE</small></div><div className="paper-menu"><i /><i /><i /></div></div><div className="paper-heading">Workspace overview <span>SCHOOL-SCOPED ACCESS</span></div><div className="paper-bars"><div><span>School boundaries</span><b>Isolated</b></div><div><span>Assigned roles</span><b>Scoped</b></div><div><span>Change history</span><b>Audited</b></div></div><div className="paper-line" /><div className="paper-bottom"><span>Workspace status</span><strong><i /> Secure & ready</strong></div></div><div className="art-stamp"><ShieldCheck size={18} /><span>One school.<br /><b>One clear view.</b></span></div><div className="art-orbit orbit-one" /><div className="art-orbit orbit-two" /><div className="hero-coordinate">24°39′S&nbsp; 25°54′E</div></div>
    </section>
    <section className="landing-note" id="approach"><div className="note-index">01 / OUR APPROACH</div><div className="note-content"><h2>Assessment records deserve<br />a calmer place to live.</h2><p>When important work is spread across inboxes and paper, it becomes harder to see what needs attention. Matshwao brings the right people and the right information together, without making the work feel heavier.</p></div><div className="note-mark"><BookOpenCheck size={32} /><span>Made for<br />school teams</span></div></section>
    <section className="landing-pillars" id="schools"><div className="pillar-lead"><span className="eyebrow">A WORKSPACE, NOT ANOTHER INBOX</span><h2>Grounded in the<br />way schools work.</h2><p>Simple foundations for the people trusted with assessment records.</p></div><article className="pillar"><span className="pillar-number">01</span><div className="pillar-icon"><LockKeyhole size={19} /></div><h3>Clear boundaries</h3><p>Each school has its own secure workspace. Access follows the responsibilities assigned by school leadership.</p></article><article className="pillar"><span className="pillar-number">02</span><div className="pillar-icon"><Eye size={19} /></div><h3>Shared visibility</h3><p>Leaders can see what is happening across their school, while teams stay focused on their own work.</p></article><article className="pillar"><span className="pillar-number">03</span><div className="pillar-icon"><Activity size={19} /></div><h3>A reliable trail</h3><p>Important changes are easier to follow with a clear activity history and personal notifications.</p></article></section>
    <section className="landing-callout"><div className="callout-line" /><div><span className="eyebrow">START WITH YOUR SCHOOL</span><h2>Good records begin<br />with a clear workspace.</h2><p>Sign in to continue, or request access through your school administrator.</p></div><Link className="button-light" href="/sign-in" data-testid="link-workspace-signin">Open your workspace <ArrowRight size={17} /></Link><div className="callout-emblem"><GraduationCap size={80} strokeWidth={1} /></div></section>
    <footer className="landing-footer"><Brand compact /><span>© 2026 Matshwao · Botswana</span><span>Secure school operations</span></footer>
  </main>;
}

function Protected({ children }: { children: ReactNode }) {
  const { isLoaded, isSignedIn } = useAuth();
  if (!isLoaded) return <PageLoader />;
  if (!isSignedIn) return <Redirect to="/" />;
  return <CurrentUserProvider><AppShell>{children}</AppShell></CurrentUserProvider>;
}
function CurrentUserProvider({ children }: { children: ReactNode }) {
  const userQuery = useGetCurrentUser({ query: { queryKey: getGetCurrentUserQueryKey() } });
  if (userQuery.isLoading) return <PageLoader />;
  if (userQuery.isError || !userQuery.data) return <main className="full-state"><StateBlock icon={<LockKeyhole />} title="We could not load your workspace" body="Your session may have expired, or your account may not yet have access. Try again in a moment." action={<button className="button-primary" onClick={() => userQuery.refetch()} data-testid="button-retry-user">Try again <RefreshCw size={15} /></button>} /></main>;
  return <CurrentUserContext.Provider value={userQuery.data}>{children}</CurrentUserContext.Provider>;
}
function AppShell({ children }: { children: ReactNode }) {
  const current = useCurrentUser();
  const [, setLocation] = useLocation();
  const { dark, toggle } = useTheme();
  const health = useHealthCheck({ query: { queryKey: getHealthCheckQueryKey(), refetchInterval: 60_000 } });
  const [mobileMenu, setMobileMenu] = useState(false);
  const links = [
    { path: '/dashboard', title: 'Overview', icon: LayoutDashboard, show: true },
    { path: '/schools', title: 'Schools', icon: SchoolIcon, show: current.platformRole === 'platform_admin' },
    { path: '/academic', title: 'Academic setup', icon: GraduationCap, show: current.platformRole === 'platform_admin' || current.memberships.some((membership) => membership.role === 'super_teacher') },
    { path: '/students', title: 'Students', icon: Users, show: true },
    { path: '/promotions', title: 'Progression', icon: GraduationCap, show: current.platformRole === 'platform_admin' || current.memberships.some((membership) => membership.role === 'super_teacher') },
    { path: '/examinations', title: 'Examinations', icon: CalendarClock, show: true },
    { path: '/analysis', title: 'Analysis', icon: BarChart3, show: true },
    { path: '/users', title: 'People', icon: Users, show: true },
    { path: '/activity', title: 'Activity', icon: Activity, show: true },
    { path: '/notifications', title: 'Notifications', icon: Bell, show: true },
  ].filter((item) => item.show);
  const [location] = useLocation();
  const initial = current.fullName.trim().split(/\s+/).map((part) => part[0]).slice(0, 2).join('').toUpperCase();
  return <div className="app-frame">
    <aside className="sidebar">
      <Brand />
      <div className="workspace-switcher"><span className="school-mark"><Building2 size={17} /></span><span className="switcher-copy"><small>WORKSPACE</small><b>{current.platformRole === 'platform_admin' ? 'Platform administration' : current.memberships[0]?.schoolName ?? 'School workspace'}</b></span><ChevronDown size={14} /></div>
      <div className="nav-caption">WORKSPACE</div>
      <nav className="side-nav">{links.map((item) => <Link key={item.path} href={item.path} className={`side-link ${location === item.path || (item.path === '/students' && location.startsWith('/students/')) || (item.path === '/examinations' && location.startsWith('/examinations/')) || (item.path === '/analysis' && location.startsWith('/analysis/')) ? 'active' : ''}`} data-testid={`nav-${item.path.slice(1)}`} onClick={() => setMobileMenu(false)}><item.icon size={17} strokeWidth={1.8} /><span>{item.title}</span>{item.path === '/notifications' && <NotificationCount />}</Link>)}</nav>
      <div className="sidebar-bottom"><div className="secure-note"><span className={`health-mark ${health.data?.status === 'ok' ? 'healthy' : ''}`} /><div><b>{health.isError ? 'Connection unavailable' : 'Secure workspace'}</b><small>{health.data?.status === 'ok' ? 'All systems operational' : 'Protected access'}</small></div><ShieldCheck size={16} /></div><div className="profile-row"><div className="avatar">{initial}</div><div className="profile-copy"><b>{current.fullName || current.email}</b><small>{roleLabel(current)}</small></div><LogoutButton /></div></div>
    </aside>
    <div className="mobile-header"><button className="icon-button" onClick={() => setMobileMenu(!mobileMenu)} aria-label="Toggle navigation" data-testid="button-mobile-menu">{mobileMenu ? <X size={19} /> : <Menu size={19} />}</button><Brand compact /><div className="mobile-header-actions"><ThemeToggle dark={dark} toggle={toggle} /><Link href="/notifications" className="icon-button" aria-label="Notifications" data-testid="link-mobile-notifications"><Bell size={17} /></Link></div></div>
    {mobileMenu && <div className="mobile-nav">{links.map((item) => <Link key={item.path} href={item.path} className={`side-link ${location === item.path || (item.path === '/students' && location.startsWith('/students/')) || (item.path === '/examinations' && location.startsWith('/examinations/')) || (item.path === '/analysis' && location.startsWith('/analysis/')) ? 'active' : ''}`} data-testid={`mobile-nav-${item.path.slice(1)}`} onClick={() => setMobileMenu(false)}><item.icon size={17} /><span>{item.title}</span></Link>)}<LogoutButton /></div>}
    <main className="main-panel">
      <header className="topbar"><div className="breadcrumbs"><span>Matshwao</span><ChevronRight size={14} /><span>{links.find((item) => item.path === location)?.title ?? 'Workspace'}</span></div><div className="topbar-actions"><span className="school-context"><i /> {current.memberships[0]?.schoolName ?? 'Platform view'}</span><ThemeToggle dark={dark} toggle={toggle} /><Link href="/notifications" className="header-notifications" aria-label="Notifications" data-testid="link-notifications"><Bell size={18} /><NotificationCount /></Link><div className="top-avatar" title={current.fullName}>{initial}</div></div></header>
      <div className="page-content page-in">{children}</div>
      <footer className="app-footer"><span>Matshwao · Botswana</span><span>Assessment operations, kept clear.</span></footer>
    </main>
  </div>;
}
function NotificationCount() {
  const notifications = useGetNotifications(undefined, { query: { queryKey: getGetNotificationsQueryKey(), staleTime: 60_000 } });
  const count = notifications.data?.filter((notice) => !notice.readAt).length ?? 0;
  return count > 0 ? <span className="count-badge" data-testid="text-unread-count">{count > 9 ? '9+' : count}</span> : null;
}
function ThemeToggle({ dark, toggle }: { dark: boolean; toggle: () => void }) {
  return <button className="icon-button theme-toggle" type="button" aria-label={dark ? 'Switch to light theme' : 'Switch to dark theme'} onClick={toggle} data-testid="button-theme-toggle">{dark ? <Sun size={17} /> : <Moon size={17} />}</button>;
}
function roleLabel(user: CurrentUser) {
  if (user.platformRole === 'platform_admin') return 'Platform administrator';
  const role = user.memberships[0]?.role;
  if (role === 'super_teacher') return 'School administrator';
  if (role === 'hod') return 'Head of department';
  return role === 'teacher' ? 'Teacher' : 'School team member';
}
function PageLoader() {
  return <div className="loading-screen"><Brand compact /><div className="loading-card"><div className="skeleton" /><div className="skeleton" /><div className="skeleton" /></div><span>Preparing your workspace</span></div>;
}
function StateBlock({ icon, title, body, action }: { icon: ReactNode; title: string; body: string; action?: ReactNode }) {
  return <div className="state-block"><div className="state-icon">{icon}</div><h3>{title}</h3><p>{body}</p>{action}</div>;
}
function PageHeading({ eyebrow, title, subtitle, action }: { eyebrow: string; title: string; subtitle: string; action?: ReactNode }) {
  return <div className="page-heading"><div><div className="eyebrow">{eyebrow}</div><h1>{title}</h1><p>{subtitle}</p></div>{action && <div className="heading-action">{action}</div>}</div>;
}
function ErrorNotice({ retry }: { retry: () => void }) {
  return <div className="error-notice" role="alert"><span>We could not load this information.</span><button onClick={retry} data-testid="button-retry"><RefreshCw size={14} /> Try again</button></div>;
}
function SuccessNotice({ message, onDismiss }: { message: string; onDismiss: () => void }) {
  return <div className="success-notice" role="status" data-testid="status-success"><Check size={15} /><span>{message}</span><button onClick={onDismiss} aria-label="Dismiss confirmation" data-testid="button-dismiss-success"><X size={14} /></button></div>;
}
function EmptyState({ icon, title, body, action }: { icon: ReactNode; title: string; body: string; action?: ReactNode }) {
  return <div className="empty-state"><div className="empty-icon">{icon}</div><h3>{title}</h3><p>{body}</p>{action}</div>;
}
function timeAgo(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Recently';
  const hours = Math.max(0, Math.floor((Date.now() - date.getTime()) / 3_600_000));
  if (hours < 1) return 'Just now';
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return days < 7 ? `${days}d ago` : date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}
function readableAction(value: string) {
  return value.replace(/[_-]/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function DashboardPage() {
  const current = useCurrentUser();
  const cache = useQueryClient();
  const summary = useGetDashboardSummary({ query: { queryKey: getGetDashboardSummaryQueryKey() } });
  const activity = useGetDashboardActivity({ limit: 8 }, { query: { queryKey: getGetDashboardActivityQueryKey({ limit: 8 }) } });
  const claim = useClaimInitialAdmin({ mutation: { onSuccess: () => {
    cache.invalidateQueries({ queryKey: getGetCurrentUserQueryKey() });
    cache.invalidateQueries({ queryKey: getGetDashboardSummaryQueryKey() });
  } } });
  const isAdmin = current.platformRole === 'platform_admin';
  const schoolName = current.memberships[0]?.schoolName ?? 'your school';
  return <div>
    <PageHeading eyebrow={isAdmin ? 'PLATFORM OVERVIEW' : 'SCHOOL OVERVIEW'} title={`Good to have you, ${firstName(current.fullName)}.`} subtitle={isAdmin ? 'A considered view of the schools and people in Matshwao.' : `A clear view of what is happening across ${schoolName}.`} action={<span className="today-label"><span className="live-dot" /> WORKSPACE ACTIVE</span>} />
    {summary.isLoading ? <div className="metrics-grid">{[0, 1, 2, 3].map((i) => <div className="metric-card" key={i}><div className="skeleton skel-label" /><div className="skeleton skel-number" /><div className="skeleton skel-caption" /></div>)}</div> : summary.isError || !summary.data ? <ErrorNotice retry={() => summary.refetch()} /> : <>
      <div className="overview-banner"><div className="banner-mark"><BookOpenCheck size={22} /></div><div><span className="eyebrow">YOUR WORKSPACE</span><h2>{isAdmin ? 'School operations, in view.' : `${schoolName} is in good hands.`}</h2><p>{isAdmin ? 'Your platform-wide access is active. School data remains scoped to each workspace.' : 'Your access is tied to your school. Records stay visible only to permitted team members.'}</p></div><span className="banner-badge"><ShieldCheck size={15} /> Protected</span></div>
      <div className="metrics-grid" data-testid="dashboard-summary">
        <MetricCard label={isAdmin ? 'Schools' : 'School members'} value={isAdmin ? summary.data.schoolCount : summary.data.userCount} foot={isAdmin ? `${summary.data.activeSchoolCount} active workspaces` : 'Within your school scope'} icon={<SchoolIcon size={18} />} color="sage" />
        <MetricCard label={isAdmin ? 'Active schools' : 'Your role'} value={isAdmin ? summary.data.activeSchoolCount : current.memberships[0] ? roleLabel(current) : 'Platform admin'} foot={isAdmin ? 'Ready for school teams' : 'Verified by Matshwao'} icon={<ShieldCheck size={18} />} color="sand" />
        <MetricCard label="Pending accounts" value={summary.data.pendingAccountCount} foot="Awaiting account activation" icon={<Clock3 size={18} />} color="gold" />
        <MetricCard label="Unread notices" value={summary.data.unreadNotificationCount} foot="Updates for your account" icon={<Bell size={18} />} color="rose" />
      </div>
    </>}
    <div className="dashboard-grid"><section className="surface activity-panel"><div className="section-head"><div><span className="eyebrow">RECENT CHANGES</span><h2>Activity</h2></div><Link href="/activity" className="quiet-link" data-testid="link-all-activity">View all <ArrowRight size={15} /></Link></div>
      {activity.isLoading ? <div className="activity-skeleton">{[0, 1, 2, 3].map((i) => <div className="skeleton" key={i} />)}</div> : activity.isError ? <ErrorNotice retry={() => activity.refetch()} /> : !activity.data?.length ? <EmptyState icon={<Activity size={21} />} title="Nothing to report yet" body="Changes made in your workspace will appear here." /> : <ActivityList items={activity.data} />}
    </section><aside className="right-rail"><section className="surface readiness-card"><div className="rail-icon"><ShieldCheck size={19} /></div><span className="eyebrow">ACCESS & PRIVACY</span><h3>Your workspace is scoped.</h3><p>{isAdmin ? 'Platform administration is separate from school-level access.' : 'Only your school team can access its workspace and records.'}</p><div className="ready-rule" /><div className="ready-row"><span>Account status</span><strong className={`status status-${current.status}`}>{readableAction(current.status)}</strong></div><div className="ready-row"><span>Workspace health</span><strong><i className="health-mark healthy" /> Operational</strong></div></section>
      {isAdmin ? <Link href="/schools" className="quick-card" data-testid="card-manage-schools"><span className="quick-icon"><Building2 size={18} /></span><span><b>Manage schools</b><small>View school workspaces</small></span><ArrowRight size={16} /></Link> : <Link href="/users" className="quick-card" data-testid="card-manage-people"><span className="quick-icon"><UserRoundPlus size={18} /></span><span><b>Manage people</b><small>See your school team</small></span><ArrowRight size={16} /></Link>}
    </aside></div>
    {!isAdmin && !current.platformRole && current.memberships.length === 0 && <div className="claim-card"><div><b>Are you setting up Matshwao?</b><p>Claim the first platform administrator account if your account has been configured for initial setup.</p></div><button className="button-secondary" disabled={claim.isPending} onClick={() => claim.mutate()} data-testid="button-claim-admin">{claim.isPending ? 'Checking access…' : 'Check administrator access'} <ArrowRight size={15} /></button>{claim.isError && <span className="inline-error">This account is not eligible to claim platform administration.</span>}</div>}
  </div>;
}
function firstName(name: string) { return name.trim().split(/\s+/)[0] || 'there'; }
function MetricCard({ label, value, foot, icon, color }: { label: string; value: string | number; foot: string; icon: ReactNode; color: string }) {
  return <article className="metric-card"><div className="metric-top"><span>{label}</span><span className={`metric-icon ${color}`}>{icon}</span></div><strong data-testid={`metric-${label.toLowerCase().replace(/\s/g, '-')}`}>{value}</strong><small>{foot}</small></article>;
}
function ActivityList({ items }: { items: Array<{ id: string; action: string; targetType: string; targetName: string | null; actorName: string | null; schoolName: string | null; createdAt: string }> }) {
  return <div className="activity-list">{items.map((item) => <article className="activity-row" key={item.id} data-testid={`activity-item-${item.id}`}><span className="activity-node"><span /></span><div className="activity-copy"><b>{readableAction(item.action)}</b><p>{item.actorName || 'A team member'} {item.targetName ? <><span>·</span> {item.targetName}</> : item.targetType ? <><span>·</span> {readableAction(item.targetType)}</> : null}</p>{item.schoolName && <small>{item.schoolName}</small>}</div><time>{timeAgo(item.createdAt)}</time></article>)}</div>;
}

function SchoolsPage() {
  const current = useCurrentUser();
  const cache = useQueryClient();
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState(false);
  const [success, setSuccess] = useState('');
  const schools = useGetSchools({ search: search || undefined }, { query: { queryKey: getGetSchoolsQueryKey({ search: search || undefined }) } });
  const createSchool = useCreateSchool({ mutation: { onSuccess: (school) => {
    cache.invalidateQueries({ queryKey: getGetSchoolsQueryKey() });
    cache.invalidateQueries({ queryKey: getGetDashboardSummaryQueryKey() });
    cache.invalidateQueries({ queryKey: getGetDashboardActivityQueryKey() });
    setSuccess(`${school.name} workspace created.`);
    setOpen(false);
  } } });
  const updateStatus = useUpdateSchoolStatus({ mutation: { onSuccess: (school) => {
    cache.invalidateQueries({ queryKey: getGetSchoolsQueryKey() });
    cache.invalidateQueries({ queryKey: getGetDashboardSummaryQueryKey() });
    cache.invalidateQueries({ queryKey: getGetDashboardActivityQueryKey() });
    setSuccess(`${school.name} is now ${school.status}.`);
  } } });
  if (current.platformRole !== 'platform_admin') return <PageHeading eyebrow="SCHOOL WORKSPACES" title="Schools" subtitle="School directory access is managed by the platform administrator." />;
  return <div><PageHeading eyebrow="PLATFORM ADMINISTRATION" title="Schools" subtitle="Create and maintain the school workspaces connected to Matshwao." action={<button className="button-primary" onClick={() => setOpen(true)} data-testid="button-create-school"><Plus size={17} /> Add school</button>} />
    {success && <SuccessNotice message={success} onDismiss={() => setSuccess('')} />}
    <div className="list-toolbar"><div className="search-field"><Search size={16} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Find a school…" aria-label="Search schools" data-testid="input-search-schools" /><kbd>⌘ K</kbd></div><div className="toolbar-label"><span className="live-dot" /> {schools.data?.length ?? '—'} workspaces</div></div>
    {schools.isLoading ? <TableSkeleton rows={4} /> : schools.isError ? <ErrorNotice retry={() => schools.refetch()} /> : !schools.data?.length ? <EmptyState icon={<SchoolIcon size={22} />} title={search ? 'No matching schools' : 'No schools yet'} body={search ? 'Try a different school name.' : 'Create the first school workspace to begin.'} action={!search ? <button className="button-primary" onClick={() => setOpen(true)} data-testid="button-add-first-school"><Plus size={16} /> Add a school</button> : undefined} /> : <div className="table-wrap"><table className="data-table"><thead><tr><th>School</th><th>Status</th><th>Members</th><th>Timezone</th><th>Created</th><th /></tr></thead><tbody>{schools.data.map((school) => <SchoolRow key={school.id} school={school} pending={updateStatus.isPending} onStatus={() => updateStatus.mutate({ schoolId: school.id, data: { status: school.status === 'active' ? 'suspended' : 'active' } })} />)}</tbody></table></div>}
    {open && <SchoolDialog pending={createSchool.isPending} error={createSchool.isError} onClose={() => setOpen(false)} onSubmit={(data) => createSchool.mutate({ data })} />}
  </div>;
}
function SchoolRow({ school, pending, onStatus }: { school: School; pending: boolean; onStatus: () => void }) {
  return <tr data-testid={`row-school-${school.id}`}><td><div className="school-cell"><div className="table-mark"><SchoolIcon size={17} /></div><span><b>{school.name}</b><small>/{school.slug}</small></span></div></td><td><span className={`status status-${school.status}`}>{school.status === 'active' && <i />} {readableAction(school.status)}</span></td><td>{school.memberCount} <span className="table-muted">{school.memberCount === 1 ? 'member' : 'members'}</span></td><td>{school.timezone}</td><td>{new Date(school.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</td><td><button className={`table-action ${school.status === 'active' ? 'danger-action' : ''}`} disabled={pending} onClick={onStatus} data-testid={`button-school-status-${school.id}`}>{school.status === 'active' ? 'Suspend' : 'Reactivate'}</button></td></tr>;
}
function SchoolDialog({ pending, error, onClose, onSubmit }: { pending: boolean; error: boolean; onClose: () => void; onSubmit: (data: SchoolInput) => void }) {
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugEdited, setSlugEdited] = useState(false);
  const [timezone, setTimezone] = useState('Africa/Gaborone');
  function submit(event: FormEvent) {
    event.preventDefault();
    onSubmit({ name: name.trim(), slug: slug.trim().toLowerCase(), timezone });
  }
  function nameChange(value: string) {
    setName(value);
    if (!slugEdited) setSlug(value.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, ''));
  }
  return <Modal title="Add a school" subtitle="Create a separate, school-scoped workspace." onClose={onClose}><form onSubmit={submit} className="form-stack"><label>School name<input required minLength={2} maxLength={160} value={name} onChange={(e) => nameChange(e.target.value)} placeholder="e.g. Diphetogo Primary School" data-testid="input-school-name" /></label><label>Workspace address<div className="slug-input"><span>matshwao.app/</span><input required pattern="[a-z0-9]+(?:-[a-z0-9]+)*" minLength={2} maxLength={80} value={slug} onChange={(e) => { setSlugEdited(true); setSlug(e.target.value); }} data-testid="input-school-slug" /></div></label><label>Timezone<select value={timezone} onChange={(e) => setTimezone(e.target.value)} data-testid="select-school-timezone"><option value="Africa/Gaborone">Africa / Gaborone</option><option value="UTC">UTC</option></select></label>{error && <div className="form-error">The school could not be created. Check the workspace address and try again.</div>}<div className="modal-actions"><button type="button" className="button-secondary" onClick={onClose} data-testid="button-cancel-school">Cancel</button><button className="button-primary" disabled={pending} type="submit" data-testid="button-submit-school">{pending ? 'Creating…' : 'Create workspace'} {pending ? <LoaderCircle size={15} className="spin" /> : <ArrowRight size={15} />}</button></div></form></Modal>;
}
function Modal({ title, subtitle, children, onClose }: { title: string; subtitle: string; children: ReactNode; onClose: () => void }) {
  useEffect(() => {
    function onKey(event: KeyboardEvent) { if (event.key === 'Escape') onClose(); }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}><section className="modal-card" role="dialog" aria-modal="true" aria-labelledby="modal-title"><div className="modal-top"><div><span className="eyebrow">WORKSPACE SETUP</span><h2 id="modal-title">{title}</h2><p>{subtitle}</p></div><button className="icon-button" onClick={onClose} aria-label="Close dialog" data-testid="button-close-dialog"><X size={18} /></button></div>{children}</section></div>;
}

function UsersPage() {
  const current = useCurrentUser();
  const cache = useQueryClient();
  const [search, setSearch] = useState('');
  const [inviteOpen, setInviteOpen] = useState(false);
  const [success, setSuccess] = useState('');
  const [selectedSchool, setSelectedSchool] = useState('');
  const superTeacherMemberships = current.memberships.filter((membership) => membership.role === 'super_teacher');
  const canInvite = current.platformRole === 'platform_admin' || superTeacherMemberships.length > 0;
  const isSuperTeacher = superTeacherMemberships.length > 0;
  const schools = useGetSchools(undefined, { query: { queryKey: getGetSchoolsQueryKey() } });
  const defaultSchool = superTeacherMemberships[0]?.schoolId ?? current.memberships[0]?.schoolId;
  const scopeSchool = current.platformRole === 'platform_admin'
    ? selectedSchool || undefined
    : superTeacherMemberships.some((membership) => membership.schoolId === selectedSchool)
      ? selectedSchool
      : defaultSchool;
  const users = useGetUsers({ search: search || undefined, schoolId: scopeSchool }, { query: { queryKey: getGetUsersQueryKey({ search: search || undefined, schoolId: scopeSchool }) } });
  const invite = useInviteSchoolMember({ mutation: { onSuccess: (invitation) => {
    cache.invalidateQueries({ queryKey: getGetUsersQueryKey() });
    cache.invalidateQueries({ queryKey: getGetSchoolsQueryKey() });
    cache.invalidateQueries({ queryKey: getGetDashboardSummaryQueryKey() });
    cache.invalidateQueries({ queryKey: getGetDashboardActivityQueryKey() });
    setSuccess(`Invitation sent to ${invitation.email}.`);
    setInviteOpen(false);
  } } });
  const update = useUpdateUserStatus({ mutation: { onSuccess: (user) => {
    cache.invalidateQueries({ queryKey: getGetUsersQueryKey() });
    cache.invalidateQueries({ queryKey: getGetDashboardSummaryQueryKey() });
    cache.invalidateQueries({ queryKey: getGetDashboardActivityQueryKey() });
    setSuccess(`${user.fullName || user.email} is now ${user.status}.`);
  } } });
  const updateMembership = useUpdateSchoolMemberStatus({ mutation: { onSuccess: () => {
    cache.invalidateQueries({ queryKey: getGetUsersQueryKey() });
    cache.invalidateQueries({ queryKey: getGetSchoolsQueryKey() });
    setSuccess('School membership access updated.');
  } } });
  return <div><PageHeading eyebrow="ACCESS & MEMBERS" title="People" subtitle={current.platformRole === 'platform_admin' ? 'Accounts and access across the Matshwao platform.' : `People with access to ${current.memberships[0]?.schoolName ?? 'your school'}.`} action={canInvite ? <button className="button-primary" onClick={() => setInviteOpen(true)} data-testid="button-invite-member"><UserRoundPlus size={16} /> Invite a person</button> : undefined} />
    {success && <SuccessNotice message={success} onDismiss={() => setSuccess('')} />}
    {(current.platformRole === 'platform_admin' || superTeacherMemberships.length > 1) && <label className="academic-school-picker people-school-picker"><span>Filter by school</span><select value={current.platformRole === 'platform_admin' ? selectedSchool : scopeSchool} onChange={(e) => setSelectedSchool(e.target.value)} data-testid="select-people-school">{current.platformRole === 'platform_admin' && <option value="">All school memberships</option>}{(schools.data ?? []).filter((school) => current.platformRole === 'platform_admin' || superTeacherMemberships.some((membership) => membership.schoolId === school.id)).map((school) => <option key={school.id} value={school.id}>{school.name}</option>)}</select></label>}
    <div className="list-toolbar"><div className="search-field"><Search size={16} /><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by name or email…" aria-label="Search people" data-testid="input-search-users" /><kbd>⌘ K</kbd></div><div className="toolbar-label"><Users size={15} /> {users.data?.length ?? '—'} accounts</div></div>
    {update.isError || updateMembership.isError ? <div className="academic-notice error" role="alert">Access could not be updated. Check verification and your permissions, then try again.</div> : null}
    {users.isLoading ? <TableSkeleton rows={5} /> : users.isError ? <ErrorNotice retry={() => users.refetch()} /> : !users.data?.length ? <EmptyState icon={<Users size={22} />} title={search ? 'No matching people' : 'No people to show'} body={search ? 'Try another name or email address.' : 'When accounts are added to your school, they will appear here.'} action={canInvite && !search ? <button className="button-primary" onClick={() => setInviteOpen(true)} data-testid="button-invite-first-member"><UserRoundPlus size={16} /> Invite a person</button> : undefined} /> : <div className="table-wrap"><table className="data-table users-table"><thead><tr><th>Person</th><th>Email verification</th><th>School membership</th><th>Platform account</th><th>Last seen</th><th>Added</th></tr></thead><tbody>{users.data.map((user) => <tr key={user.id} data-testid={`row-user-${user.id}`}><td><div className="user-cell"><div className="avatar small-avatar">{initials(user.fullName)}</div><span><b>{user.fullName || 'Name not provided'}</b><small>{user.email}</small></span></div></td>
      <td><span className={`verification-mark ${user.emailVerifiedAt ? 'verified' : 'unverified'}`} data-testid={`status-email-verification-${user.id}`}><i />{user.emailVerifiedAt ? `Verified ${timeAgo(user.emailVerifiedAt)}` : 'Not verified'}</span></td>
       <td><div className="membership-list">{user.platformRole ? <span className="role-chip"><ShieldCheck size={13} /> Platform admin</span> : user.memberships.map((membership) => <div className="membership-entry" key={membership.membershipId} data-testid={`membership-${membership.membershipId}`}><span className="role-chip">{membership.schoolName}<i>{roleLabelText(membership.role)}</i></span><span className={`membership-status ${membership.isActive ? 'active' : 'inactive'}`}>{membership.isActive ? 'Access active' : 'Access inactive'}</span>{isSuperTeacher && membership.schoolId === scopeSchool && membership.role === 'teacher' && <button className="membership-toggle" disabled={updateMembership.isPending || (!membership.isActive && (!user.emailVerifiedAt || user.status !== 'active'))} title={!membership.isActive && !user.emailVerifiedAt ? 'The teacher must verify their email first' : undefined} onClick={() => updateMembership.mutate({ schoolId: membership.schoolId, userId: user.id, data: { isActive: !membership.isActive } })} data-testid={`button-membership-access-${membership.membershipId}`}>{membership.isActive ? 'Deactivate access' : 'Activate access'}</button>}</div>)}</div></td>
      <td>{user.platformRole && current.platformRole !== 'platform_admin' ? <span className="table-muted">Platform administrator</span> : current.platformRole === 'platform_admin' ? <select className="status-select" aria-label={`Change platform account status for ${user.fullName}`} value={user.status} disabled={update.isPending || (!user.emailVerifiedAt && user.status !== 'active')} onChange={(e) => update.mutate({ userId: user.id, data: { status: e.target.value as 'active' | 'suspended' | 'deactivated' } })} data-testid={`select-user-status-${user.id}`}><option value="pending" disabled>Pending</option><option value="active" disabled={!user.emailVerifiedAt}>Active</option><option value="suspended">Suspended</option><option value="deactivated">Deactivated</option></select> : <span className="table-muted">Managed by platform</span>}</td>
      <td>{user.lastSeenAt ? timeAgo(user.lastSeenAt) : <span className="table-muted">Not yet</span>}</td><td>{new Date(user.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</td></tr>)}</tbody></table></div>}
     {inviteOpen && <InviteDialog schools={current.platformRole === 'platform_admin' ? schools.data ?? [] : (schools.data ?? []).filter((school) => superTeacherMemberships.some((membership) => membership.schoolId === school.id))} initialSchoolId={scopeSchool ?? schools.data?.[0]?.id} allowSuperTeacherRole={current.platformRole === 'platform_admin'} pending={invite.isPending} error={invite.isError} onClose={() => setInviteOpen(false)} onSubmit={(schoolId, data) => invite.mutate({ schoolId, data })} />}
  </div>;
}
function initials(name: string) { return name.trim().split(/\s+/).map((part) => part[0]).slice(0, 2).join('').toUpperCase() || 'M'; }
function roleLabelText(role: string) { return role === 'super_teacher' ? 'School admin' : role === 'hod' ? 'HOD' : 'Teacher'; }
function InviteDialog({ schools, initialSchoolId, allowSuperTeacherRole, pending, error, onClose, onSubmit }: { schools: School[]; initialSchoolId?: string; allowSuperTeacherRole: boolean; pending: boolean; error: boolean; onClose: () => void; onSubmit: (schoolId: string, data: { email: string; fullName: string; role: 'super_teacher' | 'teacher' | 'hod' }) => void }) {
  const [schoolId, setSchoolId] = useState(initialSchoolId ?? '');
  const [email, setEmail] = useState('');
  const [fullName, setFullName] = useState('');
  const [role, setRole] = useState<'super_teacher' | 'teacher' | 'hod'>('teacher');
  return <Modal title="Invite a person" subtitle="Add a school-scoped role to an account." onClose={onClose}><form className="form-stack" onSubmit={(e) => { e.preventDefault(); onSubmit(schoolId, { email: email.trim(), fullName: fullName.trim(), role }); }}><label>School<select required value={schoolId} onChange={(e) => setSchoolId(e.target.value)} data-testid="select-invite-school"><option value="" disabled>Select a school</option>{schools.map((school) => <option key={school.id} value={school.id}>{school.name}</option>)}</select></label><label>Full name<input required minLength={2} maxLength={160} value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Full name" data-testid="input-invite-name" /></label><label>Email address<input required type="email" maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@school.co.bw" data-testid="input-invite-email" /></label><label>School role<select value={role} onChange={(e) => setRole(e.target.value as typeof role)} data-testid="select-invite-role"><option value="teacher">Teacher</option><option value="hod">Head of department</option>{allowSuperTeacherRole && <option value="super_teacher">School administrator</option>}</select></label>{error && <div className="form-error">The invitation could not be sent. Check your access and try again.</div>}<div className="modal-actions"><button type="button" className="button-secondary" onClick={onClose} data-testid="button-cancel-invite">Cancel</button><button className="button-primary" type="submit" disabled={pending || !schools.length} data-testid="button-send-invite">{pending ? 'Sending…' : 'Send invitation'} {pending ? <LoaderCircle size={15} className="spin" /> : <Mail size={15} />}</button></div></form></Modal>;
}

function ActivityPage() {
  const activity = useGetDashboardActivity({ limit: 50 }, { query: { queryKey: getGetDashboardActivityQueryKey({ limit: 50 }) } });
  return <div><PageHeading eyebrow="AUDIT TRAIL" title="Activity" subtitle="A clear history of changes in the scope you are permitted to see." action={<span className="audit-badge"><ShieldCheck size={15} /> Scoped to your access</span>} />
    <section className="surface full-activity"><div className="section-head"><div><span className="eyebrow">LATEST EVENTS</span><h2>Workspace history</h2></div><span className="quiet-count">Up to 50 recent events</span></div>
    {activity.isLoading ? <div className="activity-skeleton">{[0, 1, 2, 3, 4].map((i) => <div className="skeleton" key={i} />)}</div> : activity.isError ? <ErrorNotice retry={() => activity.refetch()} /> : !activity.data?.length ? <EmptyState icon={<Activity size={22} />} title="Your activity trail is clear" body="When changes happen in your permitted workspace, they will be recorded here." /> : <ActivityList items={activity.data} />}
    </section></div>;
}

function NotificationsPage() {
  const cache = useQueryClient();
  const [unreadOnly, setUnreadOnly] = useState(false);
  const notifications = useGetNotifications({ unreadOnly: unreadOnly || undefined }, { query: { queryKey: getGetNotificationsQueryKey({ unreadOnly: unreadOnly || undefined }) } });
  const markRead = useMarkNotificationRead({ mutation: { onSuccess: () => {
    cache.invalidateQueries({ queryKey: getGetNotificationsQueryKey() });
    cache.invalidateQueries({ queryKey: getGetDashboardSummaryQueryKey() });
  } } });
  const unreadCount = notifications.data?.filter((notice) => !notice.readAt).length ?? 0;
  return <div><PageHeading eyebrow="YOUR UPDATES" title="Notifications" subtitle="Important updates for your account and school workspace." action={<button className={`filter-button ${unreadOnly ? 'filter-on' : ''}`} onClick={() => setUnreadOnly((value) => !value)} data-testid="button-filter-unread"><Filter size={15} /> {unreadOnly ? 'Unread only' : 'All notices'} <span>{unreadCount}</span></button>} />
    <section className="surface notification-panel"><div className="section-head"><div><span className="eyebrow">INBOX</span><h2>{unreadCount ? `${unreadCount} unread` : 'You are up to date'}</h2></div><span className="quiet-count">Personal to you</span></div>
    {notifications.isLoading ? <div className="notification-skeleton">{[0, 1, 2].map((i) => <div className="skeleton" key={i} />)}</div> : notifications.isError ? <ErrorNotice retry={() => notifications.refetch()} /> : !notifications.data?.length ? <EmptyState icon={<Bell size={22} />} title={unreadOnly ? 'No unread notifications' : 'No notifications yet'} body={unreadOnly ? 'You have read all the updates in your inbox.' : 'Updates sent to your account will appear here.'} /> : <div className="notice-list">{notifications.data.map((notice) => <article className={`notice-row ${!notice.readAt ? 'notice-unread' : ''}`} key={notice.id} data-testid={`notification-${notice.id}`}><div className="notice-dot">{!notice.readAt && <i />}</div><div className="notice-copy"><h3>{notice.title}</h3><p>{notice.body}</p>{notice.examinationId && <Link href={`/examinations/${notice.examinationId}`} className="quiet-link" data-testid={`link-notification-exam-${notice.id}`}>View examination <ArrowRight size={13} /></Link>}<time>{new Date(notice.createdAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</time></div>{!notice.readAt && <button className="mark-read" disabled={markRead.isPending} onClick={() => markRead.mutate({ notificationId: notice.id })} data-testid={`button-mark-read-${notice.id}`}><Check size={15} /><span>Mark read</span></button>}</article>)}</div>}
    </section></div>;
}
function TableSkeleton({ rows }: { rows: number }) {
  return <div className="surface table-loading">{Array.from({ length: rows }, (_, index) => <div className="skeleton-row" key={index}><div className="skeleton" /><div className="skeleton" /><div className="skeleton" /><div className="skeleton" /></div>)}</div>;
}

function Router() {
  return <Switch>
    <Route path="/" component={HomeRedirect} />
    <Route path="/sign-in/*?" component={SignInPage} />
    <Route path="/sign-up/*?" component={SignUpPage} />
    <Route path="/dashboard"><Protected><DashboardPage /></Protected></Route>
    <Route path="/schools"><Protected><SchoolsPage /></Protected></Route>
    <Route path="/academic"><Protected><AcademicSetupPage /></Protected></Route>
    <Route path="/students"><Protected><StudentsRoute /></Protected></Route>
    <Route path="/students/:studentId"><Protected><StudentsRoute /></Protected></Route>
    <Route path="/promotions"><Protected><PromotionsRoute /></Protected></Route>
    <Route path="/examinations"><Protected><ExaminationsRoute /></Protected></Route>
    <Route path="/analysis"><Protected><AnalysisRoute /></Protected></Route>
    <Route path="/analysis/compare"><Protected><ComparisonRoute /></Protected></Route>
    <Route path="/examinations/:examinationId/classes/:classId/marks">{(params) => <Protected><MarksRoute examinationId={params.examinationId} classId={params.classId} /></Protected>}</Route>
    <Route path="/examinations/:examinationId">{(params) => <Protected><ExaminationsRoute examinationId={params.examinationId} /></Protected>}</Route>
    <Route path="/users"><Protected><UsersPage /></Protected></Route>
    <Route path="/activity"><Protected><ActivityPage /></Protected></Route>
    <Route path="/notifications"><Protected><NotificationsPage /></Protected></Route>
    <Route><NotFound /></Route>
  </Switch>;
}
function StudentsRoute() { return <StudentsPage current={useCurrentUser()} />; }
function AnalysisRoute() { return <AnalysisPage current={useCurrentUser()} />; }
function ComparisonRoute() { return <ExaminationComparisonPage current={useCurrentUser()} />; }
function MarksRoute({ examinationId, classId }: { examinationId: string; classId: string }) { return <MarksEntryPage current={useCurrentUser()} examinationId={examinationId} classId={classId} />; }
function ExaminationsRoute({ examinationId }: { examinationId?: string }) { return <ExaminationsPage current={useCurrentUser()} examinationId={examinationId} />; }
function PromotionsRoute() { return <PromotionsPage current={useCurrentUser()} />; }
function ClerkProviderWithRoutes() {
  const [, setLocation] = useLocation();
  return <ClerkProvider publishableKey={clerkPubKey} proxyUrl={clerkProxyUrl} appearance={clerkAppearance} signInUrl={`${basePath}/sign-in`} signUpUrl={`${basePath}/sign-up`} localization={{
    signIn: { start: { title: 'Welcome back', subtitle: 'Sign in to your Matshwao workspace.' } },
    signUp: { start: { title: 'Create your account', subtitle: 'Join your school team on Matshwao.' } },
  }} routerPush={(to) => setLocation(stripBase(to))} routerReplace={(to) => setLocation(stripBase(to), { replace: true })}>
    <ClerkQueryClientCacheInvalidator />
    <ThemeProvider><Router /></ThemeProvider>
  </ClerkProvider>;
}
function NotFound() {
  return <main className="full-state"><StateBlock icon={<CircleHelp />} title="This page is not here" body="The address may have changed, or this page may not be part of your workspace." action={<Link className="button-primary" href="/" data-testid="link-return-home">Return to Matshwao <ArrowRight size={15} /></Link>} /></main>;
}
function App() {
  return <QueryClientProvider client={queryClient}><WouterRouter base={basePath}><ClerkProviderWithRoutes /></WouterRouter></QueryClientProvider>;
}

export default App;
