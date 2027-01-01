import { NavLink, Link } from 'react-router-dom';
import { useStore } from '../lib/store';
import { api } from '../lib/api';
import { IconChart, IconHome, IconLibrary, IconLogout, IconSearch, IconSettings } from './Icons';

export default function Sidebar() {
  const { connected, session, refreshSession } = useStore();

  const signOut = async (): Promise<void> => {
    await api.logout();
    await refreshSession();
  };

  return (
    <nav className="sidebar">
      <div className="brand">
        <span className="brand-mark">♪</span>
        <span>Apple Music</span>
      </div>

      <div className="nav-group">
        <div className="nav-label">浏览</div>
        <NavLink to="/" end className={({ isActive }) => (isActive ? 'nav-item active' : 'nav-item')}>
          <IconHome width={17} height={17} />
          <span>首页</span>
        </NavLink>
        <NavLink to="/search" className={({ isActive }) => (isActive ? 'nav-item active' : 'nav-item')}>
          <IconSearch width={17} height={17} />
          <span>搜索</span>
        </NavLink>
        <NavLink to="/charts" className={({ isActive }) => (isActive ? 'nav-item active' : 'nav-item')}>
          <IconChart width={17} height={17} />
          <span>排行榜</span>
        </NavLink>
        <NavLink to="/library" className={({ isActive }) => (isActive ? 'nav-item active' : 'nav-item')}>
          <IconLibrary width={17} height={17} />
          <span>资料库</span>
        </NavLink>
      </div>

      <div className="nav-group">
        <div className="nav-label">开发者</div>
        <a className="nav-item" href="/docs" target="_blank" rel="noreferrer">
          <IconSettings width={17} height={17} />
          <span>API 文档</span>
        </a>
        <NavLink to="/admin" className={({ isActive }) => (isActive ? 'nav-item active' : 'nav-item')}>
          <IconSettings width={17} height={17} />
          <span>管理后台</span>
        </NavLink>
      </div>

      <div className="sidebar-foot">
        {connected && session ? (
          <>
            <div className="account-chip">
              <div className="avatar">{(session.accountName ?? 'A').slice(0, 1).toUpperCase()}</div>
              <div className="text" style={{ minWidth: 0 }}>
                <div className="name">{session.accountName ?? session.label}</div>
                <div className="sub">店铺 {session.storefront}</div>
              </div>
            </div>
            <button className="btn small ghost" onClick={signOut}>
              <IconLogout width={14} height={14} /> 退出登录
            </button>
          </>
        ) : (
          <Link to="/login" className="btn primary" style={{ textAlign: 'center' }}>
            登录 Apple Music
          </Link>
        )}
      </div>
    </nav>
  );
}
