import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const mobile = new URL('../', import.meta.url)
const root = new URL('../', mobile)
const out = new URL('www/', mobile)
export async function web() {
  const html = await readFile(new URL('index.html', root), 'utf8')
  let client = html
    .replace(/<html\b[^>]*>/i, '<html lang="zh-CN" data-mobile data-server>')
    .replace(/connect-src [^;]+;/, "connect-src 'self' https:;")
  // Capacitor injects its native bridge at the head boundary.
  if (!/<head[ >]/i.test(client)) {
    client = client.replace(/<html[^>]*>/i, '$&\n<head>').replace(/<body\b/, '</head>\n<body')
  }
  client = client
    .replace(/<\/head>/i, '<link rel="stylesheet" href="mobile.css">\n</head>')
    .replace(/<script\b/i, '<script src="share.js"></script>\n<script')
  if (!client.includes("connect-src 'self' https:;") || !client.includes('data-mobile data-server')) {
    throw Error('Expected MoneyLog mobile HTML attributes and CSP')
  }
  await rm(out, { recursive: true, force: true })
  await mkdir(new URL('src/', out), { recursive: true })
  await writeFile(new URL('index.html', out), client)
  for (const name of await readdir(new URL('src/', root))) {
    if (!/^[a-zA-Z0-9_.-]+\.(css|js|svg)$/.test(name)) continue
    const src = 'src/' + name
    let content = await readFile(new URL(src, root), 'utf8')
    if (name.endsWith('.css')) {
      content = content.replace(
        /env\(safe-area-inset-(top|bottom|left|right)\)/g,
        (_, side) => 'var(--safe-area-inset-' + side + ', env(safe-area-inset-' + side + ', 0px))',
      )
    }
    await writeFile(new URL(src, out), content)
  }
  await writeFile(
    new URL('mobile.css', out),
    `
    html[data-mobile] body {
      padding-inline: var(--safe-area-inset-left, env(safe-area-inset-left, 0px))
                      var(--safe-area-inset-right, env(safe-area-inset-right, 0px));
      background: #fff;
    }
    html[data-mobile] #app {
      width: 100%; max-width: 720px; max-height: none; border-radius: 0;
      border: 0; box-shadow: none; margin: auto;
    }
    html[data-mobile] input, html[data-mobile] select { font-size: 16px }
    .apk-update { max-height: 86vh; overflow: auto; margin: auto; overflow-wrap: anywhere; }
    .apk-update .apk-version { font-size: 13px; margin-top: 6px; }
    .apk-update .pwa-note { max-height: 32vh; overflow: auto; white-space: pre-line; }
    .apk-actions .pwa-install { width: 100%; margin: 0; }
    .apk-actions .pwa-install:last-child { color: #586c69; }
  `,
  )
  await build({
    entryPoints: [fileURLToPath(new URL('./share.mjs', import.meta.url))],
    outfile: fileURLToPath(new URL('share.js', out)),
    bundle: true,
    minify: true,
    format: 'iife',
    target: ['safari15', 'chrome89'],
  })
}
if (process.argv[1] === fileURLToPath(import.meta.url)) await web()
