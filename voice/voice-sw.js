// Keeps only the app's own look and code. Conversations, email and answers are never stored here.
const SHELL = 'deus-voice-6';
const FILES = ['/voice.css', '/voice.js', '/voice-orb.js', '/voice.webmanifest', '/voice-icon-192.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(SHELL).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('deus-voice-') && k !== SHELL).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (FILES.includes(url.pathname)) {
    e.respondWith(fetch(e.request).then(r => { if (r.ok) { const copy = r.clone(); caches.open(SHELL).then(c => c.put(url.pathname, copy)); } return r; }).catch(() => caches.match(url.pathname)));
  } else if (url.pathname === '/voice') {
    e.respondWith(fetch(e.request).catch(() => new Response('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Deus</title><link rel="stylesheet" href="/voice.css"><body class="gate"><main><h1>Deus</h1><p>I can\'t reach the server. Check that Deus Intus Voice is running and try again.</p><a class="primary" href="/voice">Try again</a></main>', { headers: { 'Content-Type': 'text/html; charset=utf-8' } })));
  }
});
