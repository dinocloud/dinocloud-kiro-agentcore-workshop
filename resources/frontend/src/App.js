import { useState, useRef, useEffect } from 'react';
import { signInWithRedirect, signOut, fetchAuthSession, getCurrentUser } from 'aws-amplify/auth';
import './App.css';

// ── Auth helpers ─────────────────────────────────────────────────────────────

async function getUser() {
  try {
    const user = await getCurrentUser();
    return user;
  } catch {
    return null;
  }
}

async function getIdToken() {
  try {
    const session = await fetchAuthSession();
    return session.tokens?.idToken?.toString() ?? null;
  } catch {
    return null;
  }
}

// ── App ───────────────────────────────────────────────────────────────────────

const API_URL = process.env.REACT_APP_API_URL || '';

export default function App() {
  const [authState, setAuthState] = useState('loading'); // 'loading' | 'unauthenticated' | 'authenticated'
  const [user, setUser] = useState(null);

  const [messages, setMessages] = useState([
    { id: 1, role: 'assistant', text: '¡Hola! ¿En qué puedo ayudarte?' },
  ]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [sessionId, setSessionId] = useState(null);
  const bottomRef = useRef(null);

  const [statusResult, setStatusResult] = useState(null);  // null | { ok, data }
  const [statusLoading, setStatusLoading] = useState(false);

  // Check auth state on mount and after OAuth redirect
  useEffect(() => {
    getUser().then((u) => {
      if (u) {
        setUser(u);
        setAuthState('authenticated');
      } else {
        setAuthState('unauthenticated');
      }
    });
  }, []);

  // Auto-scroll to latest message
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const handleCheckStatus = async () => {
    setStatusLoading(true);
    setStatusResult(null);
    try {
      const res = await fetch(`${API_URL}status`);
      const text = await res.text();
      console.log('[Status] HTTP', res.status, res.url);
      console.log('[Status] Body:', text);
      let data;
      try {
        data = JSON.parse(text);
      } catch {
        data = { status: 'error', detail: `Respuesta no-JSON (HTTP ${res.status}): ${text.slice(0, 200)}` };
      }
      setStatusResult({ ok: res.ok, data });
    } catch (err) {
      console.error('[Status] Fetch error:', err);
      setStatusResult({ ok: false, data: { status: 'error', detail: err.message } });
    } finally {
      setStatusLoading(false);
    }
  };

  const handleLogin = () => {
    signInWithRedirect(); // redirects to Cognito Hosted UI
  };

  const handleLogout = () => {
    signOut(); // redirects back to logoutUrl after signing out
  };

  const handleSend = async () => {
    const trimmed = input.trim();
    if (!trimmed || sending) return;

    const userMessage = { id: Date.now(), role: 'user', text: trimmed };
    setMessages((prev) => [...prev, userMessage]);
    setInput('');
    setSending(true);

    try {
      const token = await getIdToken();
      const res = await fetch(`${API_URL}agent/invoke`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ prompt: trimmed, ...(sessionId && { sessionId }) }),
      });

      const text = await res.text();
      console.log('[Agent] HTTP', res.status, '| body:', text);

      let assistantText;
      if (res.ok) {
        const data = JSON.parse(text);
        if (data.sessionId) setSessionId(data.sessionId);
        // data.response puede ser string u objeto según el agente
        assistantText = typeof data.response === 'string'
          ? data.response
          : JSON.stringify(data.response, null, 2);
      } else {
        let errData;
        try { errData = JSON.parse(text); } catch { errData = { error: text }; }
        assistantText = `❌ Error ${res.status}: ${errData.error || errData.message || text}`;
      }

      setMessages((prev) => [
        ...prev,
        { id: Date.now() + 1, role: 'assistant', text: assistantText },
      ]);
    } catch (err) {
      console.error('[Agent] Fetch error:', err);
      setMessages((prev) => [
        ...prev,
        { id: Date.now() + 1, role: 'assistant', text: `❌ Error de red: ${err.message}` },
      ]);
    } finally {
      setSending(false);
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  // ── Loading ────────────────────────────────────────────────────────────────
  if (authState === 'loading') {
    return (
      <div className="auth-screen">
        <div className="auth-spinner" aria-label="Cargando..." />
      </div>
    );
  }

  // ── Unauthenticated ────────────────────────────────────────────────────────
  if (authState === 'unauthenticated') {
    return (
      <div className="auth-screen">
        <div className="auth-card">
          <h1 className="auth-title">Agente IA</h1>
          <p className="auth-subtitle">Iniciá sesión para continuar</p>
          <button className="auth-button" onClick={handleLogin}>
            Iniciar sesión
          </button>
        </div>
      </div>
    );
  }

  // ── Authenticated — Chat UI ────────────────────────────────────────────────
  return (
    <div className="chat-container">
      <header className="chat-header">
        <h1>Agente</h1>
        <div className="chat-header-user">
          <span className="chat-header-email">
            {user?.signInDetails?.loginId ?? user?.username}
          </span>
          <button
            className="status-button-header"
            onClick={handleCheckStatus}
            disabled={statusLoading}
            title="Verificar configuración del backend"
          >
            {statusLoading ? '⏳' : '🔍 Verificar backend'}
          </button>
          <button className="logout-button" onClick={handleLogout}>
            Salir
          </button>
        </div>
      </header>

      {statusResult && (
        <div className={`status-banner ${statusResult.ok ? 'status-ok' : 'status-error'}`}>
          {statusResult.ok ? (
            <>
              ✅ Backend OK &nbsp;·&nbsp; Tabla: <code>{statusResult.data.usersTable?.name}</code>
              &nbsp;·&nbsp; Usuarios:{' '}
              {statusResult.data.usersTable?.hasUsers
                ? `✅ ${statusResult.data.usersTable.count}`
                : '⚠️ ninguno'}
            </>
          ) : (
            <>❌ Error: <code>{statusResult.data.detail || JSON.stringify(statusResult.data)}</code></>
          )}
          <button className="status-banner-close" onClick={() => setStatusResult(null)}>✕</button>
        </div>
      )}

      <main className="chat-messages">
        {messages.map((msg) => (
          <div key={msg.id} className={`message ${msg.role}`}>
            <div className="bubble">{msg.text}</div>
          </div>
        ))}
        <div ref={bottomRef} />
      </main>

      <footer className="chat-input-area">
        <textarea
          className="chat-input"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Escribe un mensaje..."
          rows={1}
          disabled={sending}
        />
        <button className="send-button" onClick={handleSend} disabled={sending}>
          {sending ? '...' : 'Enviar'}
        </button>
      </footer>
    </div>
  );
}
