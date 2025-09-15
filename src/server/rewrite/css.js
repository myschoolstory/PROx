export function rewriteCss(css, baseUrl, buildProxiedUrl) {
  // Very small, fast rewrite: url(...) and @import "...";
  return css
    // url("...") | url('...') | url(...)
    .replace(/url\(([^)]+)\)/g, (m, p1) => {
      let raw = p1.trim().replace(/^['"]|['"]$/g, '');
      try {
        const abs = new URL(raw, baseUrl).toString();
        return `url("${buildProxiedUrl(abs)}")`;
      } catch {
        return m;
      }
    })
    // @import "..."
    .replace(/@import\s+(['"])([^'"]+)\1/g, (m, q, href) => {
      try {
        const abs = new URL(href, baseUrl).toString();
        return `@import "${buildProxiedUrl(abs)}"`;
      } catch {
        return m;
      }
    });
}