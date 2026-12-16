/**
 * Autenticação do VGC Project Hub (compartilhada por my-teams e channel-teams).
 *
 * - Contas e sessões ficam no Upstash Redis (namespace `vgc_auth_*`), o mesmo
 *   banco já usado pelos apps enquanto o fallback do Marketplace estiver ativo.
 * - A senha é guardada com scrypt + sal aleatório; nunca em texto puro.
 * - A sessão é um token aleatório em cookie HttpOnly, SameSite=Lax, com 30 dias
 *   de validade. O cookie tem Path=/ para valer nos dois apps do Hub (SSO).
 * - Sem Upstash configurado (modo local de desenvolvimento) usa memória.
 */
import { Redis } from '@upstash/redis';
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

export interface AuthUser {
  username: string;
  createdAt: string;
}

interface StoredUser extends AuthUser {
  passwordHash: string;
}

interface StoredSession {
  username: string;
  createdAt: string;
}

export interface AuthRequest {
  method?: string;
  headers?: Record<string, string | string[] | undefined>;
  body?: unknown;
}

export interface AuthResponse {
  status(code: number): AuthResponse;
  json(body: unknown): unknown;
  setHeader?(name: string, value: string): unknown;
}

const COOKIE_NAME = 'vgc_session';
const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;
const USER_KEY_PREFIX = 'vgc_auth_user:';
const SESSION_KEY_PREFIX = 'vgc_auth_session:';
const USER_INDEX_KEY = 'vgc_auth_users';
const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{2,31}$/;
const PASSWORD_MIN = 8;
const PASSWORD_MAX = 200;

let redisClient: Redis | null = null;

function getRedis(): Redis | null {
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (!url || !token) return null;
  if (!redisClient) redisClient = new Redis({ url, token });
  return redisClient;
}

// Fallback apenas para desenvolvimento local sem Upstash (some ao reiniciar).
const memory = new Map<string, { value: string; expiresAt?: number }>();
const MEMORY_MAX_KEYS = 1000;

interface AuthStore {
  get<T>(key: string): Promise<T | null>;
  set(key: string, value: unknown, opts?: { nx?: boolean; ex?: number }): Promise<boolean>;
  del(key: string): Promise<void>;
}

function parseStored<T>(value: unknown): T | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') {
    try {
      return JSON.parse(value) as T;
    } catch {
      return value as unknown as T;
    }
  }
  return value as T;
}

const authStore: AuthStore = {
  async get<T>(key: string) {
    const redis = getRedis();
    if (redis) {
      const value = await redis.get(key);
      return parseStored<T>(value);
    }
    const entry = memory.get(key);
    if (!entry) return null;
    if (entry.expiresAt && entry.expiresAt <= Date.now()) {
      memory.delete(key);
      return null;
    }
    return parseStored<T>(entry.value);
  },
  async set(key: string, value: unknown, opts?: { nx?: boolean; ex?: number }) {
    const serialized = JSON.stringify(value);
    const redis = getRedis();
    if (redis) {
      if (opts?.nx) {
        const result = opts.ex
          ? await redis.set(key, serialized, { nx: true, ex: opts.ex })
          : await redis.set(key, serialized, { nx: true });
        return result === 'OK';
      }
      if (opts?.ex) await redis.set(key, serialized, { ex: opts.ex });
      else await redis.set(key, serialized);
      return true;
    }
    const existing = memory.get(key);
    const alive = existing && (!existing.expiresAt || existing.expiresAt > Date.now());
    if (opts?.nx && alive) return false;
    if (memory.size >= MEMORY_MAX_KEYS) {
      const oldest = memory.keys().next().value;
      if (oldest !== undefined) memory.delete(oldest);
    }
    memory.set(key, {
      value: serialized,
      ...(opts?.ex ? { expiresAt: Date.now() + opts.ex * 1000 } : {}),
    });
    return true;
  },
  async del(key: string) {
    const redis = getRedis();
    if (redis) {
      await redis.del(key);
      return;
    }
    memory.delete(key);
  },
};

function headerValue(req: AuthRequest, name: string): string {
  const raw = req.headers?.[name.toLowerCase()] ?? req.headers?.[name];
  if (Array.isArray(raw)) return raw[0] ?? '';
  return typeof raw === 'string' ? raw : '';
}

function parseCookies(req: AuthRequest): Record<string, string> {
  const header = headerValue(req, 'cookie');
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    const name = part.slice(0, index).trim();
    if (!name) continue;
    try {
      out[name] = decodeURIComponent(part.slice(index + 1).trim());
    } catch {
      out[name] = part.slice(index + 1).trim();
    }
  }
  return out;
}

function isSecure(req: AuthRequest): boolean {
  const proto = headerValue(req, 'x-forwarded-proto').split(',')[0]?.trim();
  return proto === 'https' || process.env.VERCEL === '1' || process.env.NODE_ENV === 'production';
}

function buildCookie(req: AuthRequest, value: string, maxAge: number): string {
  const parts = [
    `${COOKIE_NAME}=${value}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAge}`,
  ];
  if (maxAge <= 0) parts.push('Expires=Thu, 01 Jan 1970 00:00:00 GMT');
  if (isSecure(req)) parts.push('Secure');
  return parts.join('; ');
}

function sendSessionCookie(req: AuthRequest, res: AuthResponse, token: string) {
  res.setHeader?.('Set-Cookie', buildCookie(req, token, SESSION_TTL_SECONDS));
}

function clearSessionCookie(req: AuthRequest, res: AuthResponse) {
  res.setHeader?.('Set-Cookie', buildCookie(req, '', 0));
}

function publicUser(user: StoredUser): AuthUser {
  return { username: user.username, createdAt: user.createdAt };
}

function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 64);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

function verifyPassword(password: string, storedHash: string): boolean {
  const [scheme, saltHex, hashHex] = storedHash.split('$');
  if (scheme !== 'scrypt' || !saltHex || !hashHex) return false;
  try {
    const salt = Buffer.from(saltHex, 'hex');
    const expected = Buffer.from(hashHex, 'hex');
    if (expected.length === 0) return false;
    const actual = scryptSync(password, salt, expected.length);
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

function normalizeUsername(value: unknown): string {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function readBody(req: AuthRequest): Record<string, unknown> {
  let body = req.body;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      body = {};
    }
  }
  return body && typeof body === 'object' && !Array.isArray(body)
    ? (body as Record<string, unknown>)
    : {};
}

function validateCredentials(username: string, password: string): string | null {
  if (!USERNAME_RE.test(username)) {
    return 'Usuário inválido. Use de 3 a 32 caracteres: letras minúsculas, números, ponto, hífen ou sublinhado.';
  }
  if (password.length < PASSWORD_MIN) {
    return `A senha precisa ter pelo menos ${PASSWORD_MIN} caracteres.`;
  }
  if (password.length > PASSWORD_MAX) {
    return 'A senha é muito longa.';
  }
  return null;
}

async function findUser(username: string): Promise<StoredUser | null> {
  return authStore.get<StoredUser>(`${USER_KEY_PREFIX}${username}`);
}

/** Lista de usuários cadastrados (usada pelo cron para sincronizar cada conta). */
export async function listUsernames(): Promise<string[]> {
  const index = (await authStore.get<unknown>(USER_INDEX_KEY)) ?? [];
  if (!Array.isArray(index)) return [];
  return [...new Set(index.filter((name): name is string => typeof name === 'string' && USERNAME_RE.test(name)))];
}

async function addUsernameToIndex(username: string): Promise<void> {
  const usernames = await listUsernames();
  if (usernames.includes(username)) return;
  usernames.push(username);
  usernames.sort();
  await authStore.set(USER_INDEX_KEY, usernames);
}

async function createSession(username: string): Promise<string> {
  const token = randomBytes(32).toString('hex');
  await authStore.set(
    `${SESSION_KEY_PREFIX}${token}`,
    { username, createdAt: new Date().toISOString() } satisfies StoredSession,
    { ex: SESSION_TTL_SECONDS },
  );
  return token;
}

function getSessionToken(req: AuthRequest): string {
  return parseCookies(req)[COOKIE_NAME] ?? '';
}

export async function getAuthenticatedUser(req: AuthRequest): Promise<AuthUser | null> {
  const token = getSessionToken(req);
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
  const session = await authStore.get<StoredSession>(`${SESSION_KEY_PREFIX}${token}`);
  if (!session || typeof session.username !== 'string') return null;
  const user = await findUser(session.username);
  return user ? publicUser(user) : null;
}

/** Devolve o usuário autenticado ou responde 401 e devolve null. */
export async function requireUser(req: AuthRequest, res: AuthResponse): Promise<AuthUser | null> {
  const user = await getAuthenticatedUser(req);
  if (!user) {
    res.status(401).json({ error: 'Não autenticado.' });
    return null;
  }
  return user;
}

/** POST /api/auth/register — cria conta e já inicia a sessão. */
export async function handleRegister(req: AuthRequest, res: AuthResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  try {
    const body = readBody(req);
    const username = normalizeUsername(body.username);
    const password = typeof body.password === 'string' ? body.password : '';
    const invalid = validateCredentials(username, password);
    if (invalid) return res.status(400).json({ error: invalid });

    if (await findUser(username)) {
      return res.status(409).json({ error: 'Esse usuário já existe.' });
    }

    const now = new Date().toISOString();
    const user: StoredUser = { username, passwordHash: hashPassword(password), createdAt: now };
    const created = await authStore.set(`${USER_KEY_PREFIX}${username}`, user, { nx: true });
    if (!created) return res.status(409).json({ error: 'Esse usuário já existe.' });
    await addUsernameToIndex(username);

    const token = await createSession(username);
    sendSessionCookie(req, res, token);
    return res.status(201).json({ ok: true, user: publicUser(user) });
  } catch (error) {
    console.error('Erro em /api/auth/register:', error);
    return res.status(500).json({ error: 'Não foi possível criar a conta.' });
  }
}

/** POST /api/auth/login — valida usuário/senha e inicia a sessão. */
export async function handleLogin(req: AuthRequest, res: AuthResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  try {
    const body = readBody(req);
    const username = normalizeUsername(body.username);
    const password = typeof body.password === 'string' ? body.password : '';
    if (!username || !password) {
      return res.status(400).json({ error: 'Informe usuário e senha.' });
    }

    const user = await findUser(username);
    // Executa o scrypt mesmo sem usuário para não vazar existência por timing.
    const hash = user?.passwordHash ?? `scrypt$${'00'.repeat(16)}$${'00'.repeat(64)}`;
    const valid = verifyPassword(password, hash);
    if (!user || !valid) {
      return res.status(401).json({ error: 'Usuário ou senha inválidos.' });
    }

    const token = await createSession(user.username);
    sendSessionCookie(req, res, token);
    return res.status(200).json({ ok: true, user: publicUser(user) });
  } catch (error) {
    console.error('Erro em /api/auth/login:', error);
    return res.status(500).json({ error: 'Não foi possível entrar agora.' });
  }
}

/** GET /api/auth/me — usuário da sessão atual. */
export async function handleMe(req: AuthRequest, res: AuthResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      clearSessionCookie(req, res);
      return res.status(401).json({ error: 'Não autenticado.' });
    }
    return res.status(200).json({ user });
  } catch (error) {
    console.error('Erro em /api/auth/me:', error);
    return res.status(500).json({ error: 'Não foi possível verificar a sessão.' });
  }
}

/** POST /api/auth/logout — encerra a sessão e limpa o cookie. */
export async function handleLogout(req: AuthRequest, res: AuthResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  try {
    const token = getSessionToken(req);
    if (token && /^[a-f0-9]{64}$/.test(token)) {
      await authStore.del(`${SESSION_KEY_PREFIX}${token}`);
    }
    clearSessionCookie(req, res);
    return res.status(200).json({ ok: true });
  } catch (error) {
    console.error('Erro em /api/auth/logout:', error);
    clearSessionCookie(req, res);
    return res.status(200).json({ ok: true });
  }
}

/** POST /api/auth/password — troca a senha do usuário autenticado. */
export async function handlePassword(req: AuthRequest, res: AuthResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  try {
    const current = await getAuthenticatedUser(req);
    if (!current) return res.status(401).json({ error: 'Não autenticado.' });
    const body = readBody(req);
    const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
    if (!currentPassword || !newPassword) {
      return res.status(400).json({ error: 'Informe a senha atual e a nova senha.' });
    }
    if (newPassword.length < PASSWORD_MIN) {
      return res.status(400).json({ error: `A nova senha precisa ter pelo menos ${PASSWORD_MIN} caracteres.` });
    }
    if (newPassword.length > PASSWORD_MAX) {
      return res.status(400).json({ error: 'A nova senha é muito longa.' });
    }
    const user = await findUser(current.username);
    if (!user || !verifyPassword(currentPassword, user.passwordHash)) {
      return res.status(401).json({ error: 'Senha atual incorreta.' });
    }
    await authStore.set(`${USER_KEY_PREFIX}${user.username}`, {
      ...user,
      passwordHash: hashPassword(newPassword),
    } satisfies StoredUser);
    return res.status(200).json({ ok: true });
  } catch (error) {
    console.error('Erro em /api/auth/password:', error);
    return res.status(500).json({ error: 'Não foi possível alterar a senha.' });
  }
}
