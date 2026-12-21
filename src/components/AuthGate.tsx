import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { FormEvent, ReactNode } from 'react';

export interface AuthUser {
  username: string;
  createdAt?: string;
}

interface AuthGateProps {
  appName: string;
  children: (auth: { user: AuthUser; logout: () => Promise<void> }) => ReactNode;
}

async function readJsonResponse(res: Response): Promise<Record<string, unknown>> {
  const text = await res.text();
  if (!text) return {};
  try {
    const data = JSON.parse(text);
    return data && typeof data === 'object' ? (data as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function errorMessage(data: Record<string, unknown>, fallback: string): string {
  return typeof data.error === 'string' && data.error ? data.error : fallback;
}

/**
 * Porteiro de autenticação dos apps com dados pessoais (my-teams e
 * channel-teams). Enquanto não há sessão válida mostra login/cadastro; depois
 * monta o app e entrega usuário + logout para o cabeçalho.
 */
export function AuthGate({ appName, children }: AuthGateProps) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [checking, setChecking] = useState(true);
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await fetch('/api/auth/me');
        const data = await readJsonResponse(res);
        if (!alive) return;
        if (res.ok && data.user && typeof data.user === 'object') {
          setUser(data.user as AuthUser);
        } else if (res.status !== 401) {
          setError(errorMessage(data, 'Não foi possível verificar sua sessão.'));
        }
      } catch {
        if (alive) setError('Não foi possível conectar ao servidor.');
      } finally {
        if (alive) setChecking(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const logout = useCallback(async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // mesmo sem rede, o cookie local deixa de ser usado nesta tela
    } finally {
      setUser(null);
      setPassword('');
      setConfirmPassword('');
      setError(null);
    }
  }, []);

  const switchMode = (next: 'login' | 'register') => {
    setMode(next);
    setError(null);
    setPassword('');
    setConfirmPassword('');
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const name = username.trim().toLowerCase();
    if (!name || !password) {
      setError('Informe usuário e senha.');
      return;
    }
    if (mode === 'register') {
      if (password.length < 8) {
        setError('A senha precisa ter pelo menos 8 caracteres.');
        return;
      }
      if (password !== confirmPassword) {
        setError('As senhas não conferem.');
        return;
      }
    }

    setBusy(true);
    setError(null);
    try {
      const res = await fetch(mode === 'login' ? '/api/auth/login' : '/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: name, password }),
      });
      const data = await readJsonResponse(res);
      if (!res.ok || !data.user || typeof data.user !== 'object') {
        setError(
          errorMessage(
            data,
            mode === 'login' ? 'Não foi possível entrar.' : 'Não foi possível criar a conta.',
          ),
        );
        return;
      }
      setUser(data.user as AuthUser);
      setPassword('');
      setConfirmPassword('');
      setError(null);
    } catch {
      setError('Não foi possível conectar ao servidor.');
    } finally {
      setBusy(false);
    }
  };

  if (checking) {
    return (
      <div className="flex min-h-dvh w-full items-center justify-center bg-slate-950 text-slate-400">
        <div className="flex flex-col items-center gap-3">
          <div className="h-9 w-9 animate-spin rounded-full border-4 border-indigo-500 border-t-transparent" />
          <p className="text-[11px] font-bold uppercase tracking-widest text-indigo-300">
            Verificando sessão...
          </p>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div
        className="flex min-h-dvh w-full items-center justify-center bg-slate-950 p-4 text-slate-100"
        style={{
          backgroundImage:
            'radial-gradient(700px 420px at 15% 0%, rgba(99,102,241,0.18), transparent 60%), radial-gradient(640px 380px at 90% 100%, rgba(34,211,238,0.1), transparent 60%)',
        }}
      >
        <div className="w-full max-w-sm rounded-2xl border border-slate-800 bg-slate-900/90 p-5 shadow-2xl backdrop-blur sm:p-6">
          <div className="mb-5 flex items-center gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-linear-to-br from-indigo-500 to-cyan-400 text-xs font-black text-slate-950">
              VGC
            </span>
            <div className="min-w-0">
              <h1 className="truncate text-base font-bold tracking-tight text-white">{appName}</h1>
              <p className="text-[11px] text-slate-400">
                {mode === 'login' ? 'Entre para acessar seus dados.' : 'Crie sua conta em segundos.'}
              </p>
            </div>
          </div>

          <div className="mb-5 grid grid-cols-2 gap-1 rounded-xl border border-slate-800 bg-slate-950/60 p-1">
            {(['login', 'register'] as const).map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => switchMode(item)}
                className={`h-9 cursor-pointer rounded-lg text-xs font-bold transition-colors sm:h-8 ${
                  mode === item
                    ? 'bg-indigo-500 text-white shadow'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {item === 'login' ? 'Entrar' : 'Criar conta'}
              </button>
            ))}
          </div>

          <form onSubmit={handleSubmit} className="flex flex-col gap-3" noValidate>
            <label className="flex flex-col gap-1.5">
              <span className="text-[11px] font-semibold text-slate-300">Usuário</span>
              <input
                type="text"
                name="username"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                placeholder="seu-usuario"
                className="h-11 rounded-lg border border-slate-700 bg-slate-950/70 px-3 text-base text-slate-100 outline-none transition-colors placeholder:text-slate-600 focus:border-indigo-500 sm:h-10 sm:text-sm"
              />
            </label>

            <label className="flex flex-col gap-1.5">
              <span className="text-[11px] font-semibold text-slate-300">Senha</span>
              <input
                type="password"
                name="password"
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="mínimo de 8 caracteres"
                className="h-11 rounded-lg border border-slate-700 bg-slate-950/70 px-3 text-base text-slate-100 outline-none transition-colors placeholder:text-slate-600 focus:border-indigo-500 sm:h-10 sm:text-sm"
              />
            </label>

            {mode === 'register' && (
              <label className="flex flex-col gap-1.5">
                <span className="text-[11px] font-semibold text-slate-300">Confirmar senha</span>
                <input
                  type="password"
                  name="confirmPassword"
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(event) => setConfirmPassword(event.target.value)}
                  placeholder="repita a senha"
                  className="h-11 rounded-lg border border-slate-700 bg-slate-950/70 px-3 text-base text-slate-100 outline-none transition-colors placeholder:text-slate-600 focus:border-indigo-500 sm:h-10 sm:text-sm"
                />
              </label>
            )}

            {error && (
              <p
                role="alert"
                className="rounded-lg border border-red-900/60 bg-red-950/50 px-3 py-2 text-[11px] leading-relaxed text-red-200"
              >
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={busy}
              className="mt-1 inline-flex h-10 cursor-pointer items-center justify-center rounded-lg bg-linear-to-r from-indigo-500 to-cyan-500 text-sm font-bold text-white transition-[filter] hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy ? 'Aguarde...' : mode === 'login' ? 'Entrar' : 'Criar conta e entrar'}
            </button>
          </form>

          <p className="mt-4 text-center text-[11px] text-slate-500">
            {mode === 'login' ? 'Ainda não tem conta?' : 'Já tem uma conta?'}{' '}
            <button
              type="button"
              onClick={() => switchMode(mode === 'login' ? 'register' : 'login')}
              className="cursor-pointer font-semibold text-indigo-300 hover:text-indigo-200"
            >
              {mode === 'login' ? 'Criar conta' : 'Entrar'}
            </button>
          </p>

          <div className="mt-5 border-t border-slate-800 pt-4 text-center">
            <a
              href="/"
              className="text-[11px] font-semibold text-slate-400 transition-colors hover:text-slate-200"
            >
              ← VGC Project Hub
            </a>
          </div>
        </div>
      </div>
    );
  }

  return <>{children({ user, logout })}</>;
}

interface AccountButtonProps {
  user: AuthUser;
  onLogout: () => Promise<void>;
}

/** Menu compacto da conta (alterar senha e sair) para o cabeçalho dos apps. */
export function AccountButton({ user, onLogout }: AccountButtonProps) {
  const [open, setOpen] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className="relative shrink-0" ref={rootRef}>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="inline-flex h-8 w-8 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-900/70 px-0 text-[10px] font-semibold text-slate-300 transition-colors hover:border-slate-600 hover:text-white sm:w-auto sm:justify-start sm:px-2"
        title={`Conta de @${user.username}`}
        aria-label={`Conta de @${user.username}`}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-indigo-500/25 text-[9px] font-black text-indigo-200">
          {user.username.slice(0, 1).toUpperCase()}
        </span>
        <span className="hidden truncate sm:inline">@{user.username}</span>
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 top-full z-[80] mt-1.5 w-48 overflow-hidden rounded-xl border border-slate-700 bg-slate-900 shadow-2xl"
        >
          <div className="border-b border-slate-800 px-3 py-2">
            <p className="truncate text-[11px] font-bold text-slate-200">@{user.username}</p>
            <p className="text-[9px] text-slate-500">Dados vinculados à sua conta</p>
          </div>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              setShowPassword(true);
            }}
            className="flex w-full cursor-pointer items-center gap-2 px-3 py-2.5 text-left text-[11px] text-slate-300 transition-colors hover:bg-slate-800 hover:text-white sm:py-2"
          >
            Alterar senha
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              void onLogout();
            }}
            className="flex w-full cursor-pointer items-center gap-2 px-3 py-2.5 text-left text-[11px] text-red-300 transition-colors hover:bg-red-950/40 hover:text-red-200 sm:py-2"
          >
            Sair da conta
          </button>
        </div>
      )}

      {showPassword &&
        createPortal(
          <PasswordModal
            onClose={() => setShowPassword(false)}
            onSuccess={() => setShowPassword(false)}
          />,
          document.body,
        )}
    </div>
  );
}

function PasswordModal({ onClose, onSuccess }: { onClose: () => void; onSuccess: () => void }) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    if (!currentPassword || !newPassword) {
      setError('Preencha a senha atual e a nova senha.');
      return;
    }
    if (newPassword.length < 8) {
      setError('A nova senha precisa ter pelo menos 8 caracteres.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('As senhas não conferem.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/auth/password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const data = await readJsonResponse(res);
      if (!res.ok) {
        setError(errorMessage(data, 'Não foi possível alterar a senha.'));
        return;
      }
      onSuccess();
    } catch {
      setError('Não foi possível conectar ao servidor.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-sm rounded-2xl border border-slate-700 bg-slate-900 p-5 text-slate-100 shadow-2xl">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="text-sm font-bold text-white">Alterar senha</h2>
          <button
            type="button"
            onClick={onClose}
            className="cursor-pointer rounded-md px-2 py-1 text-xs text-slate-400 hover:bg-slate-800 hover:text-white"
            aria-label="Fechar"
          >
            ✕
          </button>
        </div>
        <form onSubmit={handleSubmit} className="flex flex-col gap-3" noValidate>
          <input
            type="password"
            autoComplete="current-password"
            placeholder="Senha atual"
            value={currentPassword}
            onChange={(event) => setCurrentPassword(event.target.value)}
            className="h-11 rounded-lg border border-slate-700 bg-slate-950/70 px-3 text-base text-slate-100 outline-none placeholder:text-slate-600 focus:border-indigo-500 sm:h-10 sm:text-sm"
          />
          <input
            type="password"
            autoComplete="new-password"
            placeholder="Nova senha (mínimo 8)"
            value={newPassword}
            onChange={(event) => setNewPassword(event.target.value)}
            className="h-11 rounded-lg border border-slate-700 bg-slate-950/70 px-3 text-base text-slate-100 outline-none placeholder:text-slate-600 focus:border-indigo-500 sm:h-10 sm:text-sm"
          />
          <input
            type="password"
            autoComplete="new-password"
            placeholder="Confirmar nova senha"
            value={confirmPassword}
            onChange={(event) => setConfirmPassword(event.target.value)}
            className="h-11 rounded-lg border border-slate-700 bg-slate-950/70 px-3 text-base text-slate-100 outline-none placeholder:text-slate-600 focus:border-indigo-500 sm:h-10 sm:text-sm"
          />
          {error && (
            <p
              role="alert"
              className="rounded-lg border border-red-900/60 bg-red-950/50 px-3 py-2 text-[11px] text-red-200"
            >
              {error}
            </p>
          )}
          <div className="mt-1 flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-9 cursor-pointer rounded-lg border border-slate-700 px-3 text-xs font-semibold text-slate-300 hover:bg-slate-800"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={busy}
              className="h-9 cursor-pointer rounded-lg bg-indigo-500 px-3 text-xs font-bold text-white hover:bg-indigo-400 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy ? 'Salvando...' : 'Salvar nova senha'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
