// Remove dados pessoais antes de gravar (LGPD): e-mail, CPF, cartão, tokens e parâmetros sensíveis de URL.
const RULES: Array<[RegExp, string]> = [
  [/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]+/g, "[token]"],
  [/\b(?:bearer|token)\s+[A-Za-z0-9._~+/-]{16,}=*/gi, "[token]"],
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[e-mail]"],
  [/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g, "[cpf]"],
  [/\b(?:\d[ -]?){13,19}\b/g, "[cartão]"],
  [/([?&](?:token|access_token|key|api_key|secret|password|senha|auth|code|session)=)[^&#\s]*/gi, "$1[removido]"],
];

export function scrub(text: string): string;
export function scrub(text: string | undefined | null): string | undefined;
export function scrub(text: string | undefined | null): string | undefined {
  if (text == null) return undefined;
  let s = String(text);
  for (const [re, to] of RULES) s = s.replace(re, to);
  return s;
}
