import { createHmac, timingSafeEqual } from "node:crypto";

const calcular = (corpo: string, hora: string, segredo: string) => "sha256=" + createHmac("sha256", segredo).update(`${hora}.${corpo}`).digest("hex");

/** Cabeçalhos que provam que o aviso saiu deste monitor. A hora entra na conta para um aviso antigo não poder ser reenviado. */
export function assinar(corpo: string, segredo: string, agora = Date.now()): Record<string, string> {
  const hora = String(Math.floor(agora / 1000));
  return { "X-Monitor-Timestamp": hora, "X-Monitor-Signature": calcular(corpo, hora, segredo) };
}

/** Para quem recebe: confere a assinatura do corpo cru e recusa avisos com mais de 5 minutos. */
export function conferir(corpo: string, hora: string | undefined, assinatura: string | undefined, segredo: string, agora = Date.now()): boolean {
  if (!hora || !assinatura || !/^\d{1,12}$/.test(hora) || Math.abs(agora / 1000 - Number(hora)) > 300) return false;
  const a = Buffer.from(assinatura), b = Buffer.from(calcular(corpo, hora, segredo));
  return a.length === b.length && timingSafeEqual(a, b);
}
