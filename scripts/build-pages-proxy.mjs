import fs from 'node:fs'
import path from 'node:path'

const outDir = path.join(process.cwd(), '.pages-dist')
fs.rmSync(outDir, { recursive: true, force: true })
fs.mkdirSync(outDir, { recursive: true })

// Cloudflare Pages advanced mode worker forwarding all requests to the OpenNext Next.js Worker
const workerSource = `export default {
  async fetch(request, env) {
    if (!env.NYANIME_WORKER) {
      return new Response('NYANIME_WORKER service binding is missing', { status: 503 });
    }
    return env.NYANIME_WORKER.fetch(request);
  },
};
`

fs.writeFileSync(path.join(outDir, '_worker.js'), workerSource, 'utf8')

const headersSrc = path.join(process.cwd(), 'public', '_headers')
if (fs.existsSync(headersSrc)) {
  fs.copyFileSync(headersSrc, path.join(outDir, '_headers'))
}

console.log('Generated Cloudflare Pages proxy output in .pages-dist/')
