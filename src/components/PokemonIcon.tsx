import { getPokeIcon } from '../utils';

interface PokemonIconProps {
  name: string;
  size?: number;
}

const PokemonIcon = ({ name, size = 24 }: PokemonIconProps) => (
  <img
    src={getPokeIcon(name)}
    alt={name}
    title={name}
    width={size}
    height={size}
    loading="lazy"
    className="object-contain filter drop-shadow-md shrink-0"
    style={{ width: size, height: size }}
    onError={e => {
      e.currentTarget.src = 'https://r2.limitlesstcg.net/pokemon/gen9/unown.png';
    }}
  />
);

export default PokemonIcon;
