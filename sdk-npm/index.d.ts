export interface InitOptions {
  /** https://YOUR-MONITOR/api/PROJECT-KEY/events */
  endpoint: string;
  /** Version of your site, used to spot regressions. */
  release?: string;
  /** An id for the current user (no personal data). */
  user?: string;
  /** Send only the error type, the message without quoted text and the code location: no breadcrumbs, visitor id, query or hash. Default false. */
  private?: boolean;
  /** Measures page speed (LCP, CLS, INP, TTFB) and sends only the numbers, once per visit. */
  speed?: boolean;
  /** Fraction of errors to send, 0..1. Default 1. */
  sampleRate?: number;
}
export interface MonitorApi {
  init(options: InitOptions): void;
  capture(error: unknown): void;
  breadcrumb(kind: string, text: string): void;
  setUser(id: string): void;
}
export declare const Monitor: MonitorApi;
export declare const init: MonitorApi['init'];
export declare const capture: MonitorApi['capture'];
export declare const breadcrumb: MonitorApi['breadcrumb'];
export declare const setUser: MonitorApi['setUser'];
export default Monitor;
