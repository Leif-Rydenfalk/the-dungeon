// One instance for every local player. State lives in the caller's scalar fields.
// Module evaluation waits for the real kernel, including offline Node fixtures.
const url = new URL('./dungeon-hud-blood.wasm', import.meta.url);
async function instantiateKernel() {
  if (url.protocol === 'file:' && globalThis.process?.versions?.node) {
    const bytes = await (await import('node:fs/promises')).readFile(url);
    const mod = await WebAssembly.compile(bytes);
    if (WebAssembly.Module.imports(mod).length) throw new Error('Unexpected Dungeon HUD imports');
    return (await WebAssembly.instantiate(mod, {})).exports;
  }
  if (typeof WebAssembly.instantiateStreaming === 'function') {
    try {
      const { module, instance } = await WebAssembly.instantiateStreaming(fetch(url), {});
      if (WebAssembly.Module.imports(module).length) throw new Error('Unexpected Dungeon HUD imports');
      return instance.exports;
    } catch {}
  }
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Dungeon HUD WASM: HTTP ${response.status}`);
  const mod = await WebAssembly.compile(await response.arrayBuffer());
  if (WebAssembly.Module.imports(mod).length) throw new Error('Unexpected Dungeon HUD imports');
  return (await WebAssembly.instantiate(mod, {})).exports;
}
export const hud = await instantiateKernel();
if (hud.bh_abi_version() !== 0x10000) throw new Error('Incompatible Dungeon HUD ABI');
