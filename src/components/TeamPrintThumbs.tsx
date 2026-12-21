import { useState } from 'react';
import { frameShortLabel, frameUrl } from '../utils';

interface TeamPrintThumbsProps {
  images: string[];
  /** 'card' mostra 2 prints grandes no card; 'mini' mostra miniaturas em listas. */
  variant?: 'card' | 'mini';
}

/**
 * Miniaturas dos prints extraídos do vídeo.
 *
 * - `mini`: usadas nas linhas do feed/favoritos; o clique segue para a linha
 *   e abre o painel do time (não abre a imagem em nova aba).
 * - `card`: imagens maiores fora de uma linha clicável, abrem em nova aba.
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
          <span
            key={url}
            title={`Print ${frameShortLabel(url)}: clique para abrir o time`}
            className="relative block w-16 shrink-0 overflow-hidden rounded-md border border-ink-700 bg-ink-950 transition-colors hover:border-accent/50"
          >
            <img
              src={frameUrl(url)}
              alt={`Print ${frameShortLabel(url)}`}
              loading="lazy"
              className="aspect-video w-full object-cover"
              onError={() => markFailed(url)}
            />
            <span className="absolute bottom-0.5 left-0.5 rounded-sm bg-ink-950/85 px-1 text-[8px] font-medium leading-4 text-paper-dim">
              {frameShortLabel(url)}
            </span>
          </span>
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
          className="relative block overflow-hidden rounded-md border border-ink-700 bg-ink-950 transition-colors hover:border-accent/50"
          title={`Abrir print (${frameShortLabel(url)}) em tamanho cheio`}
        >
          <img
            src={frameUrl(url)}
            alt={`Print ${frameShortLabel(url)}`}
            loading="lazy"
            className="aspect-video w-full object-cover"
            onError={() => markFailed(url)}
          />
          <span className="absolute bottom-1.5 left-1.5 rounded-sm bg-ink-950/85 px-1.5 py-0.5 text-[9px] font-medium text-paper-dim">
            {frameShortLabel(url)}
          </span>
        </a>
      ))}
    </div>
  );
};

export default TeamPrintThumbs;
