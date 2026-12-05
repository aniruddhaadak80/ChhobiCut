/** How long to wait for `navigator.gpu.requestAdapter()` before treating WebGPU as unavailable. */
export const ADAPTER_TIMEOUT_MS = 4000

/**
 * True when a WebGPU adapter is obtainable in this context (window or worker).
 *
 * `requestAdapter()` can stay pending forever on some drivers and on GPU-less headless
 * Chromium (CI runners), which used to hang the Agent and model loading. A timeout turns
 * that into "no WebGPU" so the WASM / rules fallback runs instead.
 */
export async function hasWebGPU(timeoutMs = ADAPTER_TIMEOUT_MS): Promise<boolean> {
  const gpu = (globalThis.navigator as { gpu?: { requestAdapter(): Promise<unknown> } } | undefined)?.gpu
  if (!gpu || typeof gpu.requestAdapter !== 'function') return false
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), timeoutMs)
    })
    return (await Promise.race([gpu.requestAdapter(), timeout])) != null
  } catch {
    return false
  } finally {
    clearTimeout(timer)
  }
}
