/**
 * Armazenamento dos prints extraídos do vídeo.
 *
 * - PRODUÇÃO (Upstash configurado): os JPEGs ficam no Upstash em
 *   `vgc_frame:<arquivo>` (base64) e o índice no Set `vgc_frames`. O runtime
 *   serverless não tem filesystem persistente — por isso os prints precisam
 *   morar fora de `public/frames`.
 * - LOCAL (sem Upstash): continua gravando em `public/frames/` como antes.
 *
 * Os arquivos são globais (o nome deriva do videoId), então contas diferentes
 * compartilham o mesmo print sem duplicar bytes no banco.
 */
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { getUpstashClient, isUpstashConfigured } from './redis';

const LOCAL_FRAMES_DIR = resolve(process.cwd(), 'public/frames');
const FRAME_KEY_PREFIX = 'vgc_frame:';
const FRAME_INDEX_KEY = 'vgc_frames';
/** Nome seguro: sem barras nem `..` (videoId + sufixo -moves/-stats + .jpg). */
const FRAME_NAME_RE = /^[A-Za-z0-9_-][A-Za-z0-9._-]*\.jpg$/;
/**
 * Upstash REST aceita até ~1 MB por request; base64 de JPEG 720p fica em
 * ~200–270 KB. Acima disso é mais seguro falhar do que truncar o valor.
 */
const MAX_REMOTE_FRAME_BYTES = 700_000;

let frameIndex: Set<string> | null = null;

export function isValidFrameName(name: string): boolean {
  return FRAME_NAME_RE.test(name);
}

export function remoteFramesEnabled(): boolean {
  return isUpstashConfigured();
}

/** Pasta de trabalho do ffmpeg (persistente no local, `/tmp` na Vercel). */
export function framesWorkDir(): string {
  return remoteFramesEnabled() ? resolve(tmpdir(), 'vgc-frames') : LOCAL_FRAMES_DIR;
}

/** Relê o índice de prints existentes (Upstash Set ou arquivos locais). */
export async function refreshFrameIndex(): Promise<void> {
  if (remoteFramesEnabled()) {
    const redis = getUpstashClient();
    const names = await redis.smembers(FRAME_INDEX_KEY);
    frameIndex = new Set(
      (Array.isArray(names) ? names : []).filter(
        (name): name is string => typeof name === 'string' && isValidFrameName(name)
      )
    );
    return;
  }
  mkdirSync(LOCAL_FRAMES_DIR, { recursive: true });
  frameIndex = new Set(readdirSync(LOCAL_FRAMES_DIR).filter(isValidFrameName));
}

export async function ensureFrameIndexLoaded(): Promise<void> {
  if (!frameIndex) await refreshFrameIndex();
}

/** Checagem síncrona (caller precisa ter carregado o índice antes). */
export function frameExists(name: string): boolean {
  if (!isValidFrameName(name)) return false;
  if (frameIndex?.has(name)) return true;
  if (!remoteFramesEnabled()) return existsSync(resolve(LOCAL_FRAMES_DIR, name));
  return false;
}

export function frameImageUrl(name: string): string {
  return `/frames/${name}`;
}

export async function readFrame(name: string): Promise<Buffer | null> {
  if (!isValidFrameName(name)) return null;
  if (remoteFramesEnabled()) {
    const redis = getUpstashClient();
    const data = await redis.get<string>(FRAME_KEY_PREFIX + name);
    if (typeof data !== 'string' || data.length === 0) return null;
    return Buffer.from(data, 'base64');
  }
  try {
    return readFileSync(resolve(LOCAL_FRAMES_DIR, name));
  } catch {
    return null;
  }
}

export async function writeFrame(name: string, buffer: Buffer): Promise<void> {
  if (!isValidFrameName(name)) throw new Error(`Nome de print inválido: ${name}`);
  if (remoteFramesEnabled()) {
    if (buffer.length > MAX_REMOTE_FRAME_BYTES) {
      throw new Error(`Print muito grande (${buffer.length} bytes).`);
    }
    const redis = getUpstashClient();
    await redis.set(FRAME_KEY_PREFIX + name, buffer.toString('base64'));
    await redis.sadd(FRAME_INDEX_KEY, name);
  } else {
    mkdirSync(LOCAL_FRAMES_DIR, { recursive: true });
    writeFileSync(resolve(LOCAL_FRAMES_DIR, name), buffer);
  }
  if (frameIndex) frameIndex.add(name);
  else frameIndex = new Set([name]);
}

/**
 * Persiste um arquivo recém-gerado pelo ffmpeg.
 * No modo local ele já está em `public/frames`; na Vercel vai para o Upstash
 * e o temporário em `/tmp` é apagado.
 */
export async function commitFrameFile(name: string, filePath: string): Promise<void> {
  if (remoteFramesEnabled()) {
    const buffer = readFileSync(filePath);
    await writeFrame(name, buffer);
    rmSync(filePath, { force: true });
    return;
  }
  if (!frameExists(name)) {
    throw new Error(`Arquivo de print não encontrado: ${filePath}`);
  }
  if (!frameIndex) frameIndex = new Set([name]);
  else frameIndex.add(name);
}

export async function deleteFrame(name: string): Promise<void> {
  if (!isValidFrameName(name)) return;
  if (remoteFramesEnabled()) {
    const redis = getUpstashClient();
    await redis.del(FRAME_KEY_PREFIX + name);
    await redis.srem(FRAME_INDEX_KEY, name);
    rmSync(resolve(framesWorkDir(), name), { force: true });
  } else {
    rmSync(resolve(LOCAL_FRAMES_DIR, name), { force: true });
  }
  frameIndex?.delete(name);
}
