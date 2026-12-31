// Optional local demo for reviewers. Never included in the extension.
import { createServer } from "node:http";
import { readFileSync } from "node:fs";

const assets = new Map([
  ["/game", ["text/html", readFileSync(new URL("../docs/amo/room.html", import.meta.url))]],
  ["/notes.css", ["text/css", readFileSync(new URL("../dist/firefox/notes.css", import.meta.url))]],
  ["/content.js", ["text/javascript", readFileSync(new URL("../dist/firefox/content.js", import.meta.url))]],
  // The actual role sprite belongs to the game and is not redistributed.
  ["/room/bundle/f59bacbc2885635c4d91.svg", ["image/svg+xml", '<svg xmlns="http://www.w3.org/2000/svg"/>']],
]);

const server = createServer((req, res) => {
  const asset = assets.get(req.url);
  if (!asset || req.method !== "GET" || req.headers.host !== `127.0.0.1:${server.address().port}`) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, {
    "Content-Type": `${asset[0]}; charset=utf-8`,
    "Cache-Control": "no-store",
    "Content-Security-Policy": "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  }).end(asset[1]);
});
server.listen(0, "127.0.0.1", () => {
  console.log(`Offline UI demo: http://127.0.0.1:${server.address().port}/game (Ctrl+C to stop)`);
});
