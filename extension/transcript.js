// Injected into the YouTube tab's MAIN world via chrome.scripting.executeScript.
// executeScript serializes this function, so it must stay self-contained: no imports,
// no closures, no module-scope constants. Everything it needs arrives in `request`
// (see buildTranscriptRequest in lib/youtube.js).
//
// Returns the raw get_panel response JSON, or {error: string}.
export async function fetchTranscriptInPage(request) {
  const ytcfg = window.ytcfg;
  if (!ytcfg || typeof ytcfg.get !== 'function') {
    return { error: 'YouTube page config is not available. Reload the page and try again.' };
  }
  const context = ytcfg.get(request.contextKey);
  if (!context) {
    return { error: 'YouTube client context is not available. Reload the page and try again.' };
  }
  let response;
  try {
    response = await fetch(request.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ context, panelId: request.panelId, params: request.params }),
      signal: AbortSignal.timeout(request.timeoutMs),
    });
  } catch (err) {
    return { error: `Transcript request failed: ${err && err.message ? err.message : err}` };
  }
  if (!response.ok) {
    return { error: `YouTube returned HTTP ${response.status} for the transcript request.` };
  }
  try {
    return await response.json();
  } catch {
    return { error: 'YouTube returned a transcript response that is not valid JSON.' };
  }
}
