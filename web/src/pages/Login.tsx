import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import { authorizeWithPopup, extractTokenFromCookie } from '../lib/authorize';
import { useStore } from '../lib/store';
import { ErrorAlert, InfoAlert } from '../components/ui';

type Mode = 'popup' | 'cookie';

export default function LoginPage() {
  const [mode, setMode] = useState<Mode>('popup');
  const [cookieText, setCookieText] = useState('');
  const [status, setStatus] = useState<string>('');
  const [error, setError] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const [steps, setSteps] = useState<string[]>([]);
  const navigate = useNavigate();
  const { refreshSession } = useStore();

  useEffect(() => {
    api
      .instructions()
      .then((info) => setSteps(info.steps))
      .catch(() => setSteps([]));
  }, []);

  const signInWithToken = async (token: string): Promise<void> => {
    await api.loginWithToken(token);
    await refreshSession();
    navigate('/');
  };

  const startPopupLogin = async (): Promise<void> => {
    setBusy(true);
    setError('');
    setStatus('正在打开 Apple 登录窗口，请在弹出的页面中完成登录…');
    try {
      const outcome = await authorizeWithPopup({
        onPopupOpen: () => setStatus('请在弹出的窗口中登录，完成后会自动返回。'),
      });
      switch (outcome.status) {
        case 'authorized':
          setStatus('登录成功，正在验证令牌…');
          await signInWithToken(outcome.userToken);
          return;
        case 'declined':
          setStatus('');
          setError('你在 Apple 的授权页面取消了登录。');
          return;
        case 'unavailable':
          setStatus('');
          setError('Apple 拒绝了这次授权。可以改用「粘贴 Cookie」方式登录。');
          return;
        case 'closed':
          setStatus('');
          setError('登录窗口已关闭，没有收到授权结果。可以改用「粘贴 Cookie」方式登录。');
          return;
        default:
          setStatus('');
          setError(outcome.message);
      }
    } catch (err) {
      setStatus('');
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const signInWithCookie = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    setError('');
    const token = extractTokenFromCookie(cookieText);
    if (!token) {
      setError(
        '没能从粘贴的内容里找到 media-user-token。请粘贴完整的 Cookie、media-user-token 请求头，或直接粘贴令牌本身。',
      );
      return;
    }
    setBusy(true);
    setStatus('正在验证令牌…');
    try {
      await api.loginWithCookie(cookieText.trim());
      await refreshSession();
      navigate('/');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
      setStatus('');
    }
  };

  return (
    <div className="page">
      <div className="login-wrap">
        <div className="login-card">
          <h1>登录 Apple Music</h1>
          <p className="lead">
            连接账号后可以播放完整曲目、读取你的资料库，并获取逐字歌词。
            两种方式任选其一。
          </p>

          <div className="login-tabs">
            <button
              className={mode === 'popup' ? 'active' : ''}
              onClick={() => {
                setMode('popup');
                setError('');
              }}
            >
              弹出网页登录
            </button>
            <button
              className={mode === 'cookie' ? 'active' : ''}
              onClick={() => {
                setMode('cookie');
                setError('');
              }}
            >
              粘贴 Cookie
            </button>
          </div>

          <ErrorAlert error={error} />

          {mode === 'popup' ? (
            <>
              <InfoAlert>
                弹出的窗口是 Apple 官方的 <code>authorize.music.apple.com</code> 授权页。登录完成后，
                页面会通过 JSON-RPC 把用户令牌回传给本应用并自动完成登录。
              </InfoAlert>
              <button
                className="btn primary"
                onClick={startPopupLogin}
                disabled={busy}
                style={{ width: '100%', height: 40 }}
              >
                {busy ? <span className="spinner" /> : null}
                {busy ? '登录中…' : '打开 Apple 登录窗口'}
              </button>
              {status ? <p className="muted" style={{ marginTop: 10 }}>{status}</p> : null}
            </>
          ) : (
            <>
              <form onSubmit={signInWithCookie}>
                <div className="field">
                  <label htmlFor="cookie">Cookie / media-user-token</label>
                  <textarea
                    id="cookie"
                    rows={4}
                    value={cookieText}
                    onChange={(e) => setCookieText(e.target.value)}
                    placeholder={'media-user-token=eyJhbGciOi…; itua=abc123'}
                    spellCheck={false}
                  />
                  <div className="muted" style={{ fontSize: 12, lineHeight: 1.8 }}>
                    可以直接粘贴以下任意一种：
                    <br />
                    · 整条 Cookie（<code>media-user-token=…; itua=…</code>）
                    <br />
                    · 请求头里的 <code>media-user-token</code> 值
                    <br />
                    · 令牌原文
                  </div>
                </div>
                <button className="btn primary" type="submit" disabled={busy} style={{ width: '100%', height: 40 }}>
                  {busy ? <span className="spinner" /> : null}
                  {busy ? '验证中…' : '登录'}
                </button>
              </form>

              {steps.length > 0 ? (
                <>
                  <div className="nav-label" style={{ padding: '22px 0 8px' }}>
                    如何获取 media-user-token
                  </div>
                  <ol className="steps">
                    {steps.map((step, i) => (
                      <li key={i}>{step}</li>
                    ))}
                  </ol>
                </>
              ) : null}
            </>
          )}
        </div>

        <div className="login-card">
          <h2 style={{ fontSize: 17 }}>关于令牌</h2>
          <p className="lead" style={{ marginTop: 10 }}>
            <code>media-user-token</code> 是 Apple 为网页会话签发的账号级凭据，
            对应你订阅的商店区域。
          </p>
          <ul className="steps">
            <li>
              令牌使用 <strong>AES-256-GCM</strong> 加密后保存在本机 SQLite 中，密钥由{' '}
              <code>AM_SESSION_SECRET</code> 派生。
            </li>
            <li>明文令牌不会出现在任何 API 响应或日志里。</li>
            <li>所有凭据都由你本人在浏览器中输入，直接提交给本机后端。</li>
            <li>弹窗授权与粘贴 Cookie 走的是同一套后端接口，随时可以在后台切换会话。</li>
          </ul>

          <div className="nav-label" style={{ padding: '22px 0 8px' }}>
            完整版权限
          </div>
          <ul className="steps">
            <li>目录、搜索、封面、歌词：无需账号即可访问。</li>
            <li>完整音频：需要账号，且需要带 FairPlay CDM 的浏览器（macOS / iOS 的 Safari）。</li>
            <li>资料库与个人歌单：需要账号。</li>
          </ul>
        </div>
      </div>
    </div>
  );
}
