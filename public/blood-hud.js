// One instance for every local player. State lives in the caller's scalar fields.
// Module evaluation waits for the real kernel, including offline Node fixtures.
const url = new URL('./dungeon-hud-blood.wasm', import.meta.url);
async function readKernel() {
  if (url.protocol === 'file:' && globalThis.process?.versions?.node) {
    return (await import('node:fs/promises')).readFile(url);
  }
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Dungeon HUD WASM: HTTP ${response.status}`);
  return response.arrayBuffer();
}
const module = await WebAssembly.compile(await readKernel());
if (WebAssembly.Module.imports(module).length) throw new Error('Unexpected Dungeon HUD imports');
export const hud = (await WebAssembly.instantiate(module, {})).exports;
if (hud.bh_abi_version() !== 0x10000) throw new Error('Incompatible Dungeon HUD ABI');
