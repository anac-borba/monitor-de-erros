export function parseUA(ua: string | undefined): { browser: string; os: string } {
  const s = ua || "";
  const v = (re: RegExp) => s.match(re)?.[1]?.split(".")[0] ?? "";
  const browser = /Edg\//.test(s) ? "Edge " + v(/Edg\/([\d.]+)/)
    : /Firefox\//.test(s) ? "Firefox " + v(/Firefox\/([\d.]+)/)
    : /Chrome\//.test(s) ? "Chrome " + v(/Chrome\/([\d.]+)/)
    : /Safari\//.test(s) ? "Safari " + v(/Version\/([\d.]+)/)
    : "Outro";
  const os = /iPhone|iPad/.test(s) ? "iOS" : /Android/.test(s) ? "Android" : /Mac OS X/.test(s) ? "macOS"
    : /Windows/.test(s) ? "Windows" : /Linux/.test(s) ? "Linux" : "Outro";
  return { browser: browser.trim(), os };
}
