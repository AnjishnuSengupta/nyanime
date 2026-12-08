export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { initGlobalNetworkAgents } = await import('@/lib/streaming/net')
    initGlobalNetworkAgents()
  }
}
