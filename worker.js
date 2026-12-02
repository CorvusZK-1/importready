// Classic Web Worker: reads and converts the file off the page, so a hostile or huge file
// can be stopped (terminated) after a time limit instead of freezing the tab.
// Nothing here touches the network. The page's CSP meta tag has connect-src 'none',
// but on GitHub Pages that tag applies to the page, not necessarily to this Worker
// (GitHub Pages does not send the _headers CSP). Do not add any network calls here.
importScripts("vendor/xlsx.mini.min.js");
const ready = Promise.all([import("./pipeline.js"), import("./core.js")]);
ready.then(() => self.postMessage({ ready: true }), () => self.postMessage({ ok: false, init: true }));

self.onmessage = async (e) => {
  let pipeline, core;
  try { [pipeline, core] = await ready; } catch { self.postMessage({ ok: false, init: true }); return; }
  try {
    const result = pipeline.processFile(self.XLSX, e.data.name, new Uint8Array(e.data.buf));
    self.postMessage({ ok: true, result });
  } catch (err) {
    self.postMessage({ ok: false, userFacing: err instanceof core.UserFacingError, message: String((err && err.message) || err) });
  }
};
