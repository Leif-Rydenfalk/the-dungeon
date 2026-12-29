// One scalar-only instance for the browser and the headless renderer.
export const DEFAULT_WASM_URL = new URL('./dungeon-vfx-blood.wasm', import.meta.url);

export async function loadBloodVfx(source = DEFAULT_WASM_URL) {
  if (source instanceof URL || typeof source === 'string') {
    const url = new URL(source, import.meta.url);
    if (url.protocol === 'file:') {
      source = await (await import('node:fs/promises')).readFile(url);
    } else {
      const response = await fetch(url);
      if (!response.ok) throw new Error('VFX WASM HTTP ' + response.status);
      source = await response.arrayBuffer();
    }
  }
  const module = source instanceof WebAssembly.Module ? source : await WebAssembly.compile(source);
  if (WebAssembly.Module.imports(module).length) throw new Error('VFX WASM must be self-contained');
  const { exports } = await WebAssembly.instantiate(module, {});
  exports.__wasm_call_ctors?.();
  if (exports.bv_abi_version?.() !== 0x10000) throw new Error('VFX WASM ABI mismatch');
  return exports;
}

export const bloodVfx = await loadBloodVfx();
export const getBloodVfx = () => bloodVfx;
