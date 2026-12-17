import { useState } from 'react';
import { frameShortLabel, frameUrl } from '../utils';

interface TeamPrintThumbsProps {
  images: string[];
  /** 'card' mostra 2 prints grandes no card; 'mini' mostra miniaturas em listas. */
  variant?: 'card' | 'mini';
}

/**
 * Miniaturas dos prints extraídos do vídeo. Cada print abre em tamanho cheio
 * em nova aba. Se uma imagem falhar, o espaço é simplesmente omitido.
 */
const TeamPrintThumbs = ({ images, variant = 'card' }: TeamPrintThumbsProps) => {
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set());
  const visible = images.filter(url => !failed.has(url));

  if (visible.length === 0) return null;

  const markFailed = (url: string) => {
    setFailed(prev => new Set(prev).add(url));
  };

  if (variant === 'mini') {
    return (
      <div className="flex items-center gap-1.5">
        {visible.map(url => (
          <a
            key={url}
            href={frameUrl(url)}
            target="_blank"
            rel="noreferrer"
            onClick={e => e.stopPropagation()}
            className="group/print relative block w-16 shrink-0 overflow-hidden rounded-md border border-ink-700/80 bg-ink-950 transition-colors hover:border-accent/50"
            title={`Abrir print (${frameShortLabel(url)}) em tamanho cheio`}
          >
            <img
              src={frameUrl(url)}
              alt={`Print ${frameShortLabel(url)}`}
              loading="lazy"
              className="aspect-video w-full object-cover transition-transform duration-300 group-hover/print:scale-105"
              onError={() => markFailed(url)}
            />
            <span className="absolute bottom-0.5 left-0.5 rounded bg-black/75 px-1 text-[7px] font-bold uppercase tracking-wide text-slate-300 backdrop-blur-sm">
              {frameShortLabel(url)}
            </span>
          </a>
        ))}
      </div>
    );
  }

  return (
    <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${Math.min(visible.length, 2)}, minmax(0, 1fr))` }}>
      {visible.map(url => (
        <a
          key={url}
          href={frameUrl(url)}
          target="_blank"
          rel="noreferrer"
          onClick={e => e.stopPropagation()}
          className="group/print relative block overflow-hidden rounded-lg border border-ink-700/80 bg-ink-950 transition-colors hover:border-accent/50"
          title={`Abrir print (${frameShortLabel(url)}) em tamanho cheio`}
        >
          <img
            src={frameUrl(url)}
            alt={`Print ${frameShortLabel(url)}`}
            loading="lazy"
            className="aspect-video w-full object-cover transition-transform duration-300 group-hover/print:scale-[1.04]"
            onError={() => markFailed(url)}
          />
          <span className="absolute inset-0 bg-linear-to-t from-black/55 via-transparent to-transparent" />
          <span className="absolute bottom-1.5 left-1.5 rounded-md border border-white/10 bg-black/65 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-slate-200 backdrop-blur-sm">
            {frameShortLabel(url)}
          </span>
        </a>
      ))}
    </div>
  );
};

export default TeamPrintThumbs;
