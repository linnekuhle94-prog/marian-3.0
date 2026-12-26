// Liest STEP mit Open CASCADE (occt-import-js, LGPL 2.1) und gibt die Dreiecke in mm zurück.
importScripts('lib/occt-import-js.js');
onmessage = async e => {
  try {
    const occt = await occtimportjs({ locateFile: f => 'lib/' + f }), r = occt.ReadStepFile(new Uint8Array(e.data), null), out = [];
    if (!r.success) return postMessage(null);
    for (const m of r.meshes) { const p = m.attributes.position.array, ix = m.index.array; for (const i of ix) out.push(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]); }
    const t = Float32Array.from(out); postMessage(t, [t.buffer]);
  } catch (x) { console.error(x); postMessage(null); }
};
