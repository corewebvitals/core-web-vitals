// Apply changes to a live page in the browser, before they are live: the way to prove a fix when you cannot change the
// site yet. Used by measure.mjs, measure-cls.mjs and measure-inp.mjs with --override <changes.json> [--ids F1,F2].
//
// <changes.json> is a list of fixes, each with its changes (or one list of changes):
//   [{ "id": "F1", "changes": [
//       { "op": "replace", "url": "document", "find": "exact text in the HTML", "replace": "new text", "all": false },
//       { "op": "replace", "url": "part-of-a-css-or-js-url", "find": "exact text in that file", "replace": "new text" },
//       { "op": "inject", "where": "head-start|head-end|body-end", "html": "<link rel=preload ...>" },
//       { "op": "block", "url": "part-of-a-url" } ] }]
// "document" (or no url) is the HTML of every page the browser opens in the main frame: a site-wide change counts on the
// next page too. Per change it counts how often it was applied, so a "find" that is not in the response shows as 0.
export async function applyOverrides(page, file, ids) {
  const fs = await import('node:fs');
  const all = JSON.parse(fs.readFileSync(file, 'utf8')); const want = ids ? String(ids).split(',') : null;
  const fixes = Array.isArray(all) && all.length && all[0].changes ? all : [{ id: 'changes', changes: all }];
  const ops = fixes.filter((f) => !want || want.includes(f.id)).flatMap((f) => (f.changes || []).map((c, i) => ({ ...c, key: `${f.id}.${i}` })));
  const applied = Object.fromEntries(ops.map((o) => [o.key, 0]));
  if (!ops.length) return applied;
  const cdp = await page.createCDPSession();
  const patterns = [{ resourceType: 'Document', requestStage: 'Response' }];
  for (const o of ops) {
    if (o.op === 'block') patterns.push({ urlPattern: `*${o.url}*`, requestStage: 'Request' });
    else if (o.op === 'replace' && o.url && o.url !== 'document') patterns.push({ urlPattern: `*${o.url}*`, requestStage: 'Response' });
  }
  await cdp.send('Fetch.enable', { patterns });
  cdp.on('Fetch.requestPaused', async (ev) => {
    const { requestId, request, responseStatusCode, resourceType, responseHeaders, frameId } = ev;
    try {
      if (responseStatusCode === undefined) {
        const b = ops.find((o) => o.op === 'block' && request.url.includes(o.url));
        if (b) { applied[b.key]++; return cdp.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }); }
        return cdp.send('Fetch.continueRequest', { requestId });
      }
      if (responseStatusCode >= 300 && responseStatusCode < 400) return cdp.send('Fetch.continueRequest', { requestId });
      const isDoc = resourceType === 'Document' && frameId === page.mainFrame()._id;
      const mine = ops.filter((o) => o.op !== 'block' && ((o.op === 'replace' && o.url && o.url !== 'document' && request.url.includes(o.url)) || (isDoc && (o.op === 'inject' || o.url === 'document' || !o.url))));
      if (!mine.length) return cdp.send('Fetch.continueRequest', { requestId });
      const r = await cdp.send('Fetch.getResponseBody', { requestId });
      let body = r.base64Encoded ? Buffer.from(r.body, 'base64').toString('utf8') : r.body;
      for (const o of mine) {
        if (o.op === 'replace') { if (body.includes(o.find)) { body = o.all ? body.split(o.find).join(o.replace) : body.replace(o.find, () => o.replace); applied[o.key]++; } }
        else if (o.op === 'inject') { const at = o.where || 'head-end'; const re = at === 'head-start' ? /<head[^>]*>/i : at === 'head-end' ? /<\/head>/i : /<\/body>/i;
          if (re.test(body)) { body = at === 'head-start' ? body.replace(re, (x) => x + o.html) : body.replace(re, (x) => o.html + x); applied[o.key]++; } }
      }
      const headers = (responseHeaders || []).filter((h) => !/^(content-length|content-encoding|content-security-policy|content-security-policy-report-only)$/i.test(h.name));
      return cdp.send('Fetch.fulfillRequest', { requestId, responseCode: responseStatusCode, responseHeaders: headers, body: Buffer.from(body, 'utf8').toString('base64') });
    } catch { try { await cdp.send('Fetch.continueRequest', { requestId }); } catch {} }
  });
  return applied; // the same object fills up while the page loads: write it into the result at the end
}
