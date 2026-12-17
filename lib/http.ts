/** Tipos mínimos para handlers no estilo Vercel Node Functions. */
export interface ApiRequest {
  method?: string;
  query?: Record<string, string | string[] | undefined>;
  body?: unknown;
  headers: Record<string, string | string[] | undefined>;
}

export interface ApiResponse {
  status(code: number): ApiResponse;
  json(body: unknown): void;
  send(body: Buffer | string): void;
  setHeader?(name: string, value: string): unknown;
}
