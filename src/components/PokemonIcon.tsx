import { getPokeIcon } from '../utils';

const PokemonIcon = ({ name, size = 24 }: { name: string; size?: number }) => (
  <img
    src={getPokeIcon(name)}
    alt={name}
    title={name}
    width={size}
    height={size}
    loading="lazy"
    className="shrink-0 object-contain"
    style={{ width: size, height: size }}
    onError={e => {
      e.currentTarget.src = 'https://r2.limitlesstcg.net/pokemon/gen9/unown.png';
    }}
  />
);

export default PokemonIcon;
