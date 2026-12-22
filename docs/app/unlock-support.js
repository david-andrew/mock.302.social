// SPDX-License-Identifier: AGPL-3.0-only
// Only ask for browser capabilities. No credential creation, lookup or enrollment.
export async function support() {
  if (
    !globalThis.PublicKeyCredential ||
    !navigator.credentials?.create ||
    !navigator.credentials?.get
  )
    return { available: false }
  const api = PublicKeyCredential
  const check = async (fn) => {
    try {
      return await fn()
    } catch {
      return undefined
    }
  }
  const [platform, capabilities] = await Promise.all([
    check(() => api.isUserVerifyingPlatformAuthenticatorAvailable?.()),
    check(() => api.getClientCapabilities?.()),
  ])
  return { available: true, platform, prf: capabilities?.['extension:prf'] }
}
