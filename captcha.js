// The security check before a sign-in code (docs/captcha.md): Cloudflare Turnstile alone on a page of
// domivan.com, shown inside the apps (a web view), /book and the account card (a frame). It has no
// words of its own: the app or page around it says what it is and what went wrong, and Turnstile
// speaks the language in the address (#k=<site key>&l=<language>&t=dark|light; Latvian, which it
// doesn't have, gets English). It tells the page around it, as text:
//   {"captcha":"ready"}                 Turnstile stands and works
//   {"captcha":"token","token":"..."}   passed; the token serves once, for five minutes
//   {"captcha":"load"}                  Turnstile did not load or answer, or not for this key or address
//   {"captcha":"failed"}                it said no
// A frame's messages go to a page of domivan.com only, so another website that frames this page
// gets no token. scripts/site-tests/captcha.test.mjs runs it.
(function () {
  'use strict';
  var LOAD_MS = 15000;  // for Cloudflare's script
  var CHECK_MS = 30000; // for the check itself, unless it asks the person to do something
  var over = false, timer = 0, q = {};
  location.hash.replace(/^#/, '').split('&').forEach(function (p) {
    var i = p.indexOf('=');
    try { if (i > 0) q[p.slice(0, i)] = decodeURIComponent(p.slice(i + 1)); } catch (e) {}
  });

  function say(m) {
    if (over) return;
    if (m.captcha !== 'ready') { over = true; clearTimeout(timer); }
    var text = JSON.stringify(m);
    if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(text);
    else if (window.parent !== window) window.parent.postMessage(text, location.origin);
  }
  function load() { say({ captcha: 'load' }); }
  function failed() { say({ captcha: 'failed' }); }
  function wait(ms, then) { clearTimeout(timer); timer = setTimeout(then, ms); }

  // Cloudflare's codes for "not with this key, on this address or in this browser" and for its frame
  // not loading or never answering (its page "Error codes"; 300030 seen with the frame blocked,
  // 2026-12-26): nobody was refused, so that is 'load'. The rest (600..., 300...) is a refusal.
  function setup(code) { return /^(1101|1102|4000|2005|30003)/.test(String(code)); }

  var dark = q.t === 'dark';
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
  if (/^[a-z]{2}$/.test(q.l || '')) document.documentElement.lang = q.l;
  if (!/^[0-3]x[0-9A-Za-z_-]{18,29}$/.test(q.k || '')) return load();

  var s = document.createElement('script');
  s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
  s.onerror = load;
  s.onload = function () {
    if (over) return;
    try {
      window.turnstile.render('#check', {
        sitekey: q.k,
        action: 'sign-in',
        language: q.l === 'lv' ? 'en' : q.l || 'auto', // Cloudflare's list has no Latvian
        theme: dark ? 'dark' : 'light',
        size: window.innerWidth < 300 ? 'compact' : 'flexible',
        retry: 'never', // the page around it has the button to try again
        'response-field': false,
        callback: function (token) { say({ captcha: 'token', token: token }); },
        'error-callback': function (code) { (setup(code) ? load : failed)(); return true; },
        'unsupported-callback': load,
        // It asks for a tap: the person takes the time they need. Not tapped for long, Turnstile
        // starts again by itself (timeout-callback, refresh-timeout auto).
        'before-interactive-callback': function () { clearTimeout(timer); },
        'after-interactive-callback': function () { wait(CHECK_MS, load); }
      });
    } catch (e) { return load(); }
    if (over) return;
    wait(CHECK_MS, load);
    say({ captcha: 'ready' });
  };
  wait(LOAD_MS, load);
  document.head.appendChild(s);
})();
