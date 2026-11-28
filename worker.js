// Classic Web Worker: reads and converts the file off the page, so a hostile or huge file
// can be stopped (terminated) after a time limit instead of freezing the tab.
// Nothing here touches the network; the page's CSP has connect-src 'none'.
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
