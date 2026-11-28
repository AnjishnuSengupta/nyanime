#!/usr/bin/env node
/**
 * Stream Provider Health Check
 * Tests all active Tier 1 (HLS/MP4) & Tier 2 (Embed) providers end-to-end.
 */
import { resolveAllProviders, resolveAnimeMetadata } from '../server/providers/index.js';

const queryId = process.env.PROVIDER_HEALTH_ID || '52299';
const episodeNumber = Number(process.env.PROVIDER_HEALTH_EP || 1);
const audioKind = process.env.PROVIDER_HEALTH_AUDIO === 'dub' ? 'dub' : 'sub';

async function run() {
  const started = Date.now();
  const meta = await resolveAnimeMetadata(queryId);
  const sources = await resolveAllProviders({
    ...meta,
    episodeNumber,
    audioKind,
  });

  if (!sources.length) {
    throw new Error('No playable sources resolved from active providers');
  }

  const elapsed = Date.now() - started;
  console.log('[provider-health] OK');
  console.log(`anime=${meta.titles?.english || meta.titles?.romaji || queryId} ep=${episodeNumber} audio=${audioKind}`);
  console.log(`sourceCount=${sources.length}`);
  for (const s of sources) {
    console.log(`  - ${s.providerName} [${s.type}] (${s.latency}ms)`);
  }
  console.log(`latencyMs=${elapsed}`);
}

run().catch((error) => {
  console.error('[provider-health] FAIL');
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
