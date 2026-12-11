/** Teste rápido com a descrição de exemplo do usuário. */
import { extractRefs } from '../lib/extract';

const sample = [
  'J71RJ9N7D8',
  'Criador da Equipe: https://x.com/queirozeco',
  'Paste: https://pokepast.es/9002e5c63c4bc0ba',
  'Créditos da miniatura: https://x.com/OmgItsBarry_',
].join('\r\n');

console.log(JSON.stringify(extractRefs(sample), null, 2));
