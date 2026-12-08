import { NextResponse } from 'next/server'
import { getCircuitStatusSnapshot } from '@/lib/streaming/net'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function HEAD() {
  return new NextResponse(null, { status: 200 })
}

export async function GET() {
  const rssMb = Math.round(process.memoryUsage().rss / (1024 * 1024))
  return NextResponse.json({
    status: 'ok',
    uptime: Math.round(process.uptime()),
    memoryMb: rssMb,
    circuitBreakers: getCircuitStatusSnapshot(),
  })
}
