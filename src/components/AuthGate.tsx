import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { FormEvent, ReactNode } from 'react';
import { ArrowLeftIcon, BrandMark, CloseIcon, UserIcon } from './icons';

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
      <div className="flex min-h-dvh w-full items-center justify-center bg-ink-950 text-muted">
        <div className="flex flex-col items-center gap-3">
          <div className="h-7 w-7 animate-spin rounded-full border-2 border-ink-700 border-t-accent" />
          <p className="text-xs font-medium">Verificando sessão…</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="flex min-h-dvh w-full items-center justify-center bg-ink-950 p-4 text-paper">
        <div className="w-full max-w-sm rounded-xl border border-ink-700 bg-ink-900 p-4 sm:p-6">
          <div className="mb-4 flex items-center gap-3 sm:mb-5">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-accent text-on-accent">
              <BrandMark className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <h1 className="truncate font-display text-xl font-semibold leading-none text-paper">
                {appName}
              </h1>
              <p className="mt-1 text-xs text-muted">
                {mode === 'login'
                  ? 'Entre para acessar seus canais e favoritos.'
                  : 'Crie uma conta para salvar seus canais e favoritos.'}
              </p>
            </div>
          </div>

          <div className="mb-4 grid grid-cols-2 gap-1 rounded-lg border border-ink-700 bg-ink-950 p-1 sm:mb-5">
            {(['login', 'register'] as const).map(item => (
              <button
                key={item}
                type="button"
                onClick={() => switchMode(item)}
                className={`h-9 cursor-pointer rounded-md text-xs font-semibold transition-colors sm:h-8 ${
                  mode === item
                    ? 'bg-ink-800 text-paper'
                    : 'text-muted hover:text-paper'
                }`}
              >
                {item === 'login' ? 'Entrar' : 'Criar conta'}
              </button>
            ))}
          </div>

          <form onSubmit={handleSubmit} className="flex flex-col gap-2.5 sm:gap-3" noValidate>
            <label className="flex flex-col gap-1.5">
              <span className="text-[11px] font-medium text-paper-dim">Usuário</span>
              <input
                type="text"
                name="username"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                value={username}
                onChange={event => setUsername(event.target.value)}
                placeholder="seu-usuario"
                className="h-11 rounded-md border border-ink-700 bg-ink-950 px-3 text-base text-paper outline-none transition-colors placeholder:text-faint focus:border-accent sm:h-10 sm:text-sm"
              />
            </label>

            <label className="flex flex-col gap-1.5">
              <span className="text-[11px] font-medium text-paper-dim">Senha</span>
              <input
                type="password"
                name="password"
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                value={password}
                onChange={event => setPassword(event.target.value)}
                placeholder="mínimo de 8 caracteres"
                className="h-11 rounded-md border border-ink-700 bg-ink-950 px-3 text-base text-paper outline-none transition-colors placeholder:text-faint focus:border-accent sm:h-10 sm:text-sm"
              />
            </label>

            {mode === 'register' && (
              <label className="flex flex-col gap-1.5">
                <span className="text-[11px] font-medium text-paper-dim">Confirmar senha</span>
                <input
                  type="password"
                  name="confirmPassword"
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={event => setConfirmPassword(event.target.value)}
                  placeholder="repita a senha"
                  className="h-11 rounded-md border border-ink-700 bg-ink-950 px-3 text-base text-paper outline-none transition-colors placeholder:text-faint focus:border-accent sm:h-10 sm:text-sm"
                />
              </label>
            )}

            {error && (
              <p
                role="alert"
                className="rounded-md border border-danger/40 bg-ink-850 px-3 py-2 text-[11px] leading-relaxed text-danger"
              >
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={busy}
              className="mt-1 inline-flex h-11 cursor-pointer items-center justify-center rounded-md bg-accent text-sm font-semibold text-on-accent transition-colors hover:bg-accent-soft disabled:cursor-not-allowed disabled:opacity-50 sm:h-10"
            >
              {busy ? 'Aguarde…' : mode === 'login' ? 'Entrar' : 'Criar conta e entrar'}
            </button>
          </form>

          <p className="mt-3 text-center text-[11px] text-muted sm:mt-4">
            {mode === 'login' ? 'Ainda não tem conta?' : 'Já tem uma conta?'}{' '}
            <button
              type="button"
              onClick={() => switchMode(mode === 'login' ? 'register' : 'login')}
              className="cursor-pointer font-semibold text-link transition-colors hover:text-link-soft"
            >
              {mode === 'login' ? 'Criar conta' : 'Entrar'}
            </button>
          </p>

          <div className="mt-3 border-t border-ink-800 pt-3 text-center sm:mt-5 sm:pt-4">
            <a
              href="/"
              className="inline-flex items-center gap-1.5 text-[11px] font-medium text-muted transition-colors hover:text-paper"
            >
              <ArrowLeftIcon className="h-3 w-3" />
              VGC Project Hub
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
        onClick={() => setOpen(value => !value)}
        className="inline-flex h-9 w-9 cursor-pointer items-center justify-center gap-1.5 rounded-md border border-ink-700 bg-ink-850 px-0 text-[11px] font-medium text-paper-dim transition-colors hover:border-ink-600 hover:bg-ink-800 hover:text-paper sm:h-8 sm:w-auto sm:justify-start sm:px-2"
        title={`Conta de @${user.username}`}
        aria-label={`Conta de @${user.username}`}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <UserIcon className="h-4 w-4 shrink-0" />
        <span className="hidden truncate sm:inline">@{user.username}</span>
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 top-full z-[80] mt-1.5 w-48 overflow-hidden rounded-lg border border-ink-700 bg-ink-900"
        >
          <div className="border-b border-ink-800 px-3 py-2">
            <p className="truncate text-[11px] font-semibold text-paper">@{user.username}</p>
            <p className="mt-0.5 text-[10px] text-muted">Canais e favoritos desta conta</p>
          </div>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              setShowPassword(true);
            }}
            className="flex w-full cursor-pointer items-center gap-2 px-3 py-2.5 text-left text-[11px] text-paper-dim transition-colors hover:bg-ink-800 hover:text-paper sm:py-2"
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
            className="flex w-full cursor-pointer items-center gap-2 px-3 py-2.5 text-left text-[11px] text-danger transition-colors hover:bg-danger/10 sm:py-2"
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
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/75 p-4"
      onPointerDown={event => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-sm rounded-xl border border-ink-700 bg-ink-900 p-5 text-paper">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-paper">Alterar senha</h2>
          <button
            type="button"
            onClick={onClose}
            className="grid h-9 w-9 cursor-pointer place-items-center rounded-md text-muted transition-colors hover:bg-ink-800 hover:text-paper"
            aria-label="Fechar"
          >
            <CloseIcon className="h-4 w-4" />
          </button>
        </div>
        <form onSubmit={handleSubmit} className="flex flex-col gap-3" noValidate>
          <input
            type="password"
            autoComplete="current-password"
            placeholder="Senha atual"
            value={currentPassword}
            onChange={event => setCurrentPassword(event.target.value)}
            className="h-11 rounded-md border border-ink-700 bg-ink-950 px-3 text-base text-paper outline-none transition-colors placeholder:text-faint focus:border-accent sm:h-10 sm:text-sm"
          />
          <input
            type="password"
            autoComplete="new-password"
            placeholder="Nova senha (mínimo 8)"
            value={newPassword}
            onChange={event => setNewPassword(event.target.value)}
            className="h-11 rounded-md border border-ink-700 bg-ink-950 px-3 text-base text-paper outline-none transition-colors placeholder:text-faint focus:border-accent sm:h-10 sm:text-sm"
          />
          <input
            type="password"
            autoComplete="new-password"
            placeholder="Confirmar nova senha"
            value={confirmPassword}
            onChange={event => setConfirmPassword(event.target.value)}
            className="h-11 rounded-md border border-ink-700 bg-ink-950 px-3 text-base text-paper outline-none transition-colors placeholder:text-faint focus:border-accent sm:h-10 sm:text-sm"
          />
          {error && (
            <p
              role="alert"
              className="rounded-md border border-danger/40 bg-ink-850 px-3 py-2 text-[11px] text-danger"
            >
              {error}
            </p>
          )}
          <div className="mt-1 flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-10 cursor-pointer rounded-md border border-ink-600 px-3 text-xs font-semibold text-paper-dim transition-colors hover:bg-ink-800 hover:text-paper"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={busy}
              className="h-10 cursor-pointer rounded-md bg-accent px-3 text-xs font-semibold text-on-accent transition-colors hover:bg-accent-soft disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy ? 'Salvando…' : 'Salvar nova senha'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
