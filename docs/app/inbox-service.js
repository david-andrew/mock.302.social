// SPDX-License-Identifier: AGPL-3.0-only
// Hosting a copy of the site shouldn't silently enroll people in our
// service. Configure an exact origin and a fixed trusted HTTPS endpoint.
export const productionInbox = 'https://matchmaking.sloppy-lang.org/302-sync/v1/box'
export const inboxURL = globalThis.location?.origin === 'https://302.social' ? productionInbox : ''
// Only the configured site listens for calls without enabling public sharing.
export const automaticCalls = !!inboxURL
