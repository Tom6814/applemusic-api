import { useEffect, useState } from 'react';
import { api, type AdminOverview } from '../lib/api';
import { ErrorAlert, InfoAlert, Spinner } from '../components/ui';
import { formatBytesRemaining, formatDateTime, formatRelative } from '../lib/format';
import { IconRefresh } from './../components/Icons';

const STORAGE_KEY = 'am_admin_token';

export default function AdminPage() {
  const [token, setToken] = useState<string>(() => localStorage.getItem(STORAGE_KEY) ?? '');
  const [password, setPassword] = useState('');
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [logs, setLogs] = useState<Array<Record<string, unknown>>>([]);
  const [sessions, setSessions] = useState<Awaited<ReturnType<typeof api.adminSessions>>['sessions']>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [newToken, setNewToken] = useState('');
  const [newLabel, setNewLabel] = useState('');

  const load = async (adminToken: string): Promise<void> => {
    setLoading(true);
    try {
      const [o, l, s] = await Promise.all([
        api.adminOverview(adminToken),
        api.adminLogs(adminToken, 150),
        api.adminSessions(adminToken),
      ]);
      setOverview(o);
      setLogs(l.logs);
      setSessions(s.sessions);
      setError(null);
    } catch (err) {
      setError((err as Error).message);
      setOverview(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (token) void load(token);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  const signIn = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    setError(null);
    try {
      const res = await api.adminLogin(password);
      localStorage.setItem(STORAGE_KEY, res.token);
      setToken(res.token);
      setPassword('');
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const signOut = (): void => {
    localStorage.removeItem(STORAGE_KEY);
    setToken('');
    setOverview(null);
    setLogs([]);
    setSessions([]);
  };

  const refreshToken = async (): Promise<void> => {
    try {
      await api.adminRefreshToken(token);
      await load(token);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const addSession = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    setError(null);
    try {
      await api.adminCreateSession(token, { mediaUserToken: newToken, label: newLabel || undefined });
      setNewToken('');
      setNewLabel('');
      await load(token);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const removeSession = async (id: string): Promise<void> => {
    await api.adminDeleteSession(token, id);
    await load(token);
  };

  const activateSession = async (id: string): Promise<void> => {
    await api.adminUpdateSession(token, id, { isActive: true });
    await load(token);
  };

  if (!token) {
    return (
      <div className="page">
        <div className="login-wrap" style={{ gridTemplateColumns: '1fr', maxWidth: 460 }}>
          <div className="login-card">
            <h1>管理后台</h1>
            <p className="lead">输入管理密码以查看令牌状态、账号会话与请求日志。</p>
            <ErrorAlert error={error} />
            <form onSubmit={signIn}>
              <div className="field">
                <label htmlFor="admin-password">管理密码</label>
                <input
                  id="admin-password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                />
                <div className="muted" style={{ fontSize: 12 }}>
                  默认密码为 admin，可用环境变量 AM_ADMIN_PASSWORD 覆盖。
                </div>
              </div>
              <button className="btn primary" type="submit" style={{ width: '100%', height: 40 }}>
                进入
              </button>
            </form>
          </div>
        </div>
      </div>
    );
  }

  const maxHits = Math.max(1, ...(overview?.topPaths ?? []).map((p) => p.hits));

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>管理后台</h1>
          <div className="sub">开发者令牌、账号会话与请求日志。</div>
        </div>
        <div className="row">
          <button className="btn small" onClick={() => void load(token)}>
            刷新
          </button>
          <button className="btn small ghost" onClick={signOut}>
            退出
          </button>
        </div>
      </div>

      <ErrorAlert error={error} />
      {loading && !overview ? <Spinner label="加载中…" /> : null}

      {overview ? (
        <>
          <div className="stat-grid">
            <div className="stat">
              <div className="label">开发者令牌</div>
              <div className="value">
                {overview.developerToken.present ? '已就绪' : '缺失'}
              </div>
              <div className="hint">
                {overview.developerToken.present
                  ? `剩余 ${formatBytesRemaining(overview.developerToken.expiresInMs)}`
                  : '尚未抓取'}
              </div>
            </div>
            <div className="stat">
              <div className="label">抓取来源</div>
              <div className="value" style={{ fontSize: 13, wordBreak: 'break-all' }}>
                {overview.developerToken.source?.split('/').pop() ?? '—'}
              </div>
              <div className="hint">抓取于 {formatRelative(overview.developerToken.fetchedAt ?? undefined)}</div>
            </div>
            <div className="stat">
              <div className="label">账号会话</div>
              <div className="value">{overview.sessions.count}</div>
              <div className="hint">{overview.sessions.active} 个处于激活状态</div>
            </div>
            <div className="stat">
              <div className="label">近 24 小时请求</div>
              <div className="value">{overview.requests.last24h}</div>
              <div className="hint">
                {overview.requests.last24hErrors} 个错误 · 平均 {overview.requests.last24hAvgMs}ms
              </div>
            </div>
            <div className="stat">
              <div className="label">累计请求</div>
              <div className="value">{overview.requests.total}</div>
              <div className="hint">{overview.requests.errors} 个错误</div>
            </div>
            <div className="stat">
              <div className="label">API 主机</div>
              <div className="value" style={{ fontSize: 13 }}>
                {overview.settings.apiHost}
              </div>
              <div className="hint">客户端版本 {overview.settings.clientVersion}</div>
            </div>
          </div>

          <div className="admin-grid">
            <div className="admin-panel">
              <div className="spread" style={{ marginBottom: 12 }}>
                <h3 style={{ margin: 0 }}>开发者令牌</h3>
                <button className="btn small" onClick={() => void refreshToken()}>
                  <IconRefresh width={13} height={13} /> 重新抓取
                </button>
              </div>
              <InfoAlert>
                令牌来自 Apple 官方网页客户端的公开 JS 包（<code>kid: WebPlayKid</code>、
                <code>iss: AMPWebPlay</code>），有效期约 70 天，服务端会在过期前自动重新抓取。
              </InfoAlert>
              <div className="muted" style={{ marginTop: 10, fontSize: 12.5 }}>
                到期时间：
                {overview.developerToken.expiresAt
                  ? formatDateTime(overview.developerToken.expiresAt)
                  : '—'}
              </div>
            </div>

            <div className="admin-panel">
              <h3>热门接口</h3>
              <div className="bar-chart">
                {overview.topPaths.map((p) => (
                  <div className="bar-row" key={p.path}>
                    <div className="label" title={p.path}>
                      {p.path}
                    </div>
                    <div className="hits">{p.hits}</div>
                    <div className="track" style={{ gridColumn: '1 / -1' }}>
                      <div className="fill" style={{ width: `${(p.hits / maxHits) * 100}%` }} />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="admin-panel" style={{ marginTop: 18 }}>
            <h3>账号会话 · {sessions.length}</h3>
            <form onSubmit={addSession} className="row" style={{ marginBottom: 16 }}>
              <input
                value={newToken}
                onChange={(e) => setNewToken(e.target.value)}
                placeholder="media-user-token"
                style={{
                  flex: 1,
                  minWidth: 240,
                  background: 'var(--bg)',
                  border: '1px solid var(--border)',
                  borderRadius: 9,
                  padding: '9px 12px',
                  color: 'var(--text)',
                }}
              />
              <input
                value={newLabel}
                onChange={(e) => setNewLabel(e.target.value)}
                placeholder="备注名称"
                style={{
                  width: 160,
                  background: 'var(--bg)',
                  border: '1px solid var(--border)',
                  borderRadius: 9,
                  padding: '9px 12px',
                  color: 'var(--text)',
                }}
              />
              <button className="btn primary" type="submit">
                添加会话
              </button>
            </form>

            {sessions.length === 0 ? (
              <p className="muted">还没有账号会话。</p>
            ) : (
              <table className="data-table">
                <thead>
                  <tr>
                    <th>名称</th>
                    <th>店铺</th>
                    <th>账号</th>
                    <th>状态</th>
                    <th>创建时间</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {sessions.map((s) => (
                    <tr key={s.id}>
                      <td>{s.label}</td>
                      <td>{s.storefront}</td>
                      <td className="mono">{s.accountName ?? s.accountId ?? '—'}</td>
                      <td>
                        {s.isActive ? (
                          <span className="pill ok">激活</span>
                        ) : (
                          <span className="pill">未使用</span>
                        )}
                      </td>
                      <td>{formatDateTime(s.createdAt)}</td>
                      <td style={{ textAlign: 'right' }}>
                        <div className="row" style={{ justifyContent: 'flex-end' }}>
                          {!s.isActive ? (
                            <button className="btn small" onClick={() => void activateSession(s.id)}>
                              设为当前
                            </button>
                          ) : null}
                          <button className="btn small" onClick={() => void removeSession(s.id)}>
                            删除
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          <div className="admin-panel" style={{ marginTop: 18 }}>
            <div className="spread" style={{ marginBottom: 12 }}>
              <h3 style={{ margin: 0 }}>请求日志</h3>
              <button
                className="btn small"
                onClick={() => void api.adminClearLogs(token).then(() => load(token))}
              >
                清空
              </button>
            </div>
            {logs.length === 0 ? (
              <p className="muted">暂无日志。</p>
            ) : (
              <table className="data-table">
                <thead>
                  <tr>
                    <th>时间</th>
                    <th>方法</th>
                    <th>路径</th>
                    <th>状态</th>
                    <th>耗时</th>
                  </tr>
                </thead>
                <tbody>
                  {logs.map((row) => (
                    <tr key={String(row.id)}>
                      <td className="mono">{formatDateTime(Number(row.ts))}</td>
                      <td>{String(row.method)}</td>
                      <td className="mono">{String(row.path)}</td>
                      <td>
                        <span className={Number(row.status) >= 400 ? 'pill bad' : 'pill ok'}>
                          {String(row.status)}
                        </span>
                      </td>
                      <td className="mono">{String(row.duration_ms)}ms</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </>
      ) : null}
    </div>
  );
}
