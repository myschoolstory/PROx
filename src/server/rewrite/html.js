import cheerio from 'cheerio';

// Rewrites anchors, forms, meta-refresh, script/src, link/href, img/src
export function rewriteHtmlDocument(html, baseUrl, buildProxiedUrl) {
  const $ = cheerio.load(html, { decodeEntities: false });

  function absolutize(url) {
    try {
      return new URL(url, baseUrl).toString();
    } catch {
      return url;
    }
  }

  function rewriteAttr(elem, attr) {
    const val = $(elem).attr(attr);
    if (!val) return;
    const abs = absolutize(val);
    $(elem).attr(attr, buildProxiedUrl(abs));
  }

  $('a[href]').each((_, el) => rewriteAttr(el, 'href'));
  $('link[href]').each((_, el) => rewriteAttr(el, 'href'));
  $('img[src]').each((_, el) => rewriteAttr(el, 'src'));
  $('script[src]').each((_, el) => rewriteAttr(el, 'src'));
  $('form[action]').each((_, el) => rewriteAttr(el, 'action'));

  // meta refresh
  $('meta[http-equiv="refresh"]').each((_, el) => {
    const content = $(el).attr('content');
    if (!content) return;
    const match = content.match(/url=([^;]+)/i);
    if (match) {
      const abs = absolutize(match[1].trim());
      $(el).attr('content', `0;url=${buildProxiedUrl(abs)}`);
    }
  });

  return $.html();
}