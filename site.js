/* domivan.com in the browser: one page that never reloads.
 *
 * Router: links to the site's own pages in another language (and New trip from a page that
 * isn't home) fetch the next page and swap only <main id="page">: the old page slides out to
 * the left and the new one in from the right (the other way on Back). The header and the
 * night map behind everything (.backdrop) are never redrawn, so the map keeps moving. Any
 * problem falls back to a normal page load. Links to /join and the legal pages open them as
 * panels instead (below); opened directly, they are pages as before. /get (the DomiVan Driver
 * app's page, which the Join Transporters QR codes open) always loads as a page of its own.
 *
 * Panels, like the client app: the app's menu (New trip, My trips, Profile) floats at the
 * bottom, and My trips, Profile, Join Transporters, the legal pages and Help slide in as a
 * panel over the page (on computers a frame on the right, on phones the whole screen under the
 * header); their steps slide sideways inside it. The panel is the account card: Log in /
 * Create account, or Profile once signed in (#login), its steps (#login/details, ...), My trips
 * (#trips) and one trip (#trips/<id>), Join Transporters (#join) and the legal pages (#terms,
 * ...). Google and Apple go through Supabase's PKCE redirect, email through a one-time code.
 * The session is stored where supabase-js keeps it, so /book is signed in too. The header
 * button (Log in, or the first name) opens Profile, and closes it again.
 *
 * Phones (the one-column layout) open like the app: a signed-out visitor sees the account
 * card in the home page's spot first, and Book your trip and the menu once signed in.
 *
 * Booking (home): Book your trip prices the trip, takes the payment (Stripe's Payment Element)
 * and confirms it inside the card; each step slides in and the page never changes. The account
 * card slides over it when a signed-out visitor goes to pay.
 *
 * Page modules: the booking card (home), started once for each page as it is shown. Join
 * Transporters has no form since batch 23 (F10): one QR code to /get, where transporters get
 * the DomiVan Driver app and register in it.
 *
 * Invite links: a VIT partner's QR code (domivan.com/r/CODE, sent home as ?r=CODE by 404.html)
 * shows an invite panel on the home page and keeps the code until the visitor signs in or
 * downloads the DomiVan Driver app (see "invite links" below).
 *
 * Background: hero-net.js draws the live network over the night map and keeps its lights off
 * the copy and the cards. It is told (dvNet.relayout) whenever a page or card slides in or out.
 *
 * Hand-written, no build step. Strings come from each page (#dv-t, built by
 * scripts/build-site.py from scripts/account_strings.py, book_strings.py and trips_strings.py).
 */
// Never inside another site's frame (clickjacking): GitHub Pages can't send frame-ancestors.
// A framed page asks to be the whole tab; where the browser refuses (a sandboxed frame), the
// script stops here, so the booking card, sign-in and payment never work inside the frame.
(function () {
  'use strict';
  if (top !== self) {
    try { top.location = location; } catch (e) { /* refused: stay inert */ }
    return;
  }

  var SB = 'https://htegjzxfspdaclcvfjfl.supabase.co';
  var KEY = 'sb_publishable_2spxK11Ldq3pj2EjJeoPbw_TVsZuKnL'; // public key, same as the apps
  var STORE = 'sb-htegjzxfspdaclcvfjfl-auth-token';             // where supabase-js v2 keeps the session
  var PKCE = 'domivan-pkce', NAME = 'domivan-name';
  // Where the Join Transporters form kept a half-filled application (name, phone, email) before
  // batch 23: removed from this browser at every visit, and again on Log out and Delete account.
  var DRAFT = 'domivan-join-draft';
  var REF = 'domivan-referral'; // a VIT invite code, same key as the apps (src/lib/referral.ts)
  // name@domain.tld, with no empty parts (no '..', no dot at either end).
  var EMAIL_RE = /^[^@\s.]+(?:\.[^@\s.]+)*@[^@\s.]+(?:\.[^@\s.]+)+$/;
  // The longest text the database takes in each column the forms write, so nobody types past it:
  // profiles (Personal details, 20261028120000_text_bounds). The apps' copy is src/lib/text-limits.ts;
  // scripts/app-tests/text-limits.test.mjs compares both with the migrations.
  var TEXT_MAX = { full_name: 120, phone: 30, billing_name: 200, billing_vat_number: 40, billing_address: 300 };
  var EASE = 'cubic-bezier(.22, .8, .24, 1)';
  // Phones: the one-column layout (landing.css). The home page opens on Log in / Create account
  // there. Once the DomiVan Driver app is in the stores (DRIVER_APP), the Transporters buttons go
  // to its store page instead of /join on phones and on touch screens too short for the one-column
  // layout (a big phone turned sideways).
  var PHONE = window.matchMedia('(max-width: 860px)');
  var HANDHELD = window.matchMedia('(max-width: 860px), (pointer: coarse) and (max-height: 500px)');
  var d = document, root = d.documentElement;
  var reduced = window.matchMedia('(prefers-reduced-motion: reduce)');

  // ---------------------------------------------------------------- helpers

  function $(s, r) { return (r || d).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || d).querySelectorAll(s)); }
  function noop() {}
  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fill(s, v) { return String(s || '').replace(/\{(\w+)\}/g, function (m, k) { return v[k] != null ? v[k] : m; }); }
  // The Call link for a phone someone else typed, as the apps build it (telLink in
  // src/lib/contact-links.ts; scripts/app-tests/contact-links.test.mjs compares them): the digits
  // only, after a + when one comes before the first digit; '' when there is nothing to call.
  function telHref(phone) {
    var digits = String(phone).replace(/\D/g, '');
    return digits ? 'tel:' + (/^\D*\+/.test(phone) ? '+' : '') + digits : '';
  }
  var store = {
    get: function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: function (k, v) { try { localStorage.setItem(k, v); } catch (e) {} },
    del: function (k) { try { localStorage.removeItem(k); } catch (e) {} },
    json: function (k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }
  };
  function moves() { return !!Element.prototype.animate; }
  function calm() { return reduced.matches; }
  // Scroll without the smooth scrolling the stylesheet asks for. 'instant' overrides the
  // stylesheet; the style flush covers browsers that don't know it (Chromium skips the
  // style update for scrollTo(0, 0), so the inline style alone isn't enough).
  function jump(y) {
    var b = root.style.scrollBehavior, top = Math.max(0, y || 0);
    root.style.scrollBehavior = 'auto';
    void getComputedStyle(root).scrollBehavior;
    try { window.scrollTo({ top: top, left: 0, behavior: 'instant' }); } catch (e) { window.scrollTo(0, top); }
    root.style.scrollBehavior = b;
  }
  function headerH() { var h = $('.top'); return h ? h.offsetHeight : 64; }
  function readT(doc) { try { return JSON.parse(doc.getElementById('dv-t').textContent); } catch (e) { return {}; } }
  var T = readT(d);
  // The DomiVan Driver app's store pages, from the page (DRIVER_STORES in scripts/build-site.py): each
  // empty until that store has the app, and until then that store's phones keep /join on every
  // Transporters button. Each store goes live on its own (WEB-2).
  var DRIVER_APP = { ios: T.drv_ios || '', android: T.drv_android || '' };
  // The ad a visitor came from (driver sign-up tracking A, Martin 2026-11-22): utm_source, utm_campaign
  // and utm_content from this page's address (adTags). Kept in memory for this visit of the page only:
  // no cookie, no storage, never sent to DomiVan. The DomiVan Driver app's store links carry them
  // (storeLink), so Play Console and App Store Connect count installs per ad. null: no ad tags.
  var AD = adTags(location.search);
  // DomiVan's provider token for App Store campaign links (App Store Connect › App Analytics ›
  // Campaigns, the link generator; not a secret). Empty: the App Store links carry no campaign.
  var APPLE_PT = '';
  var GET_PATH = /^\/(?:(?:ro|pl|bg|hu|lt|lv|es|fr|de|nl|pt)\/)?get(?:\.html)?$/;
  // /get, what the Join Transporters QR codes open: an iPhone or iPad goes on to the App Store once the
  // app is there, an Android phone or tablet to Google Play once it is there, before anything else
  // (the language card included), with the ad's tags when /get was opened with them (the Join page's
  // buttons pass them on; the QR codes have none). Other devices, and a phone whose store has no app
  // yet, see the page.
  var TO_STORE = GET_PATH.test(location.pathname) && storeFor();
  if (TO_STORE) { location.replace(storeLink(TO_STORE, AD, '', APPLE_PT)); return; }

  // ---------------------------------------------------------------- slides

  // The network over the night map (hero-net.js) measures the copy and cards again on its next
  // frame. Called as a slide starts (it measures pages where they will come to rest) and ends.
  function relayoutMap() { if (window.dvNet) window.dvNet.relayout(); }

  function setOn(el, on) {
    el.classList.toggle('off', !on);
    if (on) { el.removeAttribute('inert'); el.removeAttribute('aria-hidden'); }
    else { el.setAttribute('inert', ''); el.setAttribute('aria-hidden', 'true'); }
  }

  // The box eases from height h0 to its new one (the home page's spot on phones, where the
  // account card stands alone before signing in and is shorter than Book your trip).
  function fit(box, h0, o) {
    var h1 = box.offsetHeight;
    if (h0 == null || Math.abs(h1 - h0) < 2 || !moves() || calm()) return null;
    return box.animate([{ height: h0 + 'px' }, { height: h1 + 'px' }], o || { duration: 460, easing: EASE });
  }

  // Two children of one grid cell (the Book and Account cards, the account card's steps):
  // the old one slides out to the left while the new one comes in from the right (dir 1),
  // or the other way (dir -1). Both keep the cell's size, so nothing around them jumps.
  // With h0 (a cell that takes the height of what it shows: the account card standing alone on
  // a phone), the old one is lifted out of the flow and the cell eases from h0 to the new height.
  function swap(box, from, to, dir, instant, done, h0) {
    if (box._end) box._end();
    setOn(to, true);
    box._front = to;
    relayoutMap();
    if (!from || from === to) return;
    if (instant || !moves()) { setOn(from, false); if (done) done(); return; }
    var c = calm(), o = { duration: c ? 200 : 460, easing: EASE }, x = dir * 100, lift = h0 != null && !c, fs = from.style;
    if (lift) { fs.position = 'absolute'; fs.top = fs.left = fs.right = '0'; box.classList.add('fitting'); }
    var h = lift ? fit(box, h0, o) : null;
    var a = from.animate(c ? [{ opacity: 1 }, { opacity: 0 }]
      : [{ transform: 'none', opacity: 1 }, { transform: 'translateX(' + -x + '%)', opacity: 0 }], o);
    var b = to.animate(c ? [{ opacity: 0 }, { opacity: 1 }]
      : [{ transform: 'translateX(' + x + '%)', opacity: 0 }, { transform: 'none', opacity: 1 }], o);
    box.classList.add('sliding');
    var end = function () {
      if (box._end !== end) return;
      box._end = null; a.cancel(); b.cancel();
      if (h) h.cancel();
      if (lift) { fs.position = fs.top = fs.left = fs.right = ''; box.classList.remove('fitting'); }
      box.classList.remove('sliding');
      setOn(from, false);
      if (done) done();
      relayoutMap();
    };
    box._end = end;
    b.onfinish = end;
  }

  // Whole screens in #stage: the page that is leaving is pinned where it is and slides
  // away while the next one slides in. y is where to scroll to (a number, or a function
  // run once the next screen is in place).
  var stage, screen, page, slideEnd = null;
  function slideScreen(from, to, dir, y, after) {
    if (slideEnd) slideEnd();
    if (from === to) return;
    var top = from.getBoundingClientRect().top, a = null, b = null;
    stage.appendChild(to);
    screen = to;
    var end = function () {
      if (slideEnd !== end) return;
      slideEnd = null;
      if (a) a.cancel();
      if (b) b.cancel();
      from.classList.remove('leaving');
      from.style.top = '';
      if (from !== screen && from.parentNode) from.parentNode.removeChild(from);
      if (after) after();
      relayoutMap();
    };
    slideEnd = end;
    var instant = !dir || !moves();
    if (!instant) { from.classList.add('leaving'); from.style.top = top + 'px'; }
    jump(typeof y === 'function' ? y() : y);
    relayoutMap();
    if (instant) return end();
    var c = calm(), w = window.innerWidth, o = { duration: c ? 220 : 520, easing: EASE };
    a = from.animate(c ? [{ opacity: 1 }, { opacity: 0 }]
      : [{ transform: 'none', opacity: 1 }, { transform: 'translateX(' + -dir * w + 'px)', opacity: 0.15 }], o);
    b = to.animate(c ? [{ opacity: 0 }, { opacity: 1 }]
      : [{ transform: 'translateX(' + dir * w + 'px)', opacity: 0.6 }, { transform: 'none', opacity: 1 }], o);
    b.onfinish = end;
  }

  // ---------------------------------------------------------------- prices
  //
  // A copy of supabase/functions/_shared/pricing.ts. create-order prices the trip again on the
  // server and that is what the client pays; this is the preview. Change both together.

  // The 27 EU members, the UK and Switzerland, at every stop, but never every stop in one country (domesticClosed).
  var SERVED_CC = ['AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE', 'IT',
    'LV', 'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE', 'GB', 'CH'];
  // No stop in these for now (CLOSED_COUNTRIES): France, closed again on 2026-11-07 (Martin: no declaration as a booking platform there).
  var CLOSED_CC = ['FR'];
  // CVR_COUNTRIES: a trip across a border that starts or ends in one of them is subject to the CVR (Geneva, 1973),
  // and the done screen and the trip page say so (L.t_cvr).
  var CVR_CC = ['HR', 'CZ', 'LV', 'SK'];
  var MIN_KM = 100;
  // MAX_TRIP_KM: create-order refuses longer (route_too_long), so the card says so before a price (CC-8).
  var MAX_KM = 5000;
  var RATES = { road: 1.28, surcharge: { GB: 30, CH: 10 }, bag: 10, round: 5, fee: 359 };
  var VANS = ['standard', 'large', 'luxury'];
  var VAN = { standard: { km: 0.11 }, large: { km: 0.12 }, luxury: { km: 0.17 } };
  // PEOPLE_CAPS: at most 7 in a booking, 6 on a trip over 1,000 km (two drivers); create-order
  // goes by bundle_settings' numbers, whose defaults these are.
  var PEOPLE = { max: 7, maxLong: 6, longKm: 1000 };
  function maxPax(km) { return km > PEOPLE.longKm ? PEOPLE.maxLong : PEOPLE.max; }

  // A trip may have up to 3 pickups and 3 drop-offs, every pickup first (batch 24 G3; MAX_PICKUPS,
  // MAX_DROPOFFS): a is the first pickup, b the last drop-off, via the stops between them in order.
  var MAX_STOPS = 3;
  function points(a, b, via) { return [a].concat(via || [], [b]); }
  function inList(list, c) { return list.indexOf(String(c).toUpperCase()) >= 0; }
  function routeOk(a, b, via) { return points(a, b, via).every(function (p) { return inList(SERVED_CC, p.country); }); }
  // stops: every stop's country; the trip crosses a border when any two differ.
  function cvrApplies(a, b, stops) {
    var x = String(a).toUpperCase(), y = String(b).toUpperCase();
    var crosses = x !== y || (stops || []).some(function (c) { return String(c).toUpperCase() !== x; });
    return crosses && (inList(CVR_CC, x) || inList(CVR_CC, y));
  }
  function viaCountries(via) { return (via || []).map(function (p) { return p.country; }); }
  // A stop in a closed country.
  function countryClosed(a, b, via) { return points(a, b, via).some(function (p) { return inList(CLOSED_CC, p.country); }); }
  // Every stop in one country, whichever it is (routeProblem's route_domestic_closed).
  function domesticClosed(a, b, via) {
    var x = String(a.country).toUpperCase();
    return points(a, b, via).every(function (p) { return String(p.country).toUpperCase() === x; });
  }
  function toRad(x) { return (x * Math.PI) / 180; }
  function flatKm(a, b) {
    var dLat = toRad(b.lat - a.lat), dLng = toRad(b.lng - a.lng);
    var sLat = Math.sin(dLat / 2), sLng = Math.sin(dLng / 2); // not **: older Safari can't parse it
    var h = sLat * sLat + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sLng * sLng;
    return 2 * 6371 * Math.asin(Math.sqrt(h));
  }
  // Road km along the stops in order, rounded once (routeKm).
  function routeKm(list) {
    var km = 0;
    for (var i = 1; i < list.length; i++) km += flatKm(list[i - 1], list[i]);
    return Math.round(km * RATES.road);
  }
  function roadKm(a, b, via) { return routeKm(points(a, b, via)); }
  // UK and Switzerland cost extra at any stop, but not for a trip inside one of them.
  function surcharge(list) {
    var cc = list.map(function (p) { return String(p.country).toUpperCase(); });
    if (cc.every(function (c) { return c === cc[0]; })) return 0;
    return Math.max.apply(null, cc.map(function (c) { return RATES.surcharge[c] || 0; }));
  }
  function quote(a, b, pax, bags, van, via) {
    var list = points(a, b, via), km = routeKm(list);
    var per = VAN[van].km * km + surcharge(list);
    var raw = per * pax + RATES.bag * bags;
    return { km: km, cents: Math.max(RATES.round, Math.round(raw / RATES.round) * RATES.round) * 100 + RATES.fee };
  }

  // Euros, dates and countries the way the page's language writes them.
  function locale(lang) { return lang === 'en' ? 'en-GB' : lang === 'pt' ? 'pt-PT' : lang; }
  function money(cents, lang) {
    var f = cents % 100 ? 2 : 0;
    try {
      return new Intl.NumberFormat(locale(lang), { style: 'currency', currency: 'EUR', currencyDisplay: 'narrowSymbol', minimumFractionDigits: f, maximumFractionDigits: f }).format(cents / 100);
    } catch (e) { return '€' + (cents / 100).toFixed(f); }
  }

  // Times. A pickup is entered and shown on the pickup's own clock, as in the apps
  // (src/lib/format.ts): 08:00 in Bucharest is 08:00 in Bucharest, also for a visitor in Berlin,
  // with " (GMT+3)" after it when the visitor's clock differs then. The zones and their clocks
  // are the apps' own: site/zones.js (window.DvZones), built from
  // supabase/functions/_shared/zones.ts by scripts/make-site-zones.mjs and loaded before this
  // script. Other moments (until when a problem can be reported, when a cancellation gets
  // dearer) are on the visitor's own clock. Only clockText writes a moment down
  // (scripts/check-time-zones.mjs).
  var Z = window.DvZones || null; // missing only if zones.js didn't load: pickups then go by the visitor's clock
  var DATE_TIME = { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };
  var TIME = { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };
  // A moment in the page's language, on a zone's clock or (zone null) on the visitor's own.
  function clockText(t, zone, parts, lang) {
    if (zone && Z) return Z.wallText(Z.wallAt(zone, t), parts, locale(lang));
    try {
      return new Intl.DateTimeFormat(locale(lang), Object.assign({}, parts, { timeZone: undefined })).format(t);
    } catch (e) { return t.toISOString().slice(0, 16).replace('T', ' ') + ' UTC'; }
  }
  function dateText(t, lang) { return clockText(t, null, DATE_TIME, lang); }
  // A pickup's zone: a place's (from the address search), or the one a trip keeps (my_trips()).
  function placeZone(p) { return Z && p ? Z.tripZone(p.country, p.lat, p.lng) : null; }
  function tripZoneOf(o) { return Z ? o.pickup_tz || Z.tripZone(o.pickup_country) : null; }
  // A pickup on its own clock, "Mon 2 Nov, 07:30", and a Book-ahead pickup's 2-hour window from
  // the time chosen (as in the apps: PICKUP_WINDOW_HOURS in src/lib/format.ts), or a Today trip's
  // 3-hour one (TODAY), "Mon 2 Nov, 07:30–09:30"; " (GMT+3)" after it when the visitor's clock differs.
  var WINDOW_MS = 2 * 3600e3;
  function pickupText(from, until, zone, lang) {
    return clockText(from, zone, DATE_TIME, lang) + (until ? '–' + clockText(until, zone, TIME, lang) : '')
      + (zone && Z ? Z.zoneNote(from, zone) : '');
  }
  function countryName(cc, lang) {
    try { return new Intl.DisplayNames([locale(lang)], { type: 'region' }).of(cc) || cc; } catch (e) { return cc; }
  }
  function pad2(n) { return String(n).padStart(2, '0'); }
  // The value of a datetime-local field: a clock reading, on no clock in particular
  // ({ year, month, day, hour, minute }, as zones.js), and back.
  function wallDT(x) { return x.year + '-' + pad2(x.month) + '-' + pad2(x.day) + 'T' + pad2(x.hour) + ':' + pad2(x.minute); }
  function parseDT(v) {
    var m = /^(\d{4})-(\d\d)-(\d\d)[T ](\d\d):(\d\d)/.exec(v || '');
    if (!m) return null;
    var x = { year: +m[1], month: +m[2], day: +m[3], hour: +m[4], minute: +m[5] };
    var t = new Date(Date.UTC(x.year, x.month - 1, x.day, x.hour, x.minute));
    return t.getUTCMonth() === x.month - 1 && t.getUTCDate() === x.day && t.getUTCHours() === x.hour ? x : null;
  }
  // The moment a reading stands for on the pickup's clock (the visitor's without a zone).
  function wallMoment(x, zone) {
    return zone && Z ? Z.wallToDate(zone, x) : new Date(x.year, x.month - 1, x.day, x.hour, x.minute);
  }
  // What a zone's clocks (the visitor's without one) show at a moment.
  function wallOf(t, zone) {
    return zone && Z ? Z.wallAt(zone, t)
      : { year: t.getFullYear(), month: t.getMonth() + 1, day: t.getDate(), hour: t.getHours(), minute: t.getMinutes() };
  }
  // Today (batch 22, in place of Live; Martin 2026-10-28): a 3-hour pickup window later today on
  // the pickup's clock, booked as a Book ahead trip. The same numbers and windows as the apps
  // (supabase/functions/_shared/today.ts, which create-order checks);
  // scripts/app-tests/today-refunds.test.mjs holds the copies equal. A window: its start in minutes
  // after midnight, its start and end.
  var TODAY = { windowHours: 3, minAheadHours: 3, stepMinutes: 30, lastStartHour: 21 };
  function todayWindows(zone, now) {
    var day = wallOf(now, zone), soonest = now.getTime() + TODAY.minAheadHours * 3600e3, out = [];
    // The hour the autumn change repeats: "03:30" is two moments then, so no window starts in it (REC-19).
    function twice(start, x) {
      return [-1, 1].some(function (h) {
        var w = wallOf(new Date(start.getTime() + h * 3600e3), zone);
        return w.hour === x.hour && w.minute === x.minute;
      });
    }
    for (var m = 0; m <= TODAY.lastStartHour * 60; m += TODAY.stepMinutes) {
      var x = { year: day.year, month: day.month, day: day.day, hour: Math.floor(m / 60), minute: m % 60 };
      var start = wallMoment(x, zone), back = wallOf(start, zone);
      if (back.hour !== x.hour || back.minute !== x.minute) continue; // a reading the spring change skips
      if (twice(start, x)) continue;
      if (start.getTime() >= soonest) out.push({ minutes: m, start: start, until: new Date(start.getTime() + TODAY.windowHours * 3600e3) });
    }
    return out;
  }

  // ---------------------------------------------------------------- address search
  //
  // The same search as the apps (src/lib/place-search.ts): Photon while the visitor types (towns,
  // streets with numbers, postcodes, typos forgiven), Nominatim when Photon finds nothing. Both
  // are OpenStreetMap based and need no key.

  var EUROPE = { west: -25, south: 27, east: 45, north: 72 };
  var PLACE_TYPES = ['city', 'town', 'village', 'locality', 'district'];
  // The first of its arguments that is set (?? in the apps' code).
  function pick() { for (var i = 0; i < arguments.length; i++) if (arguments[i] != null) return arguments[i]; }

  function fromPhoton(f) {
    var p = f.properties || {}, c = f.geometry && f.geometry.coordinates;
    if (!p.countrycode || !c) return null;
    var isPlace = PLACE_TYPES.indexOf(p.type) >= 0;
    var city = pick(isPlace ? p.name : pick(p.city, p.locality, p.district), p.county, p.state, p.name, '');
    var street = p.street ? [p.street, p.housenumber].filter(Boolean).join(' ') : '';
    var parts = [
      p.name && [p.street, p.postcode, city].indexOf(p.name) < 0 ? p.name : '',
      street,
      [p.postcode, city].filter(Boolean).join(' '),
      isPlace || !city ? pick(p.county, p.state) : '',
      p.country
    ];
    var label = parts.filter(function (s, i) { return s && parts.indexOf(s) === i; }).join(', ');
    return { label: label, address: label, city: city, country: p.countrycode.toUpperCase(), lat: c[1], lng: c[0] };
  }
  function searchPlaces(q, signal) {
    var E = EUROPE, url = 'https://photon.komoot.io/api/?limit=6&lang=en&bbox=' + [E.west, E.south, E.east, E.north].join(',') + '&q=' + encodeURIComponent(q);
    return fetch(url, { headers: { Accept: 'application/json' }, signal: signal }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (j) {
      var seen = {};
      return (j.features || []).map(fromPhoton).filter(function (s) {
        if (!s || seen[s.label]) return false;
        seen[s.label] = 1;
        return true;
      });
    });
  }
  function searchNominatim(q) {
    var E = EUROPE;
    var url = 'https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=1&accept-language=en&viewbox='
      + [E.west, E.north, E.east, E.south].join(',') + '&bounded=1&q=' + encodeURIComponent(q);
    return fetch(url, { headers: { Accept: 'application/json' } }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (rows) {
      var hit = rows && rows[0], a = (hit && hit.address) || {};
      if (!hit || !a.country_code) return null;
      return {
        address: q, city: pick(a.city, a.town, a.village, a.municipality, a.county, a.state, q),
        country: a.country_code.toUpperCase(), lat: parseFloat(hit.lat), lng: parseFloat(hit.lon)
      };
    });
  }
  // Best match for typed text the visitor didn't pick from the suggestions: null when neither
  // service knows it, an error when neither answered.
  function findPlace(q) {
    var down = 0;
    return searchPlaces(q).then(function (r) { return r[0] ? Object.assign({}, r[0], { address: q }) : null; }, function () { down++; return null; })
      .then(function (p) { return p || searchNominatim(q).catch(function () { down++; return null; }); })
      .then(function (p) { if (!p && down === 2) throw new Error('Address search is down'); return p; });
  }

  // My location, as in the apps (src/lib/my-location.ts): the browser's position, read once when
  // the visitor picks the row, becomes the address Photon finds there. A vague position (over
  // 200 m: try again, or type) or one outside Europe goes nowhere; Photon gets the point rounded
  // to about 10 m. The place fills the field like a picked suggestion, and the price checks it
  // like any other (routeOk, countryClosed, domesticClosed). Nothing keeps the position, except that a booked
  // trip keeps that point as its pickup or destination. Browsers give it only on https (and
  // localhost). Answers { place } or { problem }, never fails.
  var HERE_OK = !!(window.isSecureContext && navigator.geolocation);
  var HERE_TEXT = {
    denied: 'here_denied', blocked: 'here_blocked', vague: 'here_vague', timeout: 'here_timeout',
    unavailable: 'here_unavailable', busy: 'err_search', not_found: 'here_not_found', not_served: 'here_not_served'
  };
  function hereRound(v) { return Math.round(v * 1e4) / 1e4; }
  // What the browser says about location for the site: 'granted', 'prompt', 'denied', or '' when it doesn't tell.
  function geoState() {
    try {
      return navigator.permissions.query({ name: 'geolocation' }).then(function (p) { return p.state; }, function () { return ''; });
    } catch (e) { return Promise.resolve(''); }
  }
  // What Photon names at a point: the nearest house or street, else the nearest named place (a
  // village), as addressAt in the apps (src/lib/place-search.ts).
  function reverseAt(lat, lng, layers) {
    return fetch('https://photon.komoot.io/reverse?lat=' + lat + '&lon=' + lng + '&lang=en&limit=1' + layers, { headers: { Accept: 'application/json' } })
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      }).then(function (j) {
        var s = j.features && j.features[0] ? fromPhoton(j.features[0]) : null;
        return s && { address: s.label, city: s.city, country: s.country, lat: lat, lng: lng };
      });
  }
  function addressAt(lat, lng) {
    return reverseAt(lat, lng, '&layer=house&layer=street').then(function (p) { return p || reverseAt(lat, lng, ''); });
  }
  function placeHere() {
    return geoState().then(function (state) {
      if (state === 'denied') return { problem: 'blocked' };
      return new Promise(function (done) {
        navigator.geolocation.getCurrentPosition(function (p) { done(p.coords); }, function (e) {
          if (e.code !== 1) return done({ problem: e.code === 3 ? 'timeout' : 'unavailable' });
          // A closed prompt can come again; Block only through the site settings.
          geoState().then(function (s) { done({ problem: s === 'denied' ? 'blocked' : 'denied' }); });
        }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
      });
    }).then(function (c) {
      if (c.problem) return c;
      if (c.accuracy > 200) return { problem: 'vague' };
      var lat = hereRound(c.latitude), lng = hereRound(c.longitude), E = EUROPE;
      if (lng < E.west || lng > E.east || lat < E.south || lat > E.north) return { problem: 'not_served' };
      return addressAt(lat, lng).then(function (p) {
        return !p ? { problem: 'not_found' } : inList(SERVED_CC, p.country) ? { place: p } : { problem: 'not_served' };
      }, function () { return { problem: 'busy' }; });
    }).catch(function () { return { problem: 'unavailable' }; });
  }
  var HERE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="6.5" fill="none" stroke="currentColor" stroke-width="1.9"/>'
    + '<circle cx="12" cy="12" r="2.4" fill="currentColor"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg>';

  // Suggestions under an address field while the visitor types (a combobox: arrows, Enter, Escape).
  // Picking one keeps that exact place on the field (input._place); typing again drops it.
  // With HERE_OK, the first row while the field has the focus is My location; what stops it
  // goes to the form as a dv-here event (its detail the text, '' to clear it).
  // The X on the right empties the field as if the visitor had deleted it all, and the field keeps the focus.
  var sgN = 0;
  var CLEAR_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="currentColor"/>'
    + '<path d="M8.5 8.5l7 7M15.5 8.5l-7 7" stroke="#0A1222" stroke-width="2.2" stroke-linecap="round"/></svg>';
  function Suggest(input) {
    var label = input.closest('label'), box = d.createElement('div'), list = d.createElement('ul'), id = 'sg' + (++sgN);
    var items = [], shown = [], active = -1, timer = 0, ctl = null, seq = 0;
    // My location's row, and its answer only while nothing was typed since it was asked for.
    var here = HERE_OK ? { here: true } : null, locating = false, hereN = 0;
    var clear = d.createElement('button');
    box.className = 'af';
    label.parentNode.insertBefore(box, label);
    box.appendChild(label);
    box.appendChild(clear);
    box.appendChild(list);
    clear.type = 'button';
    clear.className = 'clr';
    clear.setAttribute('aria-label', T.clear_addr);
    clear.title = T.clear_addr;
    clear.innerHTML = CLEAR_ICON;
    clear.addEventListener('mousedown', function (e) { e.preventDefault(); }); // the field keeps the focus (and a phone its keyboard)
    clear.addEventListener('click', function () {
      input.value = '';
      input.dispatchEvent(new Event('input', { bubbles: true })); // drops the picked place; the form's trip is edited
      input.focus({ preventScroll: true });
    });
    list.className = 'sugg';
    list.id = id;
    list.hidden = true;
    list.setAttribute('role', 'listbox');
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-autocomplete', 'list');
    input.setAttribute('aria-expanded', 'false');
    input.setAttribute('aria-controls', id);
    input.setAttribute('autocomplete', 'off'); // the browser's own list would cover ours

    function close() {
      list.hidden = true;
      active = -1;
      input.setAttribute('aria-expanded', 'false');
      input.removeAttribute('aria-activedescendant');
    }
    function render() {
      shown = (here && (locating || d.activeElement === input) ? [here] : []).concat(items);
      list.innerHTML = shown.map(function (s, i) {
        var a = '<li role="option" id="' + id + '-' + i + '" aria-selected="false" data-i="' + i + '"';
        if (s.here) return a + ' class="here' + (locating ? ' busy' : '') + '"><b>' + HERE_ICON + esc(locating ? T.here_finding : T.here_row) + '</b></li>';
        var parts = s.label.split(', ');
        return a + '><b>' + esc(parts[0]) + '</b>'
          + (parts.length > 1 ? '<span>' + esc(parts.slice(1).join(', ')) + '</span>' : '') + '</li>';
      }).join('');
      active = -1;
      list.hidden = !shown.length;
      input.setAttribute('aria-expanded', shown.length ? 'true' : 'false');
    }
    function mark(i) {
      active = i;
      $$('li', list).forEach(function (li, j) { li.setAttribute('aria-selected', j === i ? 'true' : 'false'); });
      input.setAttribute('aria-activedescendant', id + '-' + i);
    }
    function choose(i) {
      var s = shown[i];
      if (!s) return;
      if (s.here) return locate();
      input.value = s.label;
      input._place = s;
      close();
      input.dispatchEvent(new CustomEvent('dv-pick', { bubbles: true }));
    }
    function tell(text) { input.dispatchEvent(new CustomEvent('dv-here', { bubbles: true, detail: text })); }
    function locate() {
      if (locating) return;
      var n = ++hereN;
      locating = true;
      render();
      tell('');
      placeHere().then(function (r) {
        if (n !== hereN) return;
        locating = false;
        if (!r.place) {
          render();
          return tell(T[HERE_TEXT[r.problem]] || T.here_unavailable);
        }
        input.value = r.place.address;
        input._place = r.place;
        items = [];
        close();
        // A new trip for the form (edited) and its clock (the pickup's zone).
        input.dispatchEvent(new Event('change', { bubbles: true }));
        input.dispatchEvent(new CustomEvent('dv-pick', { bubbles: true }));
      });
    }
    input.addEventListener('focus', function () {
      if (input._place) items = [];
      if (here) render();
    });
    input.addEventListener('input', function () {
      input._place = null;
      hereN++;
      locating = false;
      clearTimeout(timer);
      var q = input.value.trim();
      if (q.length < 3) { seq++; items = []; return here ? render() : close(); }
      timer = setTimeout(function () {
        var n = ++seq;
        if (ctl) ctl.abort();
        ctl = window.AbortController ? new AbortController() : null;
        searchPlaces(q, ctl ? ctl.signal : undefined).then(function (r) {
          if (n !== seq || d.activeElement !== input) return;
          items = r.slice(0, 5);
          render();
        }, noop);
      }, 220);
    });
    input.addEventListener('keydown', function (e) {
      if (list.hidden) return;
      var n = shown.length;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        mark(e.key === 'ArrowDown' ? (active + 1) % n : active <= 0 ? n - 1 : active - 1);
      } else if (e.key === 'Enter' && active >= 0) {
        e.preventDefault();
        choose(active);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation(); // only the list closes
        close();
      }
    });
    input.addEventListener('blur', function () { setTimeout(function () { if (!locating) close(); }, 120); });
    list.addEventListener('mousedown', function (e) { e.preventDefault(); }); // the field keeps the focus (and a phone its keyboard)
    list.addEventListener('click', function (e) { var li = e.target.closest('li'); if (li) choose(+li.dataset.i); });
    return { close: close };
  }

  // ---------------------------------------------------------------- payments (Stripe)

  // Stripe's public key, the apps' one: scripts/build-site.py writes it here from src/lib/stripe-key.json.
  var STRIPE_PK = 'pk_live_51USkYXBQ58pih65EmjrqNqkCKquUFGTTS7hbYjfHkdkIFfUJXDHrkVyTcQfPo5aCkeyO8lBzXZsl4W8WqnbSEXiQ00N5xobJgV';
  // Stripe's Payment Element in the card's colours: dark fields, the site's blue.
  var APPEARANCE = {
    theme: 'night',
    variables: {
      colorPrimary: '#0064D2', colorBackground: '#18213A', colorText: '#FFFFFF', colorTextSecondary: '#C3CEDF',
      colorTextPlaceholder: '#8996AC', colorIcon: '#C3CEDF', colorDanger: '#FFB4A8',
      fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", sans-serif',
      fontSizeBase: '16px', borderRadius: '12px', spacingUnit: '4px'
    },
    rules: {
      '.Input': { border: '1.5px solid #34405A', boxShadow: 'none' },
      '.Input:focus': { border: '1.5px solid #8CBDF5', boxShadow: 'none' },
      '.Input--invalid': { border: '1.5px solid #FF9B8A' },
      '.Label': { fontSize: '12.5px', fontWeight: '700', color: '#C3CEDF' },
      '.Tab': { border: '1.5px solid #34405A', backgroundColor: '#18213A', boxShadow: 'none' },
      '.Tab--selected': { border: '1.5px solid #8CBDF5', backgroundColor: '#1E2A4A' }
    }
  };
  // The browser's country (pl-PL: PL), or undefined. create-order adds the local payment methods
  // of that country (Bancontact in Belgium, Bizum in Spain...) to those of the trip's countries.
  function browserCountry() {
    var langs = (navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language || '']);
    for (var i = 0; i < langs.length; i++) {
      var m = /^[a-z]{2,3}-([a-z]{2})/i.exec(langs[i] || '');
      if (m) return m[1].toUpperCase();
    }
    return undefined;
  }
  // Stripe.js has to come from js.stripe.com. Fetched once, when a price is first shown.
  var stripeReq = null;
  function loadStripe() {
    if (!stripeReq) {
      stripeReq = new Promise(function (ok, no) {
        var ready = function () { if (window.Stripe) ok(window.Stripe(STRIPE_PK)); else no(new Error('No Stripe.js')); };
        if (window.Stripe) return ready();
        var s = d.createElement('script');
        s.src = 'https://js.stripe.com/v3/';
        s.onload = ready;
        s.onerror = function () { s.remove(); no(new Error('Stripe.js did not load')); };
        d.head.appendChild(s);
      });
      stripeReq.catch(function () { stripeReq = null; }); // the next try fetches it again
    }
    return stripeReq;
  }

  // A booking or cancellation function that did not run at all (not deployed: 404; did not
  // start: a 5xx without the function's own { error }) can't report itself: the page tells
  // the Admin app, once per kind, with nothing about the visitor (report_function_failure).
  var fnFailures = {};
  function reportFnFailure(name, status, j) {
    if (name !== 'create-order' && name !== 'cancel-order') return;
    if (j.error || !(status === 404 || status >= 500)) return;
    var code = typeof j.code === 'string' ? j.code : null, key = name + status + code;
    if (fnFailures[key]) return;
    fnFailures[key] = 1;
    fetch(SB + '/rest/v1/rpc/report_function_failure', {
      method: 'POST', headers: { apikey: KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_app: 'website', p_platform: 'web', p_version: null, p_function: name, p_status: status, p_code: code })
    }).catch(function () {});
  }

  // POST to one of the project's edge functions as the signed-in visitor.
  function callFn(name, body, token) {
    return fetch(SB + '/functions/v1/' + name, {
      method: 'POST', body: JSON.stringify(body),
      headers: { apikey: KEY, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }
    }).then(function (r) {
      return r.text().then(function (txt) {
        var j = {};
        try { j = txt ? JSON.parse(txt) : {}; } catch (e) {}
        if (r.ok) return j;
        reportFnFailure(name, r.status, j);
        var e = new Error(j.error || 'HTTP ' + r.status);
        e.status = r.status;
        e.code = j.code;
        e.params = j.params;
        // create-order's booking_exists names the trip already booked (in params, or on its own).
        e.orderId = (j.params && j.params.orderId) || j.orderId || null;
        throw e;
      });
    });
  }
  function busyBtn(btn, on, label) {
    if (on) {
      if (btn._label == null) btn._label = btn.textContent;
      btn.disabled = true; btn.classList.add('busy');
      if (label) btn.textContent = label;
    } else if (btn._label != null) {
      btn.disabled = false; btn.classList.remove('busy');
      btn.textContent = btn._label; btn._label = null;
    }
  }

  // Martin's cancellation rule (2026-10-28) as the booking card and the trip page state it, the
  // same numbers as src/lib/cancel-rule.ts and cancellation_steps() in the database (migration
  // 20261103110000_today_refunds), which decides each cancellation; scripts/app-tests/cancel-rule.test.mjs
  // holds the copies equal. Before a transporter accepts, and until 48 hours before pickup: all back
  // but the cancellation charge; then 75% back until 24 hours before, and 50% until the pickup time.
  var CANCEL_RULE = { chargeCents: 359, freeHours: 48, midHours: 24, midRefundPct: 75, lateRefundPct: 50 };
  // The terms this page's checkout shows (supabase/functions/_shared/terms.ts TERMS_VERSION, held equal by
  // scripts/app-tests/cancel-rule.test.mjs): create-order keeps the trip on that version's cancellation steps.
  var TERMS_VERSION = '2026-11-03';

  // ---------------------------------------------------------------- booking card (home)
  //
  // Book your trip books the whole trip in place, one or two questions at a time like the Join
  // Transporters form (batch 20; Martin: "question question slide question question slide"): its
  // steps slide inside the card under a progress line, and the page never changes. Where (from,
  // to), When (Book ahead with the date and time, or Today with a window) and Who (passengers, bags) are the trip
  // form's own slides; then the van and a note, the summary with the agree box and Pay, the
  // payment and the booked trip. Paying needs an account: signed out, "Log in to pay" slides the
  // account card over it, and the payment step is ready behind it by the time it slides back.
  // Each step is a history entry, so Back goes one step back. While the visitor is away at
  // Google, Apple or their bank, the trip waits in sessionStorage (TRIP).

  var TRIP = 'domivan-trip';
  var tripStore = {
    get: function () { try { return JSON.parse(sessionStorage.getItem(TRIP)); } catch (e) { return null; } },
    set: function (v) { try { sessionStorage.setItem(TRIP, JSON.stringify(v)); } catch (e) {} },
    del: function () { try { sessionStorage.removeItem(TRIP); } catch (e) {} }
  };
  // The steps in order; the first three (BK_QS) are the questions of the trip form. Every step but
  // done counts in "Step n of 6".
  var BK_ORDER = ['where', 'when', 'who', 'van', 'price', 'pay', 'done'], BK_QS = ['where', 'when', 'who'];
  var STEPS = {};
  BK_ORDER.forEach(function (n, i) { STEPS[n] = i; });
  // The steps the website statistics count (countStep), once per visit each.
  var BK_STATS = { when: 'booking_started', price: 'price_shown', pay: 'pay_opened' };
  var IC = {
    cal: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5" rx="3" fill="none" stroke="currentColor" stroke-width="1.9"/><path d="M3.5 10h17M8 3v4M16 3v4" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg>',
    pax: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="3.6" fill="none" stroke="currentColor" stroke-width="1.9"/><path d="M5 20c.8-3.6 3.6-5.6 7-5.6s6.2 2 7 5.6" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg>',
    bag: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="7" width="14" height="12.5" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.9"/><path d="M9.5 7V4.6h5V7M9 19.5v1.6M15 19.5v1.6" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    km: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 19c3-1 3-6 7-7s4-6 7-7" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-dasharray="2.2 3"/><circle cx="5" cy="19" r="2" fill="currentColor"/><circle cx="19" cy="5" r="2" fill="currentColor"/></svg>',
    lock: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10.5" width="14" height="10" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.9"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" fill="none" stroke="currentColor" stroke-width="1.9"/></svg>',
    ok: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 12.5 4 4 8-9" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    doc: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 3.5h7.5l4.5 4.5v12.5h-12z" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"/><path d="M14 3.5V8h4.5M9.5 12.5h5.5M9.5 16h5.5" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg>',
    call: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.6 3.5h2.6l1.6 4.2-2 1.4a11 11 0 0 0 6.1 6.1l1.4-2 4.2 1.6v2.6a2 2 0 0 1-2.2 2A16.5 16.5 0 0 1 4.6 5.7a2 2 0 0 1 2-2.2z" fill="currentColor"/></svg>'
  };
  // ---------------------------------------------------------------- the pickup's date and time
  //
  // The booking card's own date and time picker (batch 19; Martin: the browser's one "looks really
  // raw"). Two buttons, as in the apps (src/components/wall-picker.tsx): the date opens a month,
  // Monday first, in the page's language; the time a grid of quarter hours, an hour a row. On a
  // computer each opens under its button, on a phone as a sheet from the bottom. The value stays
  // the clock reading in the form's own "when" field, hidden now (wallDT, parseDT), on the pickup's
  // clock (opts.zone()); what can be picked runs from earliestWall() to latestWall(). Without JavaScript the page
  // keeps the browser's field.
  var QUARTER = 15;
  // The first pickup offered: 3 hours from now (what create-order takes), on the next quarter hour
  // of the pickup's clock (the visitor's while the pickup isn't known), as the apps' earliestPickup.
  // In the hour the clocks go back a reading means its first time, so the first one late enough
  // can be an hour on.
  function earliestWall(zone, now) {
    var step = QUARTER * 60e3, soonest = now + 3 * 3600e3;
    for (var ms = Math.ceil(soonest / step) * step; ; ms += step) {
      var w = wallOf(new Date(ms), zone);
      if (wallMoment(w, zone).getTime() >= soonest) return w;
    }
  }
  // The last pickup offered: 365 days from now (create-order's PICKUP_MAX_DAYS), on the last quarter
  // hour before it, as the apps' latestPickup.
  var MAX_AHEAD_DAYS = 365;
  function latestWall(zone, now) {
    var step = QUARTER * 60e3, latest = now + MAX_AHEAD_DAYS * 864e5;
    for (var ms = Math.floor(latest / step) * step; ; ms -= step) {
      var w = wallOf(new Date(ms), zone);
      if (wallMoment(w, zone).getTime() <= latest) return w;
    }
  }
  function dayNum(w) { return w.year * 1e4 + w.month * 100 + w.day; }
  function wallNum(w) { return dayNum(w) * 1e4 + w.hour * 100 + w.minute; }
  function numWall(n, hour, minute) { return { year: Math.floor(n / 1e4), month: Math.floor(n / 100) % 100, day: n % 100, hour: hour, minute: minute }; }
  // A reading in the page's language: written as a UTC reading on UTC's clock, so it stays the reading.
  function wallName(lang, parts, w) {
    var t = new Date(Date.UTC(w.year, w.month - 1, w.day, w.hour || 0, w.minute || 0));
    try { return new Intl.DateTimeFormat(locale(lang), Object.assign({ timeZone: 'UTC' }, parts)).format(t); } catch (e) { return wallDT(w).replace('T', ' '); }
  }
  function upFirst(s) { return s.charAt(0).toLocaleUpperCase() + s.slice(1); }
  var WP_IC = {
    clock: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="1.9"/><path d="M12 7.5V12l3 2" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    prev: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14.5 5.5 8 12l6.5 6.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    next: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9.5 5.5 16 12l-6.5 6.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    x: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>'
  };
  var DAY_SHORT = { weekday: 'short', day: 'numeric', month: 'short' };
  var wpN = 0;
  var DAY_LONG = { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' };
  function WhenPicker(input, opts) {
    var L = T, lang = L.lang, label = input.closest('label'), phone = window.matchMedia('(max-width: 860px)');
    // The label becomes a group: it holds two buttons now, and a label names one control only.
    var group = d.createElement('div'), cap = $('small', label), btns = d.createElement('div');
    group.className = label.className;
    group.setAttribute('role', 'group');
    cap.id = 'wp-cap' + (++wpN);
    group.setAttribute('aria-labelledby', cap.id);
    label.parentNode.replaceChild(group, label);
    input.type = 'hidden';
    btns.className = 'wp-btns';
    btns.innerHTML = '<button type="button" class="wp-btn wp-date" aria-haspopup="dialog" aria-expanded="false">' + IC.cal + '<span></span></button>'
      + '<button type="button" class="wp-btn wp-time" aria-haspopup="dialog" aria-expanded="false">' + WP_IC.clock + '<span></span></button>';
    group.appendChild(cap);
    group.appendChild(btns);
    group.appendChild(input);
    var dateBtn = $('.wp-date', btns), timeBtn = $('.wp-time', btns);
    var pop = null, scrim = null, mode = null, opener = null, view = null;

    function zone() { return opts.zone(); }
    function first() { return earliestWall(zone(), Date.now()); }
    function last() { return latestWall(zone(), Date.now()); }
    function value() { return parseDT(input.value) || first(); }
    // The buttons say the reading, as the apps' do: the date without its year in this year.
    function show() {
      var w = parseDT(input.value), dt = '', tm = '';
      if (w) {
        dt = wallName(lang, w.year === new Date().getFullYear() ? DAY_SHORT : Object.assign({ year: 'numeric' }, DAY_SHORT), w);
        tm = wallName(lang, TIME, w);
      }
      $('span', dateBtn).textContent = dt;
      $('span', timeBtn).textContent = tm;
      dateBtn.setAttribute('aria-label', L.wp_date + ': ' + dt);
      timeBtn.setAttribute('aria-label', L.wp_time + ': ' + tm);
    }
    function set(w) {
      input.value = wallDT(w);
      show();
      input.dispatchEvent(new Event('change', { bubbles: true })); // the form's trip is edited, its clock note redone
    }

    function head(title, sub) {
      return '<div class="wp-head"><b>' + esc(title) + '</b>' + (sub ? '<span>' + esc(sub) + '</span>' : '')
        + '<button type="button" class="wp-x" aria-label="' + esc(L.pn_close) + '">' + WP_IC.x + '</button></div>';
    }
    // The month in view: a button a day; days before the first pickup and after the last are off.
    function drawDate(focus) {
      var y = view.year, m = view.month, lead = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7;
      var days = new Date(Date.UTC(y, m, 0)).getUTCDate(), min = dayNum(first()), max = dayNum(last()), today = dayNum(wallOf(new Date(), zone()));
      var cur = parseDT(input.value), at = cur ? dayNum(cur) : 0, i;
      var h = head(L.wp_date) + '<div class="wp-month">'
        + '<button type="button" class="wp-nav" data-go="-1" aria-label="' + esc(L.wp_prev) + '"' + (y * 100 + m <= Math.floor(min / 100) ? ' disabled' : '') + '>' + WP_IC.prev + '</button>'
        + '<h3 id="wp-month" aria-live="polite">' + esc(upFirst(wallName(lang, { month: 'long', year: 'numeric' }, { year: y, month: m, day: 1 }))) + '</h3>'
        + '<button type="button" class="wp-nav" data-go="1" aria-label="' + esc(L.wp_next) + '"' + (y * 100 + m >= Math.floor(max / 100) ? ' disabled' : '') + '>' + WP_IC.next + '</button></div>'
        + '<table class="wp-grid" role="grid" aria-labelledby="wp-month"><thead><tr>';
      for (i = 0; i < 7; i++) { // 1 January 2024 was a Monday
        var wd = { year: 2024, month: 1, day: 1 + i };
        h += '<th scope="col" abbr="' + esc(wallName(lang, { weekday: 'long' }, wd)) + '">' + esc(wallName(lang, { weekday: 'short' }, wd)) + '</th>';
      }
      h += '</tr></thead><tbody>';
      for (i = 0; i < Math.ceil((lead + days) / 7) * 7; i++) {
        var dd = i - lead + 1, n = y * 1e4 + m * 100 + dd;
        if (i % 7 === 0) h += '<tr>';
        h += dd < 1 || dd > days ? '<td></td>' : '<td><button type="button" class="wp-day" tabindex="-1" data-n="' + n + '" aria-label="'
          + esc(wallName(lang, DAY_LONG, numWall(n, 12, 0))) + '"' + (n === at ? ' aria-pressed="true"' : '') + (n === today ? ' aria-current="date"' : '')
          + (n < min || n > max ? ' disabled' : '') + '>' + dd + '</button></td>';
        if (i % 7 === 6) h += '</tr>';
      }
      pop.innerHTML = h + '</tbody></table>';
      var to = $('.wp-day[data-n="' + (focus || at) + '"]:not(:disabled)', pop) || $('.wp-day:not(:disabled)', pop);
      if (to) to.tabIndex = 0;
      return to;
    }
    // The chosen day's quarter hours, an hour a row, from the first pickup to the last; a reading the
    // clocks skip (the hour they go forward) is off.
    function drawTime(focus) {
      var w = value(), min = wallNum(first()), max = wallNum(last()), at = parseDT(input.value), atNum = at ? wallNum(at) : 0, z = zone();
      var h = head(L.wp_time, upFirst(wallName(lang, DAY_SHORT, w))) + '<div class="wp-scroll"><table class="wp-grid wp-tg" role="grid" aria-label="'
        + esc(L.wp_time) + '"><tbody>';
      for (var hour = 0; hour < 24; hour++) {
        if (wallNum({ year: w.year, month: w.month, day: w.day, hour: hour, minute: 59 }) < min) continue;
        if (wallNum({ year: w.year, month: w.month, day: w.day, hour: hour, minute: 0 }) > max) break;
        h += '<tr>';
        for (var minute = 0; minute < 60; minute += QUARTER) {
          var x = { year: w.year, month: w.month, day: w.day, hour: hour, minute: minute }, n = wallNum(x);
          var real = wallNum(wallOf(wallMoment(x, z), z)) === n;
          h += '<td><button type="button" class="wp-q" tabindex="-1" data-n="' + n + '"' + (n === atNum ? ' aria-pressed="true"' : '')
            + (n < min || n > max || !real ? ' disabled' : '') + '>' + pad2(hour) + ':' + pad2(minute) + '</button></td>';
        }
        h += '</tr>';
      }
      pop.innerHTML = h + '</tbody></table></div>';
      var to = $('.wp-q[data-n="' + (focus || atNum) + '"]:not(:disabled)', pop) || $('.wp-q:not(:disabled)', pop);
      if (to) {
        to.tabIndex = 0;
        var box = $('.wp-scroll', pop), row = to.closest('tr');
        box.scrollTop = Math.max(0, row.offsetTop - box.clientHeight / 2 + row.offsetHeight / 2);
      }
      return to;
    }
    function draw(focus) {
      var to = mode === 'date' ? drawDate(focus) : drawTime(focus);
      place();
      return to;
    }

    // Under the buttons on a computer (above them if there is no room below); a sheet on a phone.
    function place() {
      if (!pop) return;
      var sheet = phone.matches;
      pop.classList.toggle('as-sheet', sheet);
      if (scrim) scrim.hidden = !sheet;
      if (sheet) { pop.style.left = pop.style.top = pop.style.width = ''; return; }
      var r = btns.getBoundingClientRect(), w = Math.max(r.width, mode === 'date' ? 320 : 300);
      pop.style.width = w + 'px';
      pop.style.left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8)) + 'px';
      var hgt = pop.offsetHeight, below = window.innerHeight - r.bottom - 14;
      pop.style.top = Math.max(8, below >= hgt || below >= r.top ? r.bottom + 6 : r.top - hgt - 6) + 'px';
    }
    function open(which) {
      close();
      mode = which;
      opener = which === 'date' ? dateBtn : timeBtn;
      var w = value();
      view = { year: w.year, month: w.month };
      scrim = d.createElement('div');
      scrim.className = 'wp-scrim';
      pop = d.createElement('div');
      pop.className = 'wp wp-for-' + which;
      pop.setAttribute('role', 'dialog');
      pop.setAttribute('aria-modal', 'true');
      pop.setAttribute('aria-label', which === 'date' ? L.wp_date : L.wp_time);
      pop.addEventListener('click', onPick);
      pop.addEventListener('keydown', onKey);
      scrim.addEventListener('click', function () { close(true); });
      d.body.appendChild(scrim);
      d.body.appendChild(pop);
      opener.setAttribute('aria-expanded', 'true');
      var to = draw();
      if (to) to.focus({ preventScroll: true });
      window.addEventListener('resize', place);
      window.addEventListener('scroll', place, true);
      window.addEventListener('popstate', away);
      d.addEventListener('pointerdown', outside, true);
    }
    function close(back) {
      if (!pop) return;
      pop.remove();
      scrim.remove();
      pop = scrim = null;
      dateBtn.setAttribute('aria-expanded', 'false');
      timeBtn.setAttribute('aria-expanded', 'false');
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('popstate', away);
      d.removeEventListener('pointerdown', outside, true);
      if (back) opener.focus({ preventScroll: true });
      mode = null;
    }
    function away() { close(); }
    function outside(e) { if (pop && !pop.contains(e.target) && !btns.contains(e.target) && e.target !== scrim) close(); }

    function onPick(e) {
      var b = e.target.closest('button');
      if (!b || b.disabled) return;
      if (b.classList.contains('wp-x')) return close(true);
      if (b.dataset.go) {
        var k = view.month - 1 + +b.dataset.go;
        view = { year: view.year + Math.floor(k / 12), month: ((k % 12) + 12) % 12 + 1 };
        draw();
        var again = $('[data-go="' + b.dataset.go + '"]', pop);
        return (again && !again.disabled ? again : $('.wp-day[tabindex="0"]', pop)).focus();
      }
      var n = +b.dataset.n, w = value(), min = first(), max = last(), next;
      if (b.classList.contains('wp-day')) {
        next = numWall(n, w.hour, w.minute);
        if (wallNum(next) < wallNum(min)) next = min; // that day's time has gone by: the first one left
        if (wallNum(next) > wallNum(max)) next = max; // the last day, after its last time: the last one
      } else next = numWall(Math.floor(n / 1e4), Math.floor(n / 100) % 100, n % 100);
      set(next);
      close(true);
    }
    // Arrows move a day (a quarter hour), up and down a week (an hour); Home and End go to the row's
    // ends; Page Up and Down a month (with Shift a year). Escape closes; Tab stays inside.
    function onKey(e) {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); return close(true); }
      if (e.key === 'Tab') {
        var all = $$('button:not(:disabled)', pop).filter(function (b) { return b.tabIndex >= 0; });
        var i = all.indexOf(d.activeElement), j = e.shiftKey ? (i <= 0 ? all.length - 1 : i - 1) : (i + 1) % all.length;
        e.preventDefault();
        return all[j] && all[j].focus();
      }
      var b = e.target.closest('.wp-day, .wp-q');
      if (!b) return;
      var to = mode === 'date' ? dayKey(+b.dataset.n, e.key, e.shiftKey) : timeKey(b, e.key);
      if (to === false) return;
      e.preventDefault();
      if (to) to.focus();
    }
    function dayKey(n, key, shift) {
      var t = Date.UTC(Math.floor(n / 1e4), Math.floor(n / 100) % 100 - 1, n % 100), day = 864e5, wd = (new Date(t).getUTCDay() + 6) % 7;
      var step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7, Home: -wd, End: 6 - wd }[key];
      if (step !== undefined) t += step * day;
      else if (key === 'PageUp' || key === 'PageDown') {
        var x = new Date(t), k = x.getUTCMonth() + (key === 'PageUp' ? -1 : 1) * (shift ? 12 : 1);
        var y = x.getUTCFullYear() + Math.floor(k / 12), mo = ((k % 12) + 12) % 12;
        t = Date.UTC(y, mo, Math.min(x.getUTCDate(), new Date(Date.UTC(y, mo + 1, 0)).getUTCDate()));
      } else return false;
      var at = new Date(t), to = Math.min(Math.max(at.getUTCFullYear() * 1e4 + (at.getUTCMonth() + 1) * 100 + at.getUTCDate(), dayNum(first())), dayNum(last()));
      var there = $('.wp-day[data-n="' + to + '"]', pop);
      if (!there) {
        view = { year: Math.floor(to / 1e4), month: Math.floor(to / 100) % 100 };
        return draw(to);
      }
      $$('.wp-day', pop).forEach(function (x) { x.tabIndex = -1; });
      there.tabIndex = 0;
      return there;
    }
    function timeKey(b, key) {
      var all = $$('.wp-q', pop), i = all.indexOf(b), col = i % 4;
      var step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -4, ArrowDown: 4, Home: -col, End: 3 - col, PageUp: -16, PageDown: 16 }[key];
      if (step === undefined) return false;
      var j = Math.max(0, Math.min(all.length - 1, i + step)), dir = step < 0 ? -1 : 1;
      while (all[j] && all[j].disabled) j += dir; // past the times already gone (or skipped by the clocks)
      if (!all[j]) return null;
      all.forEach(function (x) { x.tabIndex = -1; });
      all[j].tabIndex = 0;
      return all[j];
    }

    dateBtn.addEventListener('click', function () { if (mode === 'date') close(true); else open('date'); });
    timeBtn.addEventListener('click', function () { if (mode === 'time') close(true); else open('time'); });
    // Today picks a window from its own list.
    opts.form.addEventListener('change', function (e) { if (e.target.name === 'kind') close(); });
    return { show: show, close: close };
  }

  // Set by start() before the home page's card starts: back from the bank (?booked=...), or from
  // Google or Apple.
  var stripeBack = null, oauthBack = false;

  function Book(card, main) {
    var L = T, f = $('form.bk-trip', card), el = f.elements, panes = $('.panes', card), h2 = $('h2', card);
    var title0 = h2.textContent, P = { trip: f }, cur = f, step = 'where';
    var trip = null, van = 'standard', prefer = null, order = null, ed = 0;
    var stripe = null, els = null, pe = null, busy = false, paying = false, wantPay = false, afterLogin = null, forgetting = false;
    // reach: the last step the answers on the card have reached; changing an answer takes it back
    // to that question (browser Forward goes no further than reach).
    var reach = 0;
    f.noValidate = true; // our own messages, in the page's language

    // The back arrow in the card's header row, shown after the first step.
    var back = d.createElement('button');
    back.type = 'button';
    back.className = 'back-btn';
    back.title = L.back;
    back.setAttribute('aria-label', L.back);
    back.innerHTML = CHEV;
    h2.parentNode.insertBefore(back, h2.parentNode.firstChild);
    h2.setAttribute('tabindex', '-1');
    // The progress line under the header, as in the Join form (the same .progress).
    var bar = d.createElement('div');
    bar.className = 'progress bk-bar';
    bar.setAttribute('aria-hidden', 'true');
    bar.innerHTML = '<span></span>';
    h2.parentNode.parentNode.insertBefore(bar, h2.parentNode.nextSibling);
    function progress(name) { $('span', bar).style.width = Math.round((STEPS[name] + 1) / BK_ORDER.length * 100) + '%'; }
    progress('where');

    // Each step's "Step n of 6" and its question, which takes the focus when the step comes in.
    function stepNo(name) { return '<p class="bk-n">' + esc(fill(L.bk_step, { n: STEPS[name] + 1, total: BK_ORDER.length - 1 })) + '</p>'; }
    function ask(name, text) { return stepNo(name) + '<h3 class="bk-ask" tabindex="-1">' + esc(text) + '</h3>'; }
    // The trip form's questions are its slides (Q); the form's button is Continue on each, See price on the last.
    var qs = $('.bk-qs', f), Q = {}, tripBtn = $('.go', f), seePrice = tripBtn.textContent;
    $$('.bk-q', f).forEach(function (q) {
      var name = q.dataset.q;
      Q[name] = q;
      q.insertAdjacentHTML('afterbegin', ask(name, L['bk_q_' + name]));
      setOn(q, name === 'where');
    });
    qs._front = Q.where;
    tripBtn.textContent = L.bk_next;
    card.classList.add('slides'); // without JavaScript the questions stand one under the other

    function pane(name, html) {
      var p = d.createElement('div');
      p.className = 'pane bk-' + name;
      p.dataset.pane = name;
      p.innerHTML = html;
      setOn(p, false);
      panes.appendChild(p);
      return (P[name] = p);
    }
    function leg(k, cls) {
      return '<div class="leg"><span class="' + cls + '" aria-hidden="true"></span><p><b class="' + k + '-city"></b><span class="' + k + '-addr"></span></p></div>';
    }
    // The van, with each one's price for this trip, and a note: two questions.
    pane('van', '<div class="book-body">' + ask('van', L.van_h)
      + '<fieldset class="vpick"><legend class="sr-only">' + esc(L.van_h) + '</legend><div class="vopts">' + VANS.map(function (v) {
        return '<label class="vopt ' + v + '"><input type="radio" name="van" value="' + v + '"><b>' + esc(L['v_' + v]) + '</b><span class="vprice"></span></label>';
      }).join('') + '</div><p class="vcap"></p></fieldset>'
      + '<label class="notes"><small>' + esc(L.note_label) + '</small><input name="notes" maxlength="500" autocomplete="off" placeholder="' + esc(L.ph_note) + '"></label>'
      + '<div class="msg" role="alert"></div>'
      + '</div><div class="book-foot"><button class="btn big go" type="button">' + esc(L.bk_next) + '</button></div>');
    // The summary before Pay: the trip, the van and the note, the total, the agree box.
    pane('price', '<div class="book-body">' + ask('price', L.bk_q_price)
      + '<div class="trip-sum"><div class="legs">' + leg('a', 'start') + leg('b', 'ring') + '</div><p class="facts"></p></div>'
      + '<dl class="bk-sum"></dl>'
      + '<div class="msg" role="alert"></div>'
      + '</div><div class="book-foot"><p class="total"><span>' + esc(L.total) + '</span><b></b></p>'
      + '<label class="consent agree"><input type="checkbox" name="agree"><span>' + agreeText() + '</span></label>'
      + '<button class="btn big go" type="button"></button><p class="fine"></p></div>');
    pane('pay', '<div class="book-body">' + stepNo('pay')
      + '<div class="pay-sum"><p class="ps-route"></p><b class="ps-price"></b></div><p class="ps-off" hidden></p>'
      + '<div class="pe-box"><div class="pe"></div><span class="spin" aria-hidden="true"></span></div>'
      + '<div class="msg" role="alert"></div>'
      + '</div><div class="book-foot"><button class="btn big go" type="button"></button><p class="secure">' + IC.lock + '<span>' + esc(L.secure) + '</span></p></div>');
    pane('done', '<div class="book-body">'
      + '<div class="done-top"><span class="tick" aria-hidden="true">' + IC.ok + '</span><h3>' + esc(L.done_h) + '</h3><p class="done-p"></p></div>'
      + '<dl class="done-sum"></dl>'
      + '</div><div class="book-foot"><a class="btn big" href="#trips">' + esc(L.my_trips) + '</a><button type="button" class="btn ghost another">' + esc(L.another) + '</button></div>');
    var notes = $('[name=notes]', P.van), vanBtn = $('.go', P.van), priceBtn = $('.go', P.price), payBtn = $('.go', P.pay);
    // "I have read the Terms ... and agree", unticked above Pay: Pay waits for it, and the tick holds
    // only for the trip, price and person it was given for (another van, trip or account: tick
    // again). create-order refuses a booking without it (terms: true).
    var agree = $('[name=agree]', P.price), agreedTo = null;
    function agreeKey() { return trip ? trip.kind + ' ' + cents() + ' ' + (signedInAs() || '') : null; }
    function agreedNow() { return !!agreedTo && agreedTo.trip === trip && agreedTo.key === agreeKey(); }
    agree.addEventListener('change', function () { agreedTo = agree.checked ? { trip: trip, key: agreeKey() } : null; syncPrice(); });
    // The box's words, with the terms and the privacy policy opening on this page, in its language.
    function agreeText() {
      return esc(L.bk_agree).replace('{terms}', '<a href="#terms">' + esc(L.pn_terms) + '</a>')
        .replace('{privacy}', '<a href="#privacy">' + esc(L.pn_privacy) + '</a>');
    }

    function msg(p, text, input) {
      $('.msg', p).textContent = text || '';
      $$('[aria-invalid]', p).forEach(function (i) { i.removeAttribute('aria-invalid'); });
      if (input) { input.setAttribute('aria-invalid', 'true'); input.focus({ preventScroll: true }); }
    }

    // ---- step 1: the trip
    // The pickup time is a reading on the pickup's clock (08:00 tomorrow to start with), picked
    // with the card's own picker (WhenPicker).
    var when = el.when;
    var whenPick = WhenPicker(when, { form: f, zone: function () { return placeZone(el.from._place); } });
    function morning() {
      var t0 = wallOf(new Date(Date.now() + 864e5), null);
      when.value = wallDT({ year: t0.year, month: t0.month, day: t0.day, hour: 8, minute: 0 });
    }
    morning();
    // Under it, once the pickup is known and the visitor's clock differs then: whose clock it
    // is ("Local time in Romania (GMT+3)."), as in the app.
    var zoneNote = d.createElement('p');
    zoneNote.className = 'bags-note zone-note';
    zoneNote.hidden = true;
    when.parentNode.parentNode.insertBefore(zoneNote, when.parentNode.nextSibling);
    function clockNote() {
      var p = el.from._place, zone = placeZone(p), x = parseDT(when.value), today = el.kind.value === 'today';
      var at = zone && (today || x) ? (today ? new Date() : wallMoment(x, zone)) : null;
      var gmt = at ? Z.zoneOffset(zone, at) : 0, show = !!at && gmt !== -at.getTimezoneOffset();
      zoneNote.hidden = !show;
      zoneNote.textContent = show ? fill(L.zone_note, { country: countryName(p.country, L.lang), gmt: Z.gmtLabel(gmt) }) : '';
      whenPick.show(); // the reading may have come from elsewhere (a trip kept from before)
    }
    // Today: the windows still open today on the pickup's clock, as in the apps. The list is drawn
    // again only when it changes, so a pick and its focus stay; Continue checks the pick again.
    var wins = $('.today-wins', f), winsKey = '';
    $('.today-note', f).textContent = L.today_note;
    function pickedWindow() { var r = $('[name=today_at]:checked', f); return r ? +r.value : null; }
    function fillToday() {
      var zone = placeZone(el.from._place), list = todayWindows(zone, new Date()), was = pickedWindow();
      var key = zone + ' ' + list.map(function (w) { return w.minutes; }).join(',');
      if (key === winsKey) return;
      winsKey = key;
      wins.innerHTML = list.length ? list.map(function (w) {
        return '<label class="twin"><input type="radio" name="today_at" value="' + w.minutes + '"' + (w.minutes === was ? ' checked' : '') + '><span>'
          + esc(clockText(w.start, zone, TIME, L.lang) + '–' + clockText(w.until, zone, TIME, L.lang)) + '</span></label>';
      }).join('') : '<p class="today-none">' + esc(L.today_none) + '</p>';
    }
    var sync = function () { card.classList.toggle('is-today', el.kind.value === 'today'); fillToday(); clockNote(); };
    f.addEventListener('change', sync);
    f.addEventListener('input', clockNote);
    f.addEventListener('dv-pick', clockNote);
    sync();
    // Every change to an answer: the price shown is no longer for this form, and the steps after
    // that question wait for its Continue again.
    function edited(q) { ed++; reach = Math.min(reach, STEPS[q] || 0); }
    function qOf(e) { var q = e.target.closest && e.target.closest('.bk-q'); return q ? q.dataset.q : 'where'; }
    f.addEventListener('input', function (e) { edited(qOf(e)); });
    f.addEventListener('change', function (e) { edited(qOf(e)); });
    $('.swap', f).addEventListener('click', function () {
      var a = el.from, b = el.to, v = a.value, p = a._place;
      a.value = b.value; b.value = v;
      a._place = b._place; b._place = p;
      edited('where');
      clockNote();
      msg(f, '');
    });
    $$('[data-step]', f).forEach(function (b) {
      b.addEventListener('click', function () {
        var i = b.parentNode.querySelector('input');
        i.value = Math.min(+i.max, Math.max(+i.min, (+i.value || 0) + +b.dataset.step));
        edited('who');
      });
    });
    Suggest(el.from);
    Suggest(el.to);
    // A trip with several addresses (batch 24 G3, as in the apps): a + under the pickup adds a
    // pickup line and a + under the destination a destination line (MAX_STOPS of each in all),
    // each an address field like the first with its own remove button. The route runs the
    // pickups first, then the destinations.
    var more = { from: [], to: [] }, routeBox = $('.route', f);
    function addBtn(side) {
      var b = d.createElement('button');
      b.type = 'button';
      b.className = 'add-stop';
      b.innerHTML = '<span aria-hidden="true">+</span>' + esc(side === 'from' ? L.bk_add_from : L.bk_add_to);
      b.addEventListener('click', function () {
        var input = addStop(side, '', null);
        edited('where');
        msg(f, '');
        input.focus({ preventScroll: true });
      });
      return b;
    }
    var adds = { from: addBtn('from'), to: addBtn('to') };
    el.from.closest('.af').after(adds.from);
    el.to.closest('.af').after(adds.to);
    function drawStops() {
      ['from', 'to'].forEach(function (side) {
        more[side].forEach(function (input, i) {
          $('small', input.closest('label')).textContent = fill(side === 'from' ? L.bk_from_n : L.bk_to_n, { n: i + 2 });
        });
        adds[side].hidden = more[side].length >= MAX_STOPS - 1;
      });
      routeBox.classList.toggle('more', more.from.length + more.to.length > 0);
    }
    function addStop(side, text, place) {
      var line = d.createElement('div'), label = d.createElement('label'), input = d.createElement('input'), rm = d.createElement('button');
      var list = more[side], before = list.length ? list[list.length - 1].closest('.xline') : el[side].closest('.af');
      line.className = 'xline';
      label.appendChild(d.createElement('small'));
      input.placeholder = el.from.placeholder;
      input.value = text;
      label.appendChild(input);
      line.appendChild(label);
      rm.type = 'button';
      rm.className = 'rm-stop';
      rm.setAttribute('aria-label', L.bk_rm_stop);
      rm.title = L.bk_rm_stop;
      rm.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12h12" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>';
      rm.addEventListener('click', function () {
        list.splice(list.indexOf(input), 1);
        line.remove();
        drawStops();
        edited('where');
        msg(f, '');
      });
      line.appendChild(rm);
      before.after(line);
      list.push(input);
      Suggest(input);
      input._place = place;
      drawStops();
      return input;
    }
    function clearStops() {
      ['from', 'to'].forEach(function (side) {
        more[side].forEach(function (input) { input.closest('.xline').remove(); });
        more[side] = [];
      });
      drawStops();
    }
    // Every address line in route order, and the trip's ends and stops from their places.
    function lines() { return [el.from].concat(more.from, [el.to], more.to); }
    function asStop(kind) { return function (p) { return Object.assign({}, p, { kind: kind }); }; }
    function routeOf(places) {
      var n = 1 + more.from.length, ups = places.slice(0, n), downs = places.slice(n);
      return { a: ups[0], b: downs[downs.length - 1], via: ups.slice(1).map(asStop('pickup')).concat(downs.slice(0, -1).map(asStop('dropoff'))) };
    }
    function routeText(t) { return [t.from].concat(t.via || [], [t.to]).map(function (x) { return x.city; }).join(' → '); }
    // My location could not fill a field: why, where the form's messages go.
    f.addEventListener('dv-here', function (e) { msg(f, e.detail); });
    // Picked the pickup: on to the destination if it is still empty.
    f.addEventListener('dv-pick', function (e) { if (e.target === el.from && !el.to.value.trim()) el.to.focus({ preventScroll: true }); });
    f.addEventListener('submit', function (e) { e.preventDefault(); next(); });

    // Continue on a question: its answers and those before it are checked as create-order will
    // check them, and a problem shows on the question it is about. The addresses are looked up
    // once (Back and Continue again don't ask again). See price, the last one, makes the trip.
    function next() {
      if (busy || paying || BK_QS.indexOf(step) < 0) return;
      var at = step, upTo = STEPS[at], a = el.from.value.trim(), b = el.to.value.trim(), today = el.kind.value === 'today', wall = null;
      if (!a) return problem('where', L.err_from, el.from);
      if (!b) return problem('where', L.err_to, el.to);
      var gap = more.from.concat(more.to).filter(function (i) { return !i.value.trim(); })[0];
      if (gap) return problem('where', L.bk_stop_missing, gap);
      if (upTo >= STEPS.when && !today) {
        wall = parseDT(when.value);
        if (!wall) return problem('when', L.err_when, when);
      }
      if (upTo >= STEPS.when && today && pickedWindow() === null) return problem('when', L.today_pick, $('.today-wins input', f));
      var pax = +el.pax.value, bags = +(el.bags.value || 0);
      if (upTo >= STEPS.who) {
        if (!(pax >= 1 && pax <= PEOPLE.max && pax % 1 === 0)) return problem('who', L.err_pax, el.pax);
        if (!(bags >= 0 && bags <= 40 && bags % 1 === 0)) return problem('who', L.err_bags, el.bags);
      }
      var all = lines(), e0 = ed, look = all.some(function (i) { return !i._place; });
      // Edited, or gone, while the addresses were looked up: that answer is for an older trip.
      var stale = function () { return ed !== e0 || step !== at || !card.isConnected; };
      msg(f, '');
      busy = true;
      if (look) busyBtn(tripBtn, true, L.checking);
      Promise.all(all.map(function (i) { return i._place || findPlace(i.value.trim()); })).then(function (found) {
        if (stale()) return;
        for (var k = 0; k < all.length; k++) {
          if (!found[k]) return problem('where', fill(L.err_not_found, { q: all[k].value.trim() }), all[k]);
        }
        // r: the first pickup and the last destination; via: the stops between, in order.
        var route = routeOf(found), r = [route.a, route.b], via = route.via;
        if (!routeOk(r[0], r[1], via)) return problem('where', L.err_route);
        if (countryClosed(r[0], r[1], via)) return problem('where', L.err_closed);
        if (domesticClosed(r[0], r[1], via)) return problem('where', L.err_domestic);
        if (roadKm(r[0], r[1], via) < MIN_KM) return problem('where', fill(L.err_short, { n: MIN_KM }));
        if (roadKm(r[0], r[1], via) > MAX_KM) {
          return problem('where', refusalText({ code: 'route_too_long', params: { km: MAX_KM } }) || L.err_route);
        }
        all.forEach(function (i, k) { i._place = found[k]; });
        clockNote(); // the pickup's clock is known now
        // The counter stops at this trip's number; more is refused with why.
        el.pax.max = maxPax(roadKm(r[0], r[1], via));
        if (upTo >= STEPS.who && pax > +el.pax.max) {
          return problem('who', refusalText({ code: 'too_many_passengers', params: { max: PEOPLE.max, maxLong: PEOPLE.maxLong, longKm: PEOPLE.longKm } }) || L.err_pax, el.pax);
        }
        // The time is on the pickup's clock: at least 3 hours from now there, as create-order checks;
        // a Today window only while it is still offered.
        var t = wall ? wallMoment(wall, placeZone(r[0])) : null, win = null;
        if (t && t.getTime() < Date.now() + 3 * 3600e3) return problem('when', L.err_when, when);
        if (upTo >= STEPS.when && today) {
          // The pick first: the list drawn again below no longer holds a window gone since, so the
          // words say that window has gone rather than ask for one.
          var picked = pickedWindow();
          fillToday();
          win = todayWindows(placeZone(r[0]), new Date()).filter(function (w) { return w.minutes === picked; })[0];
          if (!win) return problem('when', picked === null ? L.today_pick : L.today_gone, $('.today-wins input', f));
        }
        if (at !== 'who') return forward(BK_QS[upTo + 1]);
        trip = today ? { kind: 'today', from: r[0], to: r[1], via: via, at: win.start, until: win.until, minutes: win.minutes, pax: pax, bags: bags }
          : { kind: 'booking', from: r[0], to: r[1], via: via, at: t, until: new Date(t.getTime() + WINDOW_MS), pax: pax, bags: bags };
        order = null;
        fillPrice();
        forward('van');
        loadStripe().catch(noop); // ready for the payment step
      }, function () { if (!stale()) msg(f, L.err_search); }).then(function () { busy = false; busyBtn(tripBtn, false); });
    }
    // On to the next step: the answers so far reach it (after go: a field that loses the focus
    // there still sends its change).
    function forward(name) {
      go(name);
      reach = Math.max(reach, STEPS[name]);
    }
    // A check failed: back to the question it is about (if it isn't the one shown), with why.
    function problem(q, text, input) {
      reach = Math.min(reach, STEPS[q]);
      if (step !== q) {
        go(q, { history: false });
        if (routing) history.replaceState(Object.assign({}, history.state, { bk: q === 'where' ? null : q, bkp: null }), '');
      }
      msg(f, text, input);
    }

    // ---- the van and the summary: each van's price for this trip, then the trip in short and Pay
    function cents() { return quote(trip.from, trip.to, trip.pax, trip.bags, van, trip.via).cents; }
    function fillPrice() {
      var p = P.price, A = trip.from, B = trip.to, V = trip.via || [];
      // The stops between, each on its own line with a small dot.
      $('.legs', p).innerHTML = leg('a', 'start') + V.map(function (x, i) { return leg('v' + i, 'mid'); }).join('') + leg('b', 'ring');
      [['a', A]].concat(V.map(function (x, i) { return ['v' + i, x]; }), [['b', B]]).forEach(function (x) {
        $('.' + x[0] + '-city', p).textContent = x[1].city + ', ' + countryName(x[1].country, L.lang);
        $('.' + x[0] + '-addr', p).textContent = x[1].address !== x[1].city ? x[1].address : '';
      });
      var fact = function (icon, text, label) {
        return '<span class="fact"' + (label ? ' title="' + esc(label) + '"' : '') + '>' + icon
          + (label ? '<span class="sr-only">' + esc(label) + ': </span>' : '') + esc(text) + '</span>';
      };
      $('.facts', p).innerHTML = fact(IC.cal, pickupText(trip.at, trip.until, placeZone(trip.from), L.lang))
        + fact(IC.pax, trip.pax, L.f_pax) + (trip.bags ? fact(IC.bag, trip.bags, L.f_bags) : '')
        + fact(IC.km, fill(L.km, { n: quote(A, B, 1, 0, 'standard', V).km }));
      // Every class takes a booking's people (at most 7): a van with room for them gets it.
      VANS.forEach(function (v) {
        $('.vprice', $('.vopt.' + v, P.van)).textContent = money(quote(A, B, trip.pax, trip.bags, v, V).cents, L.lang);
      });
      setVan(prefer || van);
    }
    function setVan(v) {
      van = v;
      $$('[name=van]', P.van).forEach(function (r) { r.checked = r.value === v; r.parentNode.classList.toggle('on', r.checked); });
      $('.vcap', P.van).textContent = L['c_' + v];
      syncPrice();
    }
    // The summary's van and note, as chosen on the step before.
    function fillSum() {
      var n = notes.value.trim(), rows = [[L.s_van, L['v_' + van], '']];
      if (n) rows.push([L.s_note, n, ' class="wide"']);
      $('.bk-sum', P.price).innerHTML = rows.map(function (r) { return '<div' + r[2] + '><dt>' + esc(r[0]) + '</dt><dd>' + esc(r[1]) + '</dd></div>'; }).join('');
    }
    notes.addEventListener('input', fillSum);
    notes.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); vanBtn.click(); } });
    vanBtn.addEventListener('click', function () { if (trip && step === 'van') forward('price'); });
    function syncPrice() {
      if (!trip) return;
      var price = money(cents(), L.lang), label = fill(getSession() ? L.pay : L.login_pay, { price: price });
      $('.total b', P.price).textContent = price;
      if (priceBtn._label != null) priceBtn._label = label; // busy: shown once it is done
      else priceBtn.textContent = label;
      if (!agreedNow()) { agree.checked = false; agreedTo = null; }
      if (priceBtn._label == null) priceBtn.disabled = !agree.checked; // busy: busyBtn keeps it off
      // Who sells the trip (batch 24, platform model), then one short cancellation line with a link
      // to the rules (Martin 2026-10-28: not too much text).
      $('.fine', P.price).innerHTML = esc(L.bk_who) + ' ' + esc(L.bk_rule).replace('{charge}', esc(money(CANCEL_RULE.chargeCents, L.lang)))
        .replace('{rules}', '<a href="#terms" data-at="cancel">' + esc(L.bk_rules) + '</a>')
        + (van === 'luxury' ? ' ' + esc(L.lux_note) : '') + ' ' + esc(L.shared);
      fillSum();
    }
    P.van.addEventListener('change', function (e) {
      if (e.target.name !== 'van') return;
      prefer = e.target.value;
      setVan(prefer);
      if (order) order = null; // another van is another order
    });
    priceBtn.addEventListener('click', startPay);

    // ---- the payment
    function orderBody() {
      var place = function (x) { return { address: x.address, city: x.city, country: x.country, lat: x.lat, lng: x.lng }; };
      return {
        kind: trip.kind, pickup: place(trip.from), dropoff: place(trip.to),
        // The stops between, in order (none: not sent, as before).
        via: trip.via && trip.via.length ? trip.via.map(function (x) { return Object.assign(place(x), { kind: x.kind }); }) : undefined,
        pickupAt: trip.at.toISOString(),
        passengers: trip.pax, extraBags: trip.bags, vanClass: van, notes: notes.value.trim() || undefined,
        payCountry: browserCountry(), // which local payment methods to show
        voucher: true, // the payment step shows an invite voucher's line (create-order puts the next one on)
        terms: true, // the visitor ticked "I have read the Terms ... and agree" above Pay (startPay waits for it)
        termsVersion: TERMS_VERSION // the terms this checkout shows: the trip keeps their cancellation steps
      };
    }
    // Creates the order (the server prices it and starts a Stripe payment for it), then slides
    // on to Stripe's form. Signed out: the account card first. The order, its payment and Stripe's
    // form belong to the person signed in when it was made (order.uid): signing out, or another
    // account signing in, drops them (auth below), so nobody pays someone else's trip.
    function startPay() {
      if (busy || paying || !trip || !agree.checked) return;
      if (!getSession()) {
        wantPay = true;
        save(true);
        openLogin();
        return;
      }
      var c = cents(), payer = null;
      busy = true;
      lock(true);
      busyBtn(priceBtn, true, L.preparing);
      msg(P.price, '');
      refresh().then(function (s) {
        if (!s) { var e = new Error('Signed out'); e.status = 401; throw e; }
        payer = uidOf(s);
        // While the switch is on, a number not confirmed yet comes first (batch 22): the phone step.
        return phoneStatus().catch(nothing).then(function (ph) {
          if (ph && ph.required && !ph.ok) { var e2 = new Error('Phone not confirmed'); e2.code = 'phone_unconfirmed'; throw e2; }
          return callFn('create-order', orderBody(), s.access_token);
        });
      }).then(function (r) {
        if (!r || !r.orderId || !r.clientSecret) throw new Error('No payment in the reply');
        if (signedInAs() !== payer) return false; // signed out or another account meanwhile: not theirs to pay
        // cents: the payment; off: an invite voucher's discount on the price (20261024100000_client_vouchers).
        order = { id: r.orderId, secret: r.clientSecret, cents: r.fareCents || c, off: r.discountCents || 0, uid: payer };
        save(false);
        return loadStripe().then(function (st) { stripe = st; return true; }, function () { var e = new Error('Stripe.js'); e.stripe = true; throw e; });
      }).then(function (ok) {
        if (!ok || !order || step !== 'price' || !card.isConnected) return; // went back meanwhile: Pay starts it again
        mountPayment();
        go('pay');
      }).catch(function (e) {
        if (e.status === 401) { msg(P.price, L.err_login_again); clearSession(); }
        else if (e.code === 'phone_unconfirmed' && payer) askPayPhone(payer); // create-order refuses it too (403)
        else if (e.code === 'booking_exists' && UUID.test(e.orderId || '')) { msg(P.price, L.err_paid); openBooked(e.orderId); }
        else if (e.status === 409) msg(P.price, L.err_paid);
        else msg(P.price, e.stripe ? L.err_pay_load : refusalText(e) || errText(e));
      }).then(function () {
        busy = false;
        lock(false);
        busyBtn(priceBtn, false);
        syncPrice();
      });
    }
    // The order is made for the van and the note shown, so they stay put until it is.
    function lock(on) {
      $('.vpick', P.van).disabled = on;
      notes.readOnly = on;
    }
    function signedInAs() { var s = getSession(); return s ? uidOf(s) : null; }
    // The account's number isn't confirmed and the switch is on: the phone step, then on to Pay.
    function askPayPhone(payer) {
      phoneRefused(payer);
      msg(P.price, L.pv_need);
      askPhone({ from: 'pay', then: function () {
        if (step === 'price' && card.isConnected && signedInAs() === payer && !busy) { msg(P.price, ''); startPay(); }
      } });
    }
    // This trip is booked already (create-order's booking_exists: its payment went through or is
    // still being confirmed): that trip opens in My trips instead of a second payment.
    function openBooked(id) {
      justBooked = id;
      openLogin({ view: '#trips/' + id });
    }
    // The person the order was made for signed out, or another one signed in: the order, its
    // payment and Stripe's form go, and the card goes back to the price (the trip stays, typed on
    // this page). A booked trip's summary goes too.
    function dropCheckout() {
      if (step === 'done') { reset(); go('where', { history: false }); }
      order = null;
      wantPay = false;
      dropPayment();
      if (step === 'pay') go('price', { history: false });
      if (routing && step !== 'where') history.replaceState(Object.assign({}, history.state, { bk: step, bkp: null, bkr: null }), '');
      save(false);
    }
    function mountPayment() {
      var p = P.pay, price = money(order.cents, L.lang);
      dropPayment();
      $('.ps-route', p).textContent = routeText(trip);
      $('.ps-price', p).textContent = price;
      // An invite voucher: the price and the voucher under the total to pay.
      var off = $('.ps-off', p);
      off.hidden = !(order.off > 0);
      off.textContent = order.off > 0 ? L.s_price + ' ' + money(order.cents + order.off, L.lang) + ' · ' + L.s_voucher + ' −' + money(order.off, L.lang) : '';
      payBtn.textContent = fill(L.pay, { price: price });
      payBtn.disabled = true;
      msg(p, '');
      p.classList.add('loading');
      // Didn't load: the button tries again. The element goes after Stripe's own
      // loaderror handling is done (destroying it inside that throws).
      var failed = function () {
        p.classList.remove('loading');
        var dead = pe;
        pe = els = null;
        setTimeout(function () { try { dead && dead.destroy(); } catch (e) {} });
        msg(p, L.err_pay_load); payBtn.textContent = L.retry; payBtn.disabled = false;
      };
      try {
        els = stripe.elements({ clientSecret: order.secret, locale: L.lang, appearance: APPEARANCE });
        // The account's email is filled in where a method asks for one (Klarna, Link).
        var who = getSession(), opts = { layout: 'tabs', business: { name: 'DomiVan' } };
        if (who && who.user && who.user.email) opts.defaultValues = { billingDetails: { email: who.user.email } };
        pe = els.create('payment', opts);
        pe.on('ready', function () { p.classList.remove('loading'); payBtn.disabled = false; });
        pe.on('loaderror', failed);
        pe.mount($('.pe', p));
      } catch (e) { failed(); }
    }
    function dropPayment() {
      if (pe) { try { pe.destroy(); } catch (e) {} }
      pe = els = null;
    }
    // Pays the order on the payment step, as the person it was made for. What it confirms (the
    // order, the trip and the van) is kept for its answer: the success screen shows that trip.
    function confirmPay() {
      if (paying || !order) return;
      if (order.uid !== signedInAs()) return dropCheckout();
      if (!pe) {
        return loadStripe().then(function (st) { stripe = st; mountPayment(); }, function () { msg(P.pay, L.err_pay_load); });
      }
      var p = P.pay, paid = { order: order, trip: trip, van: van };
      paying = true;
      busyBtn(payBtn, true, L.paying);
      msg(p, '');
      save(false);
      // Cards finish here (3-D Secure opens over the page); bank redirects come back to this page.
      stripe.confirmPayment({
        elements: els, redirect: 'if_required',
        confirmParams: { return_url: location.origin + location.pathname + '?booked=' + encodeURIComponent(paid.order.id) }
      }).then(function (r) {
        if (r && r.error) {
          if (r.error.type !== 'validation_error') msg(p, r.error.message || L.err_pay); // Stripe marks the field itself
          return;
        }
        if (paid.order.uid !== signedInAs()) return; // signed out meanwhile: it shows in their My trips
        var s = r && r.paymentIntent && r.paymentIntent.status;
        booked(s === 'processing' ? 'wait' : 'ok', null, paid);
      }, function () { msg(p, L.err_pay); }).then(function () {
        paying = false;
        busyBtn(payBtn, false);
        if (forgetting) forget();
        else if (order && order.uid !== signedInAs()) dropCheckout();
      });
    }
    payBtn.addEventListener('click', confirmPay);

    // ---- step 4: booked. paid: what a payment on this page confirmed (else the trip shown).
    function booked(how, o, paid) {
      if (paid) { trip = paid.trip; van = paid.van; order = paid.order; }
      var p = P.done, t = trip, rows = [];
      $('.done-p', p).textContent = how === 'wait' ? L.done_wait : (t && t.kind === 'today' ? L.done_p_today : L.done_p)
        + (t && cvrApplies(t.from.country, t.to.country, viaCountries(t.via)) ? ' ' + L.t_cvr : '');
      if (t) {
        rows.push([L.s_route, routeText(t)],
          [L.s_pickup, pickupText(t.at, t.until, placeZone(t.from), L.lang)],
          [L.s_van, L['v_' + van]]);
      }
      if (order && order.cents) rows.push([L.s_paid, money(order.cents, L.lang)]);
      $('.done-sum', p).innerHTML = rows.map(function (r) { return '<div><dt>' + esc(r[0]) + '</dt><dd>' + esc(r[1]) + '</dd></div>'; }).join('');
      if (order) justBooked = order.id; // My trips lists it even before the payment is confirmed
      tripStore.del();
      wantPay = false;
      if (how !== 'wait') countStep('paid'); // the website statistics' paid trips (a bank still confirming: not yet)
      go('done', o);
    }
    $('.another', P.done).addEventListener('click', function () {
      reset();
      go('where', { history: false });
      history.replaceState(Object.assign({}, history.state, { bk: null, bkp: null, bkr: null }), '');
      setTimeout(function () { el.from.focus({ preventScroll: true }); }, 480);
    });
    function reset() {
      trip = order = prefer = null;
      reach = 0;
      el.from.value = el.to.value = notes.value = '';
      el.from._place = el.to._place = null;
      clearStops();
      clockNote();
      msg(f, '');
      tripStore.del();
    }
    // Log out: the trip typed here goes too (addresses, time, passengers, note: a shared
    // computer), and the card starts over as the page came. A payment on its way gets Stripe's
    // answer first (confirmPay).
    function forget() {
      ed++; // an address lookup still on its way is for the trip that went
      wantPay = false;
      afterLogin = null;
      if (paying) { forgetting = true; return; }
      forgetting = false;
      dropPayment();
      reset();
      f.reset();
      morning();
      sync();
      msg(P.price, '');
      msg(P.pay, '');
      if (step !== 'where') go('where', { history: false });
      if (routing && history.state && history.state.bk) history.replaceState(Object.assign({}, history.state, { bk: null, bkp: null, bkr: null }), '');
    }

    // ---- moving between steps
    function push(name) {
      if (!routing) return;
      history.replaceState(Object.assign({}, history.state, { y: window.scrollY }), '');
      history.pushState({ dv: stamp(), y: window.scrollY, bk: name, bkp: 1 }, ''); // bkp: the entry before is the step before
    }
    // A step slides in: the trip form's questions slide inside it (and when the form itself comes
    // back, it shows that question at once), the other steps are panes of the card.
    function go(name, o) {
      o = o || {};
      if (name === step) return;
      var q = BK_QS.indexOf(name) >= 0, to = q ? f : P[name], fwd = STEPS[name] > STEPS[step], was = step;
      var hidden = !card.isConnected || card.classList.contains('off'), instant = o.instant || hidden;
      step = name;
      if (fwd) countStep(BK_STATS[name]);
      card.dataset.stage = name;
      h2.textContent = name === 'pay' || name === 'done' ? L['h_' + name] : title0;
      progress(name);
      if (name === 'when') fillToday(); // the windows still open now
      if (q) {
        swap(qs, qs._front, Q[name], fwd ? 1 : -1, instant || to !== cur);
        var label = name === 'who' ? seePrice : L.bk_next;
        if (tripBtn._label != null) tripBtn._label = label; // busy: shown once it is done
        else tripBtn.textContent = label;
        msg(f, '');
      }
      if (to !== cur) {
        // Each step is as tall as it needs (the trip's three questions share one height): the card eases to it.
        swap(panes, cur, to, fwd ? 1 : -1, instant, function () { if (was === 'pay' && step !== 'pay') dropPayment(); }, panes.offsetHeight);
        cur = to;
      }
      if (o.history !== false) {
        if (name === 'done') history.replaceState(Object.assign({}, history.state, { bk: 'done', bkr: null }), '');
        else if (fwd && loginOpen) afterLogin = name; // pushed once the account card has gone (loginClosed)
        else if (fwd) push(name);
      }
      if (!hidden && !o.instant) {
        if (fwd) reveal(card);
        ($('.bk-ask', q ? Q[name] : to) || h2).focus({ preventScroll: true });
      }
    }
    back.addEventListener('click', function () {
      if (paying || step === 'done') return; // the payment's answer shows on this step
      var prev = BK_ORDER[STEPS[step] - 1], st = history.state || {};
      if (!prev) return;
      if (routing && st.bk === step && st.bkp && !st.bkr) return history.back(); // popstate takes it back a step
      go(prev, { history: false });
      if (routing) history.replaceState(Object.assign({}, st, { bk: prev === 'where' ? null : prev, bkp: null }), '');
    });

    // Keeps the trip while the visitor is away at Google, Apple or their bank.
    function save(pay) {
      if (!trip) return;
      tripStore.set({
        t: Date.now(), lang: L.lang, kind: trip.kind, from: trip.from, to: trip.to, fromText: el.from.value, toText: el.to.value,
        via: trip.via || [], more: ['from', 'to'].map(function (side) { return more[side].map(function (i) { return { text: i.value, place: i._place }; }); }),
        when: when.value, at: trip.at.getTime(), until: trip.until.getTime(), minutes: trip.minutes, pax: trip.pax, bags: trip.bags, van: van, notes: notes.value,
        pay: !!pay, order: order ? { id: order.id, cents: order.cents, off: order.off, uid: order.uid } : null
      });
    }
    function placeOk(x) { return !!x && typeof x.city === 'string' && typeof x.country === 'string' && isFinite(x.lat) && isFinite(x.lng); }
    function restore(s) {
      if (!s || s.lang !== L.lang || Date.now() - s.t > 3 * 3600e3 || !placeOk(s.from) || !placeOk(s.to)) return false;
      $$('[name=kind]', f).forEach(function (r) { r.checked = r.value === s.kind; });
      sync();
      el.from.value = s.fromText || s.from.address;
      el.to.value = s.toText || s.to.address;
      el.from._place = s.from;
      el.to._place = s.to;
      // The extra lines as they were; a kept trip whose stops don't add up starts again.
      var keptMore = s.more || [[], []], keptVia = s.via || [];
      clearStops();
      if (keptVia.length !== keptMore[0].length + keptMore[1].length || !keptVia.every(placeOk)) { trip = null; return false; }
      keptMore.forEach(function (list, k) { list.forEach(function (x) { addStop(k ? 'to' : 'from', x.text || '', placeOk(x.place) ? x.place : null); }); });
      if (s.when) when.value = s.when;
      clockNote();
      el.pax.value = s.pax;
      el.bags.value = s.bags;
      notes.value = s.notes || '';
      // A Live trip kept from before Today starts again; so does a Today window no longer offered.
      // A booking kept by the page before Today has no window end: it gets its 2 hours.
      if ((s.kind !== 'booking' && s.kind !== 'today') || !s.at) { trip = null; return false; }
      trip = { kind: s.kind, from: s.from, to: s.to, via: keptVia, at: new Date(s.at), until: new Date(s.until || s.at + WINDOW_MS), minutes: s.minutes, pax: +s.pax || 1, bags: +s.bags || 0 };
      if (trip.kind === 'today') {
        fillToday();
        var r = $('.today-wins input[value="' + (+s.minutes) + '"]', f);
        if (!r || !todayWindows(placeZone(s.from), new Date()).some(function (w) { return w.start.getTime() === s.at; })) { trip = null; return false; }
        r.checked = true;
      }
      prefer = s.van;
      fillPrice();
      reach = STEPS.price; // every question answered: the card opens on the summary
      // Only the order of the person signed in now (its payment is not kept: Pay makes it again).
      if (s.order && s.order.uid && s.order.uid === signedInAs()) order = { id: s.order.id, cents: s.order.cents, off: +s.order.off || 0, uid: s.order.uid };
      return true;
    }

    // Back from the bank (?booked=...): booked, or the price again with what went wrong. The URL
    // only says to look (anyone can type it): Stripe says how the payment really went
    // (retrievePaymentIntent with the client secret the bank's return brings), and the trip shown
    // is the one kept for this visitor's own order.
    function bankReturn(sb, had) {
      var where = had ? P.price : f;
      if (had) {
        go('price', { instant: true, history: false });
        history.replaceState(Object.assign({}, history.state, { bk: 'price', bkr: 1 }), '');
      }
      busy = true;
      busyBtn(had ? priceBtn : $('.go', f), true, L.pay_checking);
      var pi = /^(pi_[A-Za-z0-9]+)_secret_[A-Za-z0-9]+$/.exec(sb.secret || '');
      (pi && (!sb.pi || sb.pi === pi[1]) ? loadStripe().then(function (st) { return st.retrievePaymentIntent(sb.secret); })
        : Promise.reject(new Error('No payment in the return'))).then(function (r) {
        var intent = r && r.paymentIntent;
        if (!intent || intent.id !== pi[1]) throw new Error('No payment');
        return intent.status;
      }).then(function (status) {
        if (status !== 'succeeded' && status !== 'processing') return msg(where, L.err_pay);
        if (had) return booked(status === 'processing' ? 'wait' : 'ok', { instant: true });
        // Not this tab's order (review 7, WEB-1): a payment's secret alone shows nothing. The trip
        // must be the signed-in visitor's in my_trips; booked ('ok', counted as paid) only once it
        // is paid there and Stripe said succeeded, else "still confirming" ('wait', not counted).
        var me = signedInAs();
        if (!me || !/^[0-9a-f-]{36}$/i.test(sb.id || '')) throw new Error('Not this visitor trip');
        return token().then(function (t) {
          return rest('rpc/my_trips?select=id,bid_started_at&id=eq.' + sb.id + '&client_id=eq.' + me, t);
        }).then(function (r) {
          var o = r && r[0];
          if (!o) throw new Error('Not this visitor trip');
          trip = null; order = null;
          booked(status === 'succeeded' && o.bid_started_at ? 'ok' : 'wait', { instant: true });
        });
      }).then(null, function () { msg(where, L.err_pay_check); }).then(function () {
        busy = false;
        busyBtn(priceBtn, false);
        busyBtn($('.go', f), false);
        syncPrice();
      });
    }
    var s = tripStore.get(), sb = stripeBack;
    if (sb) {
      stripeBack = null;
      bankReturn(sb, restore(s) && !!order && order.id === sb.id);
    } else if (oauthBack && s && s.pay && restore(s)) {
      // Back from Google or Apple after "Log in to pay": the price again, and the payment step
      // as soon as the session is in (auth).
      go('price', { instant: true, history: false });
      history.replaceState(Object.assign({}, history.state, { bk: 'price', bkr: 1 }), '');
      wantPay = true;
    } else if (routing && history.state && history.state.bk) {
      history.replaceState(Object.assign({}, history.state, { bk: null, bkp: null, bkr: null }), ''); // reloaded on a later step
    }
    oauthBack = false;

    // The vans' "Book a seat" buttons scroll here with that van chosen.
    main.addEventListener('click', function (e) {
      var a = e.target.closest && e.target.closest('[data-van]');
      if (!a || !VAN[a.dataset.van]) return;
      prefer = a.dataset.van;
      if (trip && (step === 'van' || step === 'price') && !busy) setVan(prefer);
    });

    return {
      // The session changed: the button's wording, and on to payment after "Log in to pay".
      auth: function () {
        // While Stripe confirms, the form stays until its answer (confirmPay drops it then).
        if (order && !paying && order.uid !== signedInAs()) dropCheckout();
        syncPrice();
        if (getSession() && $('.msg', P.price).textContent === L.err_login_again) msg(P.price, '');
        if (getSession() && wantPay && step === 'price' && !busy) { wantPay = false; startPay(); }
      },
      // The account card has gone.
      loginClosed: function () {
        if (!getSession() && wantPay) { wantPay = false; save(false); } // no payment later from another sign-in
        var n = afterLogin;
        afterLogin = null;
        if (n && n === step) push(n);
      },
      // Back or Forward between this page's entries: true when the card took it.
      pop: function (target) {
        if (STEPS[target] == null || target === step) return false;
        if (paying) { // Back while the payment is on its way: the card stays on it
          history.replaceState(Object.assign({}, history.state, { bk: step, bkp: null, bkr: null }), '');
          return true;
        }
        if (STEPS[target] < STEPS[step] && step !== 'done') { go(target, { history: false }); return true; }
        if (step === 'done') { reset(); go('where', { history: false }); }
        // Forward again to a step these answers have reached (never into the payment: Pay makes it).
        else if (STEPS[target] <= reach && STEPS[target] < STEPS.pay) { go(target, { history: false }); return true; }
        // The card stays (or starts over): this entry now says so, so its back arrow goes the right way.
        history.replaceState(Object.assign({}, history.state, { bk: step === 'where' ? null : step, bkp: null, bkr: null }), '');
        return true;
      },
      // Back to the page from the browser's cache (bfcache), e.g. Back from a bank's page.
      revive: function () {
        if (paying) { paying = false; busyBtn(payBtn, false); }
        if (forgetting) forget(); // logged out while that payment was on its way
      },
      forget: forget
    };
  }

  function curBook() { var b = page && $('.deck > .book', page); return b && b._bk; }

  // ---------------------------------------------------------------- phone numbers

  // Phone numbers with their country code (batch 17): the country first, then the number, saved as
  // "+40 712345678" so the other side can call it as it is. A copy of src/lib/phone.ts, from
  // DIAL_CODES to phoneValue(); scripts/app-tests/phone.test.mjs compares the two.
  var DIAL_CODES = [
    { cc: 'AD', dial: '376', min: 6, max: 9 },
    { cc: 'AL', dial: '355', min: 8, max: 9 },
    { cc: 'AT', dial: '43', min: 7, max: 13 },
    { cc: 'BA', dial: '387', min: 8, max: 9 },
    { cc: 'BE', dial: '32', min: 8, max: 9 },
    { cc: 'BG', dial: '359', min: 7, max: 9 },
    { cc: 'CH', dial: '41', min: 9, max: 9 },
    { cc: 'CY', dial: '357', min: 8, max: 8 },
    { cc: 'CZ', dial: '420', min: 9, max: 9 },
    { cc: 'DE', dial: '49', min: 6, max: 13 },
    { cc: 'DK', dial: '45', min: 8, max: 8 },
    { cc: 'EE', dial: '372', min: 7, max: 8 },
    { cc: 'ES', dial: '34', min: 9, max: 9 },
    { cc: 'FI', dial: '358', min: 6, max: 12 },
    { cc: 'FR', dial: '33', min: 9, max: 9 },
    { cc: 'GB', dial: '44', min: 9, max: 10 },
    { cc: 'GI', dial: '350', min: 8, max: 8 },
    { cc: 'GR', dial: '30', min: 10, max: 10 },
    { cc: 'HR', dial: '385', min: 8, max: 9 },
    { cc: 'HU', dial: '36', min: 8, max: 9, trunk: '06' },
    { cc: 'IE', dial: '353', min: 7, max: 9 },
    { cc: 'IS', dial: '354', min: 7, max: 9 },
    { cc: 'IT', dial: '39', min: 6, max: 11, trunk: '' },
    { cc: 'LI', dial: '423', min: 7, max: 9 },
    { cc: 'LT', dial: '370', min: 8, max: 8 },
    { cc: 'LU', dial: '352', min: 6, max: 11 },
    { cc: 'LV', dial: '371', min: 8, max: 8 },
    { cc: 'MC', dial: '377', min: 8, max: 9 },
    { cc: 'MD', dial: '373', min: 8, max: 8 },
    { cc: 'ME', dial: '382', min: 8, max: 8 },
    { cc: 'MK', dial: '389', min: 8, max: 8 },
    { cc: 'MT', dial: '356', min: 8, max: 8 },
    { cc: 'NL', dial: '31', min: 9, max: 9 },
    { cc: 'NO', dial: '47', min: 8, max: 8 },
    { cc: 'PL', dial: '48', min: 9, max: 9 },
    { cc: 'PT', dial: '351', min: 9, max: 9 },
    { cc: 'RO', dial: '40', min: 9, max: 9 },
    { cc: 'RS', dial: '381', min: 7, max: 10 },
    { cc: 'SE', dial: '46', min: 7, max: 10 },
    { cc: 'SI', dial: '386', min: 8, max: 8 },
    { cc: 'SK', dial: '421', min: 9, max: 9 },
    { cc: 'SM', dial: '378', min: 6, max: 10, trunk: '' },
    { cc: 'TR', dial: '90', min: 10, max: 10 },
    { cc: 'UA', dial: '380', min: 9, max: 9 },
    { cc: 'XK', dial: '383', min: 8, max: 9 }
  ];
  var LANGUAGE_COUNTRY = { ro: 'RO', pl: 'PL', bg: 'BG', hu: 'HU', lt: 'LT', lv: 'LV', es: 'ES', fr: 'FR', de: 'DE', nl: 'NL', pt: 'PT' };
  function dialCode(cc) {
    for (var i = 0; i < DIAL_CODES.length; i++) if (DIAL_CODES[i].cc === cc) return DIAL_CODES[i];
    return undefined;
  }
  function guessCountry(region, lang) { var c = dialCode(region); return c ? c.cc : LANGUAGE_COUNTRY[lang] || null; }
  // A number that starts with its country code (+40 …, 0040 …): that country and the rest.
  function withCode(text) {
    var m = /^\s*(?:\+|00)\s*([\d\s().-]+)$/.exec(text), digits, i;
    if (!m) return null;
    digits = m[1].replace(/\D/g, '');
    for (i = 0; i < DIAL_CODES.length; i++) {
      if (digits.indexOf(DIAL_CODES[i].dial) === 0) return { cc: DIAL_CODES[i].cc, rest: digits.slice(DIAL_CODES[i].dial.length) };
    }
    return null;
  }
  function phoneParts(saved, guess) {
    var coded = saved ? withCode(saved) : null;
    return coded ? { cc: coded.cc, number: coded.rest } : { cc: guess, number: saved || '' };
  }
  function typedParts(parts, text) {
    var coded = withCode(text);
    return coded ? { cc: coded.cc, number: coded.rest } : { cc: parts.cc, number: text };
  }
  function nationalDigits(c, typed) {
    var n = typed.replace(/\D/g, ''), trunk = c.trunk === undefined ? '0' : c.trunk;
    if (n.length > c.max && n.indexOf(c.dial) === 0) n = n.slice(c.dial.length);
    if (trunk && n.indexOf(trunk) === 0) n = n.slice(trunk.length);
    return n;
  }
  function phoneValue(parts) {
    var c = dialCode(parts.cc), n;
    if (!c) return null;
    n = nationalDigits(c, parts.number);
    return n.length >= c.min && n.length <= c.max ? '+' + c.dial + ' ' + n : null;
  }
  // The visitor's country from the browser's languages ("ro-RO"), else from the page's language.
  function phoneGuess(lang) {
    var langs = navigator.languages || [navigator.language || ''], i, m;
    for (i = 0; i < langs.length; i++) {
      m = /-([a-z]{2})\b/i.exec(langs[i] || '');
      if (m && dialCode(m[1].toUpperCase())) return m[1].toUpperCase();
    }
    return guessCountry(null, lang);
  }
  // The country code button and the number (Profile › Personal details, the phone code): "RO +40 ▾"
  // with the browser's own list over it, the countries by name in the page's language.
  function phoneNow(c) { return c ? '<b>' + c.cc + '</b> +' + c.dial : esc(T.ph_pick); }
  function phoneHtml(id, parts, lang) {
    var c = dialCode(parts.cc), opts = DIAL_CODES.map(function (x) { return { cc: x.cc, dial: x.dial, name: countryName(x.cc, lang) }; })
      .sort(function (x, y) { return x.name.localeCompare(y.name, locale(lang)); });
    return '<div class="ph"><div class="ph-code"><span class="ph-now">' + phoneNow(c) + '</span><i aria-hidden="true">▾</i>'
      + '<select name="phone_cc" aria-label="' + esc(T.ph_code) + '"><option value=""' + (c ? '' : ' selected') + '>' + esc(T.ph_pick) + '</option>'
      + opts.map(function (o) {
        return '<option value="' + o.cc + '"' + (c && o.cc === c.cc ? ' selected' : '') + '>' + esc(o.name + ' +' + o.dial) + '</option>';
      }).join('')
      + '</select></div><input id="' + id + '" name="phone" type="tel" autocomplete="tel-national" maxlength="' + TEXT_MAX.phone + '" value="'
      + esc(parts.number) + '"></div>';
  }
  function setPhone(form, parts) {
    form.elements.phone_cc.value = dialCode(parts.cc) ? parts.cc : '';
    form.elements.phone.value = parts.number;
    $('.ph-now', form).innerHTML = phoneNow(dialCode(parts.cc));
  }
  // The two fields of a form as typed: a number typed with its code moves the code to the button.
  function readPhone(form) {
    var parts = typedParts({ cc: form.elements.phone_cc.value || null, number: '' }, form.elements.phone.value.trim());
    if (parts.cc !== (form.elements.phone_cc.value || null)) setPhone(form, parts);
    return parts;
  }
  // Why a typed number can't be saved yet, or '' when it can.
  function phoneProblem(parts, lang) {
    if (!dialCode(parts.cc)) return T.ph_first;
    return phoneValue(parts) ? '' : fill(T.ph_invalid, { country: countryName(parts.cc, lang) });
  }
  d.addEventListener('change', function (e) {
    var sel = e.target;
    if (sel.name === 'phone_cc' && sel.parentNode.classList.contains('ph-code')) $('.ph-now', sel.parentNode).innerHTML = phoneNow(dialCode(sel.value));
  });

  // Starts a page's module once, the first time it is shown. Scripts inside pages that
  // arrive through the router are run once too (pages here keep theirs in this file).
  function initPage(main, arrived) {
    if (!main || main._dv) return;
    main._dv = true;
    try {
      var kind = main.getAttribute('data-page');
      if (kind === 'home' && $('#book', main)) $('#book', main)._bk = Book($('#book', main), main);
    } catch (err) { setTimeout(function () { throw err; }); }
    if (arrived) $$('script', main).forEach(function (old) {
      if (old.type && !/javascript|module/i.test(old.type)) return;
      var s = d.createElement('script');
      Array.prototype.forEach.call(old.attributes, function (at) { s.setAttribute(at.name, at.value); });
      s.textContent = old.textContent;
      old.parentNode.replaceChild(s, old);
    });
  }

  // ---------------------------------------------------------------- live counters

  // The home page's live counters (batch 16, migration 20261028110000_live_counts): DomiVan's
  // transporters, how many are online and how many people are travelling right now, from
  // read_live_counts() (three counts from one row a database job fills every minute; null while
  // Admin › Switches › Live counters is off or the count is stale). The page stays plain HTML
  // without them: the box is empty and hidden until an answer comes, and hides again on null or a
  // failed try. Asked when the home page shows and once a minute while the tab is in front, like
  // the app's New trip (src/lib/live-count-rules.ts: the same rule as liveCountsOf, change both).
  // The words are the app's own (lc_* in APP_TEXTS, scripts/panel_strings.py).
  var LIVE_MS = 60e3, liveTimer = 0, liveSeq = 0;
  function isCount(v) { return typeof v === 'number' && v % 1 === 0 && v >= 0 && v < 1e7; }
  function liveCountsOf(a) {
    if (!a || typeof a !== 'object' || Array.isArray(a)) return null;
    if (!isCount(a.transporters) || !isCount(a.online) || !isCount(a.travelling)) return null;
    return { transporters: a.transporters, online: a.online, travelling: a.travelling };
  }
  function countText(n) {
    try { return new Intl.NumberFormat(locale(T.lang || 'en')).format(n); } catch (e) { return String(n); }
  }
  function renderLive(box, n) {
    if (!n) {
      box.hidden = true;
      box.textContent = '';
      box._lc = '';
      return;
    }
    var html = '<p class="lc-h"><i aria-hidden="true"></i>' + esc(T.lc_title) + '</p><dl>'
      + [[n.transporters, T.lc_transporters], [n.online, T.lc_online], [n.travelling, T.lc_travelling]].map(function (x) {
        return '<div><dt>' + esc(x[1]) + '</dt><dd>' + esc(countText(x[0])) + '</dd></div>';
      }).join('') + '</dl>';
    if (box._lc !== html) { box.innerHTML = html; box._lc = html; }
    box.hidden = false;
  }
  // Asks now and again in a minute, while the page that shows has the box and the tab is in front;
  // otherwise it stops until the next arrival or the tab's return.
  function askLive() {
    clearTimeout(liveTimer);
    liveTimer = 0;
    var box = page && $('.livecounts', page), seq = ++liveSeq;
    if (!box || d.visibilityState === 'hidden') return;
    api('/rest/v1/rpc/read_live_counts', {}).then(liveCountsOf, nothing).then(function (n) {
      if (seq === liveSeq && box.isConnected) renderLive(box, n);
    });
    liveTimer = setTimeout(askLive, LIVE_MS);
  }

  // ---------------------------------------------------------------- website statistics

  // DomiVan's own website statistics (batch 23, migration 20261105100000_site_stats; the privacy
  // page's "Website statistics"): each page or panel shown and each booking or Join step sends one
  // small beacon to the Edge Function site-beacon, which adds it to the day's totals. No cookie and
  // no visitor ID: the browser tab's sessionStorage marks that its visit was counted (its first page
  // also says where the visit came from, the kind of device and the language), and a step counts
  // once per visit (a payment each time). Nothing is sent from a page the apps opened (?app=1), for
  // a sign-in or payment coming back (the same visit), or once the visitor chose "do not count my
  // visits" on the privacy page (#no-stats, kept in this browser). text/plain, so the browser sends
  // it without asking first; keepalive, so it still goes as the page closes. /book sends its own
  // (src/lib/site-beacon.ts: the same rules, change both; scripts/app-tests/site-stats.test.mjs).
  var STATS_OFF = 'domivan-no-stats', STATS_VISIT = 'domivan-visit', STATS_STEPS = 'domivan-visit-steps';
  var statsApp = false, tabMem = {};
  var STATS_ONCE = { booking_started: 1, price_shown: 1, pay_opened: 1, join_opened: 1, get_opened: 1 };
  var SOURCES = [['google', /(^|\.)google(\.com?)?\.[a-z]{2,3}$|^com\.google\.android\./], ['facebook', /(^|\.)(facebook\.com|fb\.com|fb\.me)$/],
    ['instagram', /(^|\.)instagram\.com$/], ['tiktok', /(^|\.)tiktok\.com$/], ['youtube', /(^|\.)(youtube\.com|youtu\.be)$/],
    ['chatgpt', /(^|\.)(chatgpt\.com|openai\.com)$/]];
  // The tab's own marks (sessionStorage; in memory where the browser keeps none).
  function tabMark(k, v) {
    try {
      if (v === undefined) return sessionStorage.getItem(k) || tabMem[k] || null;
      sessionStorage.setItem(k, v);
    } catch (e) {
      if (v === undefined) return tabMem[k] || null;
    }
    tabMem[k] = v;
  }
  // A browser that sends Global Privacy Control objects as "do not count my visits" does (final review 5, WEB-8).
  function statsOn() { return !statsApp && store.get(STATS_OFF) !== '1' && navigator.globalPrivacyControl !== true && !!window.fetch; }
  function beacon(b) {
    try {
      fetch(SB + '/functions/v1/site-beacon', {
        method: 'POST', body: JSON.stringify(b), keepalive: true, credentials: 'omit', headers: { 'Content-Type': 'text/plain' }
      }).catch(noop);
    } catch (e) {}
  }
  // Where the visit came from: an invite link, a search engine or social site by the address it
  // came from (no tags in links), else direct (none, or this site) or other.
  function sourceOf(invited) {
    if (invited) return 'invite';
    var host = '';
    try { host = d.referrer ? new URL(d.referrer).hostname.toLowerCase() : ''; } catch (e) {}
    if (!host || host === location.hostname) return 'direct';
    for (var i = 0; i < SOURCES.length; i++) if (SOURCES[i][1].test(host)) return SOURCES[i][0];
    return 'other';
  }
  // A touch screen by its shorter side, else by the window's width.
  function deviceOf() {
    var short = Math.min(screen.width || window.innerWidth, screen.height || window.innerHeight);
    if (window.matchMedia('(pointer: coarse)').matches) return short < 600 ? 'phone' : 'tablet';
    return window.innerWidth < 600 ? 'phone' : 'computer';
  }
  // Which page a <main> is: home (invite when an invite link opened it), join, get, or the legal page its address names.
  function pageName(main, path, invited) {
    var kind = main && main.getAttribute('data-page');
    if (kind === 'home') return invited ? 'invite' : 'home';
    if (kind === 'join' || kind === 'get') return kind;
    var name = String(path || '').split('?')[0].replace(/\.html$/, '').split('/').pop();
    return kind === 'legal' && DOCS.indexOf(name) >= 0 ? name : null;
  }
  // A page or panel shown; the visit's first carries the visit. o: { invited, back }.
  function countPage(name, o) {
    o = o || {};
    if (!name || o.back || !statsOn()) return;
    var b = { p: name };
    if (tabMark(STATS_VISIT) !== '1') {
      tabMark(STATS_VISIT, '1');
      b.v = true;
      b.s = sourceOf(o.invited);
      b.d = deviceOf();
      b.l = T.lang || root.lang || 'en';
    }
    beacon(b);
    if (name === 'join' || name === 'get') countStep(name + '_opened');
  }
  function countStep(e) {
    if (!e || !statsOn()) return;
    if (STATS_ONCE[e]) {
      var sent = (tabMark(STATS_STEPS) || '').split(',').filter(Boolean);
      if (sent.indexOf(e) >= 0) return;
      tabMark(STATS_STEPS, sent.concat(e).join(','));
    }
    beacon({ e: e });
  }
  // The privacy page's "do not count my visits": kept in this browser, and a line under it says so.
  function statsStop(a) {
    store.set(STATS_OFF, '1');
    var p = a.closest('p') || a, note = p.nextElementSibling;
    if (note && note.classList.contains('stats-off')) return;
    note = d.createElement('p');
    note.className = 'stats-off';
    note.setAttribute('role', 'status');
    note.textContent = T.pn_stats_off;
    p.parentNode.insertBefore(note, p.nextSibling);
  }

  // ---------------------------------------------------------------- invite links (VIT partners)

  // A VIT partner's QR code opens domivan.com/r/CODE. Pages has no such page, so 404.html sends
  // it to the home page in the visitor's language as ?r=CODE. The code then waits in this browser
  // for 30 days (REF). Signed out, the home page asks "I want to travel" or "I'm a transporter".
  // Travellers book here, and the code goes on their account as soon as they are signed in
  // (apply_referral_code checks every rule: new accounts only, in their first 7 days, before the
  // first booking, not their own code). Transporters get the DomiVan Driver app with the code
  // (Google Play hands it to the app; on iPhone it is copied, and the app's sign-up page has
  // Apple's Paste button). Until then Join Transporters shows the app's QR codes.
  var REF_DAYS = 30, REF_CODE = /^[A-Z0-9]{4,12}$/;
  var GIFT = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 11.5h15V19a1.5 1.5 0 0 1-1.5 1.5H6A1.5 1.5 0 0 1 4.5 19v-7.5ZM3.5 7.5h17v4h-17zM12 7.5v13M12 7.5c-1-2.6-2.3-4-3.8-4-1.3 0-2 .8-2 1.8 0 1.4 1.8 2.2 5.8 2.2Zm0 0c1-2.6 2.3-4 3.8-4 1.3 0 2 .8 2 1.8 0 1.4-1.8 2.2-5.8 2.2Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  var VAN_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.4 16.5H3.2a.7.7 0 0 1-.7-.7V7.5A1.5 1.5 0 0 1 4 6h10.6c.5 0 .9.2 1.2.6l3.9 4.9c.2.3.3.6.3.9v3.4a.7.7 0 0 1-.7.7h-.4M8.6 16.5h6.3M14.5 6.5v5h6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><circle cx="6.5" cy="17" r="2" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="17" cy="17" r="2" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>';
  var inv = null, applying = false, invN = 0; // inv: what the invite panel shows ({ step, ... })

  function keptRef() {
    var r = store.json(REF);
    if (r && REF_CODE.test(r.code) && Date.now() - r.t < REF_DAYS * 864e5) return r;
    store.del(REF); // kept for 30 days, as the privacy page says: an older one goes (ST-12)
    return null;
  }
  function keepRef(code, by) { store.set(REF, JSON.stringify({ code: code, by: by || null, t: Date.now() })); }
  function refBy(r) { return (r && r.by) || T.inv_partner; }

  // Back from an invite link (?r=CODE): keep the code and clean the address. Run before the
  // page starts, so the address it remembers has no ?r= either.
  function takeRef() {
    if (!window.URLSearchParams) return;
    var q = new URLSearchParams(location.search);
    if (!q.has('r')) return;
    var code = String(q.get('r')).toUpperCase(), had = keptRef();
    q.delete('r');
    var rest = q.toString();
    history.replaceState(history.state, '', location.pathname + (rest ? '?' + rest : '') + location.hash);
    if (!REF_CODE.test(code)) return;
    keepRef(code, had && had.code === code ? had.by : null);
    inv = { step: 'check' };
  }

  // Once the session is renewed: whose code it is (a new link), then the panel, or straight
  // onto the account when signed in. A code kept from an earlier visit shows who invited them.
  function startRef() {
    var r = keptRef();
    if (!r) return;
    if (!inv) { inv = { step: 'saved' }; return refNext(); }
    api('/rest/v1/rpc/referral_code_info', { p_code: r.code }).then(function (rows) {
      var row = rows && rows[0];
      if (!row || !row.valid) { store.del(REF); inv = { step: 'note', msg: T.inv_bad }; return renderInvite(); }
      keepRef(r.code, row.invited_by);
      inv = { step: 'choose' };
      refNext();
    }, function () { inv = { step: 'choose' }; refNext(); }); // offline: the server checks it when it is added
  }
  function refNext() { if (getSession()) applyRef(); else renderInvite(); }

  // Signed in: the code goes on the account. Any answer from the server settles it; without
  // one (offline, an expired login) it is tried again on the next visit.
  function applyRef() {
    var r = keptRef(), s = getSession();
    if (!r || !s || applying || (inv && inv.step === 'check')) return;
    applying = true;
    api('/rest/v1/rpc/apply_referral_code', { p_code: r.code }, s.access_token).then(function (res) {
      store.del(REF);
      inv = res === 'ok' ? { step: 'ok', by: refBy(r) } : { step: 'note', msg: refWhy(res) };
      renderInvite();
    }, noop).then(function () { applying = false; });
  }

  // Why apply_referral_code didn't add a code, in the visitor's words.
  function refWhy(res) {
    return { invalid_code: T.inv_bad, already_referred: T.inv_already, too_late: T.inv_too_late,
      already_booked: T.inv_booked, own_code: T.inv_own }[res] || T.err_generic;
  }

  // A store link that carries the kept code and the ad's tags (storeLink): Google Play hands
  // &referrer= to the app after the install. The App Store can't hand over the code, so there the
  // tap copies the invite link (onClick, onInvite).
  function toStore(url) {
    var r = keptRef();
    return storeLink(url, AD, r ? r.code : '', APPLE_PT);
  }
  function copyRef() {
    var r = keptRef();
    if (r && navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText('https://domivan.com/r/' + r.code).catch(noop);
  }

  // The invite panel on the home page: under the lead on wide screens, between the pill and the
  // card spot on phones. Drawn again whenever the home page is shown.
  function renderInvite() {
    var host = page && $('.hero-copy', page), old = host && $('.invite', host);
    if (!host) return;
    var html = inv && !inv.hidden ? inviteHtml(inv, keptRef()) : '';
    if (!html) {
      if (old) { host.removeChild(old); relayoutMap(); }
      return;
    }
    var el = old || d.createElement('section');
    el.className = 'invite' + (inv.step === 'choose' || inv.step === 'driver' ? '' : ' small') + (inv.step === 'ok' ? ' ok' : '');
    el.innerHTML = html;
    el.setAttribute('aria-labelledby', $('h2', el).id);
    if (!old) {
      var lead = $('.lead', host);
      host.insertBefore(el, lead ? lead.nextSibling : host.firstChild);
      el.addEventListener('click', onInvite);
    }
    relayoutMap();
  }
  function inviteHtml(v, r) {
    var id = 'inv-h' + ++invN;
    var head = function (icon, h, p, close, back) {
      return '<div class="inv-head">'
        + (back ? '<button type="button" class="back-btn" data-inv="back" aria-label="' + esc(T.back) + '" title="' + esc(T.back) + '">' + CHEV + '</button>' : '')
        + '<span class="inv-ic">' + icon + '</span><div class="inv-txt"><h2 id="' + id + '">' + esc(h) + '</h2>'
        + (p ? '<p>' + esc(p) + '</p>' : '') + '</div>'
        + (close ? '<button type="button" class="inv-x" data-inv="close" aria-label="' + esc(T.inv_close) + '" title="' + esc(T.inv_close) + '">×</button>' : '')
        + '</div>';
    };
    if (v.step === 'note') return head(GIFT, T.inv_h, v.msg, true);
    if (v.step === 'ok') return head(IC.ok, fill(T.inv_saved, { name: v.by }), T.inv_ok, true);
    if (!r || v.step === 'check') return '';
    var app = v.step === 'driver' && driverStore();
    if (app) {
      return head(VAN_ICON, T.inv_drv_h, fill(/apple\.com/.test(app) ? T.inv_drv_ios : T.inv_drv_android, { code: r.code }), false, true)
        + '<a class="btn big inv-store" href="' + esc(toStore(app)) + '" data-inv="store">' + esc(T.inv_drv_btn) + '</a>';
    }
    if (v.step === 'choose') {
      return head(GIFT, fill(T.inv_by, { name: refBy(r) }), T.inv_choose)
        + '<div class="inv-opts">'
        + '<button type="button" class="inv-opt" data-inv="travel">' + IC.bag + '<span><b>' + esc(T.inv_travel) + '</b><small>' + esc(T.inv_travel_s) + '</small></span></button>'
        + '<a class="inv-opt" href="' + esc(T.home + 'join') + '" data-inv="driver">' + VAN_ICON + '<span><b>' + esc(T.inv_driver) + '</b><small>' + esc(T.inv_driver_s) + '</small></span></a>'
        + '</div>';
    }
    return head(GIFT, fill(T.inv_saved, { name: refBy(r) }), v.driver ? fill(T.inv_saved_drv_p, { code: r.code }) : T.inv_saved_p, true);
  }
  function onInvite(e) {
    var b = e.target.closest && e.target.closest('[data-inv]');
    if (!b) return;
    var what = b.getAttribute('data-inv');
    if (what === 'close') { inv.hidden = true; return renderInvite(); }
    if (what === 'back') { inv = { step: 'choose' }; return renderInvite(); }
    if (what === 'store') { if (/apple\.com/.test(b.href)) copyRef(); return; } // on to the store
    if (what === 'driver') {
      if (driverStore()) { e.preventDefault(); inv = { step: 'driver' }; renderInvite(); }
      // On to Join Transporters (the link; its QR codes lead to the app since batch 23); the panel waits
      // here and says the code goes in the app.
      else inv = { step: 'saved', driver: true };
      return;
    }
    // A traveller: Book your trip is right here. On phones the card is Log in / Create account
    // until they sign in; someone new needs Create account.
    inv = { step: 'saved' };
    renderInvite();
    var deck = deckOf(page), tab = deck && acct && acct.el.parentNode === deck && $('.tabs input[value=create]', acct.el);
    if (tab && !tab.checked && !acct.used()) tab.click();
    if (deck) reveal(deck);
  }

  // ---------------------------------------------------------------- Supabase Auth (REST)

  function api(path, body, token) {
    var h = { apikey: KEY, 'Content-Type': 'application/json' };
    if (token) h.Authorization = 'Bearer ' + token;
    return fetch(SB + path, { method: 'POST', headers: h, body: JSON.stringify(body || {}) }).then(function (r) {
      return r.text().then(function (txt) {
        var j = {};
        try { j = txt ? JSON.parse(txt) : {}; } catch (e) {}
        if (r.ok) return j;
        var e = new Error(j.msg || j.message || j.error_description || 'HTTP ' + r.status);
        e.status = r.status;
        e.code = String(j.error_code || j.error || '');
        throw e;
      });
    });
  }
  function rateLimited(e) { return !!e && (e.status === 429 || /rate_limit/.test(e.code)); }
  // Supabase says how long to wait: "...you can only request this after 37 seconds."
  function waitFor(e) { var m = /(\d+)\s*seconds?/i.exec((e && e.message) || ''); return m ? Math.min(3600, +m[1]) : 60; }
  // An address Supabase won't take, although it looks fine here.
  function badEmail(e) {
    return !!e && (e.status === 400 || e.status === 422)
      && (/email_address_invalid|validation_failed/.test(e.code) || /email/i.test(e.message) && /invalid|validate/i.test(e.message));
  }
  function errText(e) {
    if (e && /^captcha_/.test(e.code)) return T[{ captcha_load: 'cap_load', captcha_closed: 'cap_closed', captcha_page: 'cap_failed' }[e.code] || 'cap_refused'];
    if (!e || !e.status) return T.err_network;
    if (rateLimited(e)) return T.err_rate;
    return T.err_generic;
  }

  // The security check before a sign-in code (REC-9, docs/captcha.md), as the apps have it
  // (src/lib/captcha.ts): site/captcha.html in a frame in the box, only while the server's
  // captcha_settings holds a site key. ask(token) sends the request, with the token when there is
  // one. No key: as always. The check doesn't load or says no: Auth is asked all the same, for only
  // its own switch makes the check count. captchaStop ends a check left standing.
  var CAPTCHA_KEY = /^[0-3]x[0-9A-Za-z_-]{18,29}$/, captchaLast = '', captchaStop = noop;
  // The site key, '' when off. Not readable, or no answer in five seconds: the one read before.
  function captchaKey() {
    return new Promise(function (ok) {
      setTimeout(function () { ok(captchaLast); }, 5000);
      fetch(SB + '/rest/v1/captcha_settings?select=site_key', { headers: { apikey: KEY } })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (rows) {
          var k = rows && rows[0] ? rows[0].site_key : null;
          if (k === '' || typeof k === 'string' && CAPTCHA_KEY.test(k)) captchaLast = k;
          ok(captchaLast);
        })
        .catch(function () { ok(captchaLast); });
    });
  }
  function captchaSolve(box, key) {
    captchaStop();
    return new Promise(function (ok, no) {
      var f = d.createElement('iframe'), timer = setTimeout(function () { end('captcha_load'); }, 20000);
      function end(code, token) {
        if (!f) return;
        clearTimeout(timer);
        window.removeEventListener('message', hear);
        f.remove(); f = null;
        box.hidden = true;
        captchaStop = noop;
        if (token) return ok(token);
        var e = new Error(code); e.code = code; no(e);
      }
      function hear(ev) {
        if (!f || ev.origin !== location.origin || ev.source !== f.contentWindow) return;
        var m = null;
        try { m = JSON.parse(ev.data); } catch (e) {}
        if (!m) return;
        if (m.captcha === 'ready') clearTimeout(timer);
        else if (m.captcha === 'token' && m.token) end('', String(m.token));
        else if (m.captcha === 'load') end('captcha_load');
        else if (m.captcha === 'failed') end('captcha_page');
      }
      captchaStop = function () { end('captcha_closed'); };
      window.addEventListener('message', hear);
      f.title = T.cap_h;
      f.src = '/captcha.html#k=' + encodeURIComponent(key) + '&l=' + T.lang + '&t=dark';
      box.hidden = false;
      box.appendChild(f);
    });
  }
  function withCaptcha(box, ask) {
    // Auth refused for want of a token, or this one: by its code or, from an older Auth, its words.
    function send(token) {
      return ask(token).catch(function (e) {
        if (e && (e.code === 'captcha_failed' || e.status && /captcha/i.test(e.message))) e.code = 'captcha_refused';
        throw e;
      });
    }
    function wanted(e) { return !!e && e.code === 'captcha_refused'; }
    function checked(key) {
      return captchaSolve(box, key).then(send, function (problem) {
        if (problem.code === 'captcha_closed') throw problem;
        return send('').catch(function (e) { throw wanted(e) ? problem : e; });
      });
    }
    return captchaKey().then(function (key) {
      if (key) return checked(key);
      return send('').catch(function (e) {
        if (!wanted(e)) throw e;
        // Switched on since the key was read. Still no key: no check could be shown, and it says so.
        return captchaKey().then(function (now) { if (now) return checked(now); e.code = 'captcha_load'; throw e; });
      });
    });
  }

  // A booking refused for a reason the function names (create-order's { code, params }): the
  // apps' own words for it (T.refusals, from their language files, see build-site.py), the
  // numbers filled in and a van class by its name. Null for any other failure.
  function refusalText(e) {
    var text = e && e.code && T.refusals && T.refusals[e.code];
    if (!text) return null;
    var p = {}, k;
    for (k in e.params || {}) p[k] = e.params[k];
    var van = T['v_' + p.vanClass];
    if (van) p.vanClass = T.lang === 'de' ? van : van.toLocaleLowerCase(T.lang);
    text = fill(text, p);
    return /\{\w+\}/.test(text) ? null : text;
  }

  var settings = null, settingsReq = null; // which sign-in providers are switched on
  function loadSettings() {
    if (!settingsReq) settingsReq = fetch(SB + '/auth/v1/settings', { headers: { apikey: KEY } })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) { settings = j; }, function () { settingsReq = null; });
    return settingsReq;
  }

  function getSession() { var s = store.json(STORE); return s && s.access_token ? s : null; }
  // Same shape as supabase-js v2, so the booking app at /book picks it up.
  function setSession(s) {
    if (!s || !s.access_token || !s.refresh_token) throw new Error('No session in the response');
    var expiresIn = s.expires_in || 3600;
    var keep = {
      access_token: s.access_token, token_type: s.token_type || 'bearer', expires_in: expiresIn,
      expires_at: s.expires_at || Math.round(Date.now() / 1000) + expiresIn, refresh_token: s.refresh_token, user: s.user || null
    };
    // Google's and Apple's own tokens (provider_token) are not kept: the site never uses them.
    store.set(STORE, JSON.stringify(keep));
    authChanged();
    return keep;
  }
  function clearSession(instant) { store.del(STORE); store.del(NAME); authChanged(false, instant); }
  // One renewal per refresh token at a time: callers asking while one is on its way share it
  // (Supabase would refuse the token used twice).
  var renewing = null;
  function renew(s) {
    var rt = s.refresh_token;
    if (renewing && renewing.rt === rt) return renewing.p;
    var p = api('/auth/v1/token?grant_type=refresh_token', { refresh_token: rt });
    renewing = { rt: rt, p: p };
    var done = function () { if (renewing && renewing.p === p) renewing = null; };
    p.then(done, done);
    return p;
  }
  // Renews an expired (or nearly expired) session when a page opens. Its answer counts only for
  // the session it started from: after Log out, or another sign-in, while it was on its way (a
  // slow network), it neither brings the old account back nor signs the new one out.
  function refresh() {
    var s = getSession();
    if (!s || !s.refresh_token || (s.expires_at && s.expires_at - Date.now() / 1000 > 60)) return Promise.resolve(s);
    var rt = s.refresh_token;
    var same = function () { var c = getSession(); return !!c && c.refresh_token === rt; };
    return renew(s).then(function (n) { return same() ? setSession(n) : getSession(); }, function (e) {
      // Signed out elsewhere. The page opened on Book your trip; a phone swaps to Log in at once.
      if (same() && (e.status === 400 || e.status === 401 || e.status === 403)) clearSession(true);
      return getSession();
    });
  }
  // What the person typed on this computer goes with them (a shared computer), on Log out and
  // Delete account alike: an old Join form draft (DRAFT), and a trip typed on the booking card, on this
  // page and on a home page kept for Back. Run after clearSession, whose auth() saves the trip
  // again for whoever signs in next.
  function forgetHere() {
    store.del(DRAFT);
    tripStore.del();
    [page].concat(Object.keys(screens).map(function (k) { return screens[k].page; })).forEach(function (p) {
      var b = p && $('.deck > .book', p);
      if (b && b._bk) b._bk.forget();
    });
  }
  // Signs out here at once, then ends the session at Supabase too. An expired access token
  // would be refused there, so it is renewed first (the new one is used only for this call).
  function logout() {
    var s = getSession();
    clearSession();
    forgetHere();
    if (!s) return;
    var stale = s.refresh_token && (!s.expires_at || s.expires_at - Date.now() / 1000 < 60);
    (stale ? renew(s).then(function (n) { return n.access_token; }) : Promise.resolve(s.access_token))
      .then(function (t) { if (t) return api('/auth/v1/logout', {}, t); }).catch(noop);
  }

  function nameOf(s) {
    var u = (s && s.user) || {}, m = u.user_metadata || {}, c = store.json(NAME);
    return (c && c.id === u.id && c.n) || m.full_name || m.name || '';
  }
  function firstName(n) { return String(n || '').trim().split(/\s+/)[0]; }
  // People who signed up in the app keep their name in their profile, not in the login.
  function fetchName(s) {
    var u = s && s.user, c = store.json(NAME);
    if (!u || !u.id || nameOf(s) || (c && c.id === u.id)) return;
    fetch(SB + '/rest/v1/profiles?select=full_name&id=eq.' + encodeURIComponent(u.id), {
      headers: { apikey: KEY, Authorization: 'Bearer ' + s.access_token }
    }).then(function (r) { return r.ok ? r.json() : null; }).then(function (rows) {
      if (!rows) return;
      store.set(NAME, JSON.stringify({ id: u.id, n: (rows[0] && rows[0].full_name) || '' }));
      authChanged();
    }).catch(noop);
  }

  function b64url(bytes) {
    var s = '';
    for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function pkce() {
    return Promise.resolve().then(function () {
      var v = b64url(crypto.getRandomValues(new Uint8Array(64))); // 86 characters
      return crypto.subtle.digest('SHA-256', new TextEncoder().encode(v)).then(function (h) {
        return { verifier: v, challenge: b64url(new Uint8Array(h)) };
      });
    });
  }

  // Back from Google or Apple: ?auth=callback&code=... (or ?error=...). Cleans the URL
  // and starts exchanging the code for a session.
  function takeCallback() {
    var q = new URLSearchParams(location.search), h = new URLSearchParams(location.hash.replace(/^#/, ''));
    var saved = store.json(PKCE), fresh = !!(saved && saved.v && Date.now() - saved.t < 15 * 60 * 1000);
    var code = q.get('code'), err = q.get('error_description') || q.get('error') || h.get('error_description') || h.get('error');
    if (q.get('auth') !== 'callback' && !(fresh && (code || err))) return null;
    store.del(PKCE);
    ['auth', 'code', 'error', 'error_code', 'error_description', 'state'].forEach(function (k) { q.delete(k); });
    var rest = q.toString();
    history.replaceState(history.state, '', location.pathname + (rest ? '?' + rest : ''));
    var p = saved && saved.p === 'apple' ? 'apple' : 'google';
    var cb = { p: p, name: p === 'apple' ? 'Apple' : 'Google', tab: (saved && saved.tab) || 'login' };
    if (code && fresh && !err) cb.pending = api('/auth/v1/token?grant_type=pkce', { auth_code: code, code_verifier: saved.v });
    return cb;
  }

  // Back from a bank's page after paying for a trip: ?booked=<order>&redirect_status=... (Stripe
  // adds payment_intent and its client secret too). Cleans the URL; the booking card asks Stripe
  // how it went (stripeBack, bankReturn).
  function takeBooked() {
    if (!window.URLSearchParams) return;
    var q = new URLSearchParams(location.search), id = q.get('booked'), status = q.get('redirect_status');
    if (!id || !status) return;
    stripeBack = { id: id, pi: q.get('payment_intent'), secret: q.get('payment_intent_client_secret') };
    ['booked', 'payment_intent', 'payment_intent_client_secret', 'redirect_status'].forEach(function (k) { q.delete(k); });
    var rest = q.toString();
    history.replaceState(history.state, '', location.pathname + (rest ? '?' + rest : '') + location.hash);
  }

  // Header button: "Log In / Create Account", or the first name once signed in. Then the
  // account card, and which card the home page's spot shows (phones: Log in first).
  function authChanged(chromeOnly, instant) {
    var s = getSession(), b = $('.top .login');
    if (b) {
      if (b._orig == null) b._orig = b.innerHTML;
      b.classList.toggle('signed', !!s);
      if (s) {
        var n = firstName(nameOf(s)), u = s.user || {};
        b.innerHTML = '<span class="ava" aria-hidden="true">' + esc((n || u.email || '?').charAt(0).toUpperCase()) + '</span>'
          + '<span class="nm">' + esc(n || T.my_account) + '</span>';
        b.title = T.my_account;
      } else {
        b.innerHTML = b._orig;
        b.removeAttribute('title');
      }
    }
    if (chromeOnly) return;
    if (s) applyRef();
    if (acct) acct.sync();
    syncDeck(instant);
    var bk = curBook();
    if (bk) bk.auth();
  }

  // ---------------------------------------------------------------- My trips (account card)
  //
  // The trips this visitor booked, and one trip in full, as views of the account card: its status,
  // the route, what was paid, what happens next, the transporter and their phone (from 24 hours
  // before pickup, as in the app), the pickup code, Report a problem, the invoices, and Cancel
  // until pickup (free until a transporter accepts; after that, what comes back depends on how long
  // before pickup). Only trips they booked as a client, and only what a client sees in the app:
  // my_trips() gives each side only its own amounts, never what the transporter is paid. Trips
  // never paid for don't show; the one just booked here does, while its payment is still being
  // confirmed.

  // my_trips() can only be filtered and sorted on columns it is asked for, so client_id and
  // bid_started_at are in here. refund_state and refunded_cents: the client's refund as the
  // database knows it (20261021220000_app_fixes). discount_cents: an invite voucher on it
  // (20261024100000_client_vouchers).
  var ORDER_COLS = 'id,client_id,kind,status,van_class,pickup_address,pickup_city,pickup_country,dropoff_address,dropoff_city,dropoff_country,'
    + 'pickup_at,pickup_until,pickup_tz,passengers,extra_bags,notes,fare_cents,bid_started_at,cancel_reason,cancel_fee_cents,payout_on_hold,payout_release_at,payout_sent,'
    + 'refund_state,refunded_cents,discount_cents,planning,planned_pickup_at,planned_dropoff_at,dropoff_tz,platform';
  var DONE = ['completed', 'cancelled'], ASSIGNED = ['accepted', 'en_route', 'picked_up'];
  // A client can cancel these in My trips (cancel-order); my_cancellation_terms says what comes back.
  var CANCELLABLE = ['pending_payment', 'bidding', 'accepted', 'en_route'];
  var TONE = { pending_payment: 'gray', bidding: 'amber', accepted: 'blue', en_route: 'blue', picked_up: 'blue', completed: 'green', cancelled: 'gray' };
  var UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  var justBooked = null; // the trip booked on this page (the booked step)

  // The project's database as the signed-in visitor (PostgREST): a read, with a body a function
  // call (or with method PATCH, a change to rows). Row security decides what comes back.
  function rest(path, token, body, method) {
    var h = { apikey: KEY, Authorization: 'Bearer ' + token };
    if (body) h['Content-Type'] = 'application/json';
    return fetch(SB + '/rest/v1/' + path, { method: method || (body ? 'POST' : 'GET'), headers: h, body: body ? JSON.stringify(body) : undefined }).then(function (r) {
      return r.text().then(function (txt) {
        var j = null;
        try { j = txt ? JSON.parse(txt) : null; } catch (e) {}
        if (r.ok) return j;
        var e = new Error((j && j.message) || 'HTTP ' + r.status);
        e.status = r.status;
        throw e;
      });
    });
  }
  // The signed-in user's id: the session keeps the user (one saved by an older page only the token).
  function uidOf(s) {
    if (s && s.user && s.user.id) return s.user.id;
    try { return JSON.parse(atob(s.access_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).sub || null; } catch (e) { return null; }
  }
  function nothing() { return null; }

  // Shared by My trips (Trips) and the account panel (final review 5, WEB-6): the session's
  // access token, refreshed when needed (401 when signed out); out() takes a 401 as signed out,
  // so the panel asks to log in again and then comes back to the view; and the loading spinner.
  function token() {
    return refresh().then(function (s) {
      if (!s) { var e = new Error('Signed out'); e.status = 401; throw e; }
      return s.access_token;
    });
  }
  function out(e) { if (e && e.status === 401) { clearSession(); return true; } return false; }
  function spinner() { return '<div class="tload"><span class="spin" aria-hidden="true"></span></div>'; }

  function Trips(listPane, tripPane) {
    var L = T, uid = null, rows = null, byId = {}, listN = 0, listAt = 0;
    // The trip shown: its id, what was loaded for it (order, transporter, pickup code, invoices, what
    // cancelling now gives back),
    // and what the visitor has open in it (Cancel's question, the report form and its text, the
    // question before "Refund me now").
    var id = null, dt = null, tripN = 0, tripAt = 0, ask = false, rep = false, repText = '', note = null, busy = false, tick = 0,
      sAsk = false, came = false, ncAsk = false;

    function oops(text, retry) {
      return '<div class="tempty"><p>' + esc(text) + '</p>' + (retry ? '<button type="button" class="btn ghost t-retry">' + esc(L.retry) + '</button>'
        : '<a class="btn ghost" href="#trips">' + esc(L.my_trips) + '</a>') + '</div>';
    }
    function badges(o) {
      return '<span class="badge ' + (TONE[o.status] || 'gray') + '">' + esc(L['st_' + o.status] || o.status) + '</span>'
        + (o.kind === 'live' ? '<span class="badge live">' + esc(L.tag_live) + '</span>' : '');
    }

    // ---- the list: upcoming trips first (soonest at the top), then past ones (latest first)
    function list() {
      if (rows) drawList();
      else listPane.innerHTML = spinner();
      if (Date.now() - listAt < 1000) return; // just asked
      listAt = Date.now();
      var n = ++listN, b = UUID.test(justBooked || '') ? justBooked : null;
      (uid ? token() : Promise.reject(new Error('No user'))).then(function (t) {
        return rest('rpc/my_trips?select=' + ORDER_COLS + '&client_id=eq.' + uid
          + (b ? '&or=(bid_started_at.not.is.null,id.eq.' + b + ')' : '&bid_started_at=not.is.null')
          + '&order=pickup_at.desc&limit=100', t);
      }).then(function (r) {
        if (n !== listN) return;
        rows = r || [];
        byId = {};
        rows.forEach(function (o) { byId[o.id] = o; });
        drawList();
      }, function (e) {
        if (n !== listN) return;
        listAt = 0;
        if (!out(e) && !rows) listPane.innerHTML = oops(L.err_trips, true);
      });
    }
    function drawList() {
      var y = listPane.scrollTop;
      if (!rows.length) {
        listPane.innerHTML = '<div class="tempty"><span class="tempty-ic" aria-hidden="true">' + IC.cal + '</span><h3>' + esc(L.none_h) + '</h3>'
          + '<p>' + esc(L.none_p) + '</p><a class="btn big" href="' + esc(L.home) + '">' + esc(L.book_trip) + '</a></div>';
        return;
      }
      var up = rows.filter(function (o) { return DONE.indexOf(o.status) < 0; }).reverse();
      var past = rows.filter(function (o) { return DONE.indexOf(o.status) >= 0; });
      listPane.innerHTML = (up.length ? '<h3 class="tsec">' + esc(L.up_h) + '</h3>' + up.map(row).join('') : '')
        + (past.length ? '<h3 class="tsec">' + esc(L.past_h) + '</h3>' + past.map(row).join('') : '');
      listPane.scrollTop = y;
    }
    function row(o) {
      return '<a class="trow" href="#trips/' + esc(o.id) + '"><span class="trow-top">' + badges(o) + '</span>'
        + '<b class="trow-route">' + esc(o.pickup_city) + ' → ' + esc(o.dropoff_city) + '</b>'
        + '<span class="trow-foot"><span>' + esc(pickupText(new Date(o.pickup_at), null, tripZoneOf(o), L.lang)) + '</span><b>' + esc(money(o.fare_cents, L.lang)) + '</b></span>'
        + '<span class="go-ic" aria-hidden="true">' + CHEV + '</span></a>';
    }
    listPane.addEventListener('click', function (e) { if (e.target.closest('.t-retry')) list(); });

    // ---- one trip. Opened from the list it shows at once and fills in as the rest arrives; while
    // it is shown it is read again every minute (the transporter's phone appears on a clock).
    function open(tid) {
      if (tid !== id) {
        id = tid; dt = null; ask = rep = sAsk = came = ncAsk = false; repText = ''; note = null; tripAt = 0;
        tripPane.scrollTop = 0;
        if (byId[tid]) { dt = { o: byId[tid] }; drawTrip(); } else tripPane.innerHTML = spinner();
      }
      if (Date.now() - tripAt > 1000) loadTrip();
      stop();
      tick = setInterval(function () {
        if (!busy && !ask && !rep && !sAsk && !came && !ncAsk && !d.hidden && tripPane.isConnected && !tripPane.closest('.off')) loadTrip();
      }, 60000);
    }
    function stop() { clearInterval(tick); tick = 0; }
    function loadTrip() {
      var tid = id, n = ++tripN;
      tripAt = Date.now();
      return (uid ? token() : Promise.reject(new Error('No user'))).then(function (t) {
        return rest('rpc/my_trips?select=' + ORDER_COLS + '&id=eq.' + tid + '&client_id=eq.' + uid, t).then(function (r) {
          var o = r && r[0];
          if (!o) return null;
          return Promise.all([
            ASSIGNED.indexOf(o.status) >= 0 ? rest('rpc/trip_contact', t, { p_order: tid }).catch(nothing) : null,
            o.status === 'accepted' || o.status === 'en_route' ? rest('order_pickup_codes?select=code&order_id=eq.' + tid, t).catch(nothing) : null,
            rest('invoices?select=id,kind,number,total_cents,file_path&order_id=eq.' + tid + '&kind=in.(trip,credit_note)&file_path=not.is.null&order=created_at.asc', t).catch(nothing),
            CANCELLABLE.indexOf(o.status) >= 0 ? rest('rpc/my_cancellation_terms', t, { p_order: tid }).catch(nothing) : null,
            o.status === 'bidding' && o.kind === 'booking' ? rest('rpc/my_trip_search', t, { p_order: tid }).catch(nothing) : null,
            (o.status === 'accepted' || o.status === 'en_route') && o.kind === 'booking' ? rest('rpc/my_no_pickup', t, { p_order: tid }).catch(nothing) : null,
            // A trip with several addresses: every stop in order (none for one of each).
            rest('order_stops?select=seq,kind,address,city,country&order_id=eq.' + tid + '&order=seq.asc', t).catch(nothing),
            // Who sells and carries it, once a transporter took it (trip_company(), the platform model's P4).
            o.status !== 'bidding' && o.status !== 'pending_payment' ? rest('rpc/trip_company', t, { p_order: tid }).catch(nothing) : null
          ]).then(function (x) {
            return { o: o, who: x[0] && x[0][0], code: x[1] && x[1][0] && x[1][0].code, inv: x[2] || [], cx: x[3] && x[3][0], srch: x[4] || null,
              np: x[5] && x[5][0], stops: x[6] || [], co: x[7] && x[7][0] };
          });
        });
      }).then(function (r) {
        if (n !== tripN || tid !== id) return;
        if (!r) { dt = null; tripPane.innerHTML = oops(L.gone); return; }
        dt = r;
        byId[tid] = r.o;
        if (rows) rows = rows.map(function (o) { return o.id === tid ? r.o : o; }); // the list shows it like this too
        drawTrip();
      }, function (e) {
        if (n !== tripN || tid !== id) return;
        tripAt = 0;
        if (!out(e) && !dt) tripPane.innerHTML = oops(L.err_trips, true);
      });
    }

    function leg(cls, city, cc, addr) {
      return '<div class="leg"><span class="' + cls + '" aria-hidden="true"></span><p><b>' + esc(city + ', ' + countryName(cc, L.lang)) + '</b>'
        + '<span>' + (addr && addr !== city ? esc(addr) : '') + '</span></p></div>';
    }
    function msgHtml(where) { return '<div class="msg" role="alert">' + (note && note.where === where ? esc(note.text) : '') + '</div>'; }
    function drawTrip() {
      var o = dt.o, who = dt.who, at = new Date(o.pickup_at), opens = new Date(at.getTime() - 864e5), now = Date.now(), say = '', tone = '';
      var mid = (dt.stops || []).slice(1, -1);
      var facts = [[L.s_pickup, pickupText(at, o.pickup_until ? new Date(o.pickup_until) : null, tripZoneOf(o), L.lang)]];
      // A taken run's planned times (20261105150000_bundles_v2), the arrival on the drop-off's clock.
      if (o.planned_pickup_at) facts.push([L.s_planned_pickup, pickupText(new Date(o.planned_pickup_at), null, tripZoneOf(o), L.lang)]);
      if (o.planned_dropoff_at) {
        facts.push([L.s_planned_arrival, pickupText(new Date(o.planned_dropoff_at), null, Z ? o.dropoff_tz || null : null, L.lang)]);
      }
      facts.push([L.f_pax, o.passengers]);
      if (o.extra_bags) facts.push([L.f_bags, o.extra_bags]);
      facts.push([L.s_van, L['v_' + o.van_class] || o.van_class]);
      // An invite voucher: the price and the voucher above what they paid.
      if (+o.discount_cents > 0) facts.push([L.s_price, money(o.fare_cents + o.discount_cents, L.lang)], [L.s_voucher, '−' + money(o.discount_cents, L.lang)]);
      facts.push([L.s_paid, money(o.fare_cents, L.lang)]);
      var h = '<div class="t-top">' + badges(o) + '</div>'
        + '<div class="legs">' + leg('start', o.pickup_city, o.pickup_country, o.pickup_address)
        + mid.map(function (x) { return leg('mid', x.city, x.country, x.address); }).join('')
        + leg('ring', o.dropoff_city, o.dropoff_country, o.dropoff_address) + '</div>'
        + '<dl class="done-sum">' + facts.map(function (r) { return '<div><dt>' + esc(r[0]) + '</dt><dd>' + esc(r[1]) + '</dd></div>'; }).join('')
        + (o.notes ? '<div class="wide"><dt>' + esc(L.t_note) + '</dt><dd>' + esc(o.notes) + '</dd></div>' : '') + '</dl>';
      // What happens next.
      if (o.status === 'bidding') { say = o.planning ? L.n_planning : L.n_bidding; tone = ' amber'; }
      else if (o.status === 'pending_payment') say = L.done_wait;
      else if (o.status === 'cancelled') say = cancelled(o);
      else if (ASSIGNED.indexOf(o.status) >= 0 && !who && o.kind !== 'live' && opens > now) say = fill(L.n_locked, { date: dateText(opens, L.lang) });
      else say = refundNote(o); // a trip that went ahead with part of it refunded (or a refund under way)
      if (say) h += '<p class="t-note' + tone + '">' + esc(say) + '</p>';
      if (who) {
        var van = [who.van_plate, who.van_seats ? fill(L.seats, { n: who.van_seats }) : '', who.van_class ? L['v_' + who.van_class] : ''].filter(Boolean).join(' · ');
        h += '<section class="t-sec"><h3>' + esc(L.tr_h) + '</h3>'
          + '<div class="t-person"><span class="ava" aria-hidden="true">' + esc((who.full_name || '?').charAt(0).toUpperCase()) + '</span><p><b>' + esc(who.full_name || '') + '</b>'
          + (who.company_name ? '<span>' + esc(who.company_name) + '</span>' : '') + '</p></div>'
          + (van ? '<p class="t-van">' + esc(van) + '</p>' : '')
          + (who.phone && telHref(who.phone) ? '<a class="btn big t-call" href="' + esc(telHref(who.phone)) + '">' + IC.call + '<span>' + esc(fill(L.call, { phone: who.phone })) + '</span></a>' : '')
          + '</section>';
      }
      // Who sells and carries a paid trip (the platform model's P4): the contract is with the transporter (t_carrier),
      // whose company, numbers and address show as soon as they take it, as the app's trip page shows them (trip_company(),
      // the copy kept with the trip); phone and chat still open 24 hours before pickup. A trip under the CVR says so.
      // A trip booked before the platform model (platform false) keeps DomiVan's own sentence (t_carrier_before).
      var co = dt.co;
      if (co && (co.company_name || co.company_number || co.vat_number || co.company_address)) {
        var cf = [[L.tc_number, co.company_number], [L.tc_vat, co.vat_number], [L.tc_addr, co.company_address]]
          .filter(function (r) { return r[1]; });
        h += '<section class="t-sec"><h3>' + esc(L.tc_h) + '</h3>' + (co.company_name ? '<p><b>' + esc(co.company_name) + '</b></p>' : '')
          + (cf.length ? '<dl class="done-sum">' + cf.map(function (r) { return '<div><dt>' + esc(r[0]) + '</dt><dd>' + esc(r[1]) + '</dd></div>'; }).join('') + '</dl>' : '')
          + '</section>';
      }
      if (o.bid_started_at) {
        h += '<p class="t-note t-carrier">' + esc((o.platform === false ? L.t_carrier_before : L.t_carrier)
          + (cvrApplies(o.pickup_country, o.dropoff_country, viaCountries(dt.stops)) ? ' ' + L.t_cvr : '')) + '</p>';
      }
      if (dt.code && (o.status === 'accepted' || o.status === 'en_route')) {
        h += '<section class="t-sec"><h3>' + esc(L.pc_h) + '</h3><b class="t-digits">' + esc(dt.code) + '</b><p>' + esc(L.pc_p) + '</p></section>';
      }
      tripPane.innerHTML = h + search(o) + report(o, now) + invoices() + cancel(o);
      if (rep) $('textarea', tripPane).value = repText;
    }
    // Report a problem: while on the road, and after the trip until the transporter is paid (as in the app).
    // A trip held before pickup (nobody came, 20261101120000_no_pickup) says so under Cancel instead.
    function report(o, now) {
      if (o.payout_on_hold && (o.status === 'picked_up' || o.status === 'completed')) return '<p class="t-note t-done">' + esc(L.report_done) + '</p>';
      var until = o.payout_release_at ? new Date(o.payout_release_at) : null;
      if (!(o.status === 'picked_up' || (o.status === 'completed' && !o.payout_sent && until && until > now))) return note && note.where === 'rep' ? msgHtml('rep') : '';
      return '<section class="t-sec">'
        + (o.status === 'completed' ? '<p>' + esc(fill(L.report_until, { date: dateText(until, L.lang) })) + '</p>' : '')
        + (rep ? '<label><small>' + esc(L.report_ph) + '</small><textarea maxlength="3800" rows="4"></textarea></label>' + msgHtml('rep')
          + '<button type="button" class="btn big t-send">' + esc(L.report_send) + '</button>'
          : '<button type="button" class="btn ghost t-report">' + esc(L.report) + '</button>')
        + '</section>';
    }
    // A Book ahead trip nobody took within the hour (my_trip_search(), as the app's
    // src/lib/trip-search.ts): keep looking until the time shown (on the pickup's clock, as in the
    // push and the email), or the money back now. The database's clock says whether it still runs.
    function search(o) {
      var s = dt.srch;
      if (o.status !== 'bidding' || !s || s.answer === 'refund' || Date.parse(s.until) <= Date.parse(s.server_now)) {
        return note && note.where === 'srch' ? msgHtml('srch') : '';
      }
      if (sAsk) {
        return '<section class="t-sec"><h3>' + esc(L.sr_refund_q) + '</h3><p>' + esc(L.sr_refund_p) + '</p>'
          + '<div class="t-two"><button type="button" class="btn ghost t-s-no">' + esc(L.sr_keep) + '</button>'
          + '<button type="button" class="btn danger t-s-yes">' + esc(L.sr_refund) + '</button></div>' + msgHtml('srch') + '</section>';
      }
      var zone = tripZoneOf(o), at = new Date(s.until);
      var until = clockText(at, zone, DATE_TIME, L.lang) + (zone && Z ? Z.zoneNote(at, zone) : '');
      return '<section class="t-sec"><h3>' + esc(L.sr_title) + '</h3><p>' + esc(fill(s.answer === 'keep' ? L.sr_keeping : L.sr_text, { date: until })) + '</p>'
        + (s.answer === 'keep' ? '' : '<button type="button" class="btn big t-s-keep">' + esc(L.sr_keep) + '</button>')
        + '<button type="button" class="btn ghost danger t-s-ask">' + esc(L.sr_refund) + '</button>' + msgHtml('srch') + '</section>';
    }
    function invoices() {
      if (!dt.inv || !dt.inv.length) return '';
      return '<section class="t-sec"><h3>' + esc(L.invoices_h) + '</h3>' + dt.inv.map(function (v) {
        return '<button type="button" class="t-file" data-path="' + esc(v.file_path) + '">' + IC.doc
          + '<span>' + esc(fill(v.kind === 'credit_note' ? L.invoice_credit : L.invoice_trip, { n: v.number })) + '</span><b>' + esc(money(v.total_cents, L.lang)) + '</b></button>';
      }).join('') + msgHtml('inv') + '</section>';
    }
    // Cancel: while no transporter has accepted, all back but the cancellation charge once it is
    // paid. After that, until pickup, what comes back depends on how long before pickup: dt.cx says
    // how much now and until when (the database decides, migration 20261030110000_cancel_rule).
    // A note first: what comes back, why, and when it arrives (cxNote), with Keep my trip and Cancel trip.
    // From the agreed pickup time on, a Book ahead trip nobody picked up (dt.np: my_no_pickup(), migration
    // 20261101120000_no_pickup) also has "My transporter didn't come", and Cancel first asks whether the
    // transporter came, as in the app (src/components/trip-cancel.tsx). Once told, DomiVan's staff decide.
    function cancel(o) {
      var open = o.status === 'bidding' || o.status === 'pending_payment', cx = dt.cx, np = dt.np;
      if (np && np.reported_at) return '<p class="t-note t-done">' + esc(L.nc_sent) + '</p>' + msgHtml('cancel');
      if (!open && !cx) return note && note.where === 'cancel' ? msgHtml('cancel') : '';
      if (ncAsk || came) {
        return '<div class="t-cancel"><p>' + esc(came ? L.came_q : L.nc_q) + '</p><small class="t-cx">' + esc(came ? L.came_p : L.nc_p) + '</small>'
          + '<div class="t-two"><button type="button" class="btn ghost ' + (came ? 't-came">' + esc(L.came_yes) : 't-nc-back">' + esc(L.back)) + '</button>'
          + '<button type="button" class="btn danger t-nc-send">' + esc(came ? L.came_no : L.nc_send) + '</button></div>' + msgHtml('cancel') + '</div>';
      }
      if (!ask) return '<div class="t-cancel">' + (np && np.can_report ? '<button type="button" class="btn ghost t-nc">' + esc(L.nc_btn) + '</button>' : '')
        + '<button type="button" class="btn ghost danger t-ask">' + esc(L.cancel) + '</button>'
        + (cx ? '<small class="t-cx">' + esc(cxNow(cx)) + '</small>' : '') + msgHtml('cancel') + '</div>';
      var n = cx ? cxNote(o, cx) : null;
      return '<div class="t-cancel"><p>' + esc(L.cx_title) + '</p>'
        + (n && !n.unpaid ? '<p class="t-cx-back">' + esc(n.back > 0 ? fill(L.cx_back, { amount: money(n.back, L.lang) }) : L.cx_back_none) + '</p>' : '')
        + (n ? '<small class="t-cx">' + esc(n.why + (n.back > 0 ? ' ' + L.cx_arrives : '')) + '</small>' : '')
        + (!open && cx && cx.fee_cents && !(n && n.noShow) && !(np && np.can_report) ? '<small class="t-cx">' + esc(L.cx_late) + '</small>' : '')
        + '<div class="t-two"><button type="button" class="btn ghost t-keep">' + esc(L.cancel_no) + '</button>'
        + '<button type="button" class="btn danger t-yes">' + esc(L.cancel) + '</button></div>' + msgHtml('cancel') + '</div>';
    }
    function pct(x) {
      try { return new Intl.NumberFormat(locale(L.lang), { style: 'percent', maximumFractionDigits: 0 }).format(+x); } catch (e) { return Math.round(x * 100) + '%'; }
    }
    // All back but the cancellation charge: the step refunds everything, and the charge is what is kept.
    function chargeOnly(cx) { return cx.fee_cents > 0 && +cx.refund_pct >= 1; }
    function cxNow(cx) {
      var at = cx.changes_at ? dateText(new Date(cx.changes_at), L.lang) : '';
      if (!cx.fee_cents) return at ? fill(L.cx_free, { date: at }) : L.cx_free_any;
      var now = chargeOnly(cx) ? fill(L.cx_charge, { amount: money(cx.refund_cents, L.lang), charge: money(cx.fee_cents, L.lang) })
        : cx.refund_cents > 0 ? fill(L.cx_part, { pct: pct(cx.refund_pct), amount: money(cx.refund_cents, L.lang) }) : L.cx_none;
      if (!at || cx.next_refund_pct == null) return now;
      return now + ' ' + (+cx.next_refund_pct > 0 ? fill(L.cx_then_part, { pct: pct(cx.next_refund_pct), date: at }) : fill(L.cx_then_none, { date: at }));
    }
    // The note before the final Cancel (batch 22, Martin 2026-10-28: "when people want to cancel, a
    // information note has to be given for them before they really cancel"): what comes back and why.
    // The same choice as the app's (src/lib/cancel-note.ts; scripts/app-tests/today-refunds.test.mjs
    // runs both). The amounts are the database's (dt.cx); the hours and the share kept come from CANCEL_RULE.
    function cxNote(o, cx) {
      var accepted = o.status === 'accepted' || o.status === 'en_route', live = o.kind === 'live';
      if (!o.bid_started_at) return { back: 0, unpaid: true, why: L.cx_note_unpaid };
      var p = Math.round(+cx.refund_pct * 100), back = cx.refund_cents, charge = money(cx.fee_cents, L.lang);
      if (cx.fee_cents <= 0) return { back: back, why: L.cx_note_full };
      if (p >= 100) {
        if (!accepted) return { back: back, why: fill(L.cx_note_not_accepted, { charge: charge }) };
        return { back: back, why: live ? fill(L.cx_note_charge, { charge: charge }) : fill(L.cx_note_early, { hours: CANCEL_RULE.freeHours, charge: charge }) };
      }
      if (p <= 0) return { back: 0, noShow: true, why: L.cx_note_no_show };
      var hours = p === CANCEL_RULE.midRefundPct ? CANCEL_RULE.freeHours : p === CANCEL_RULE.lateRefundPct ? CANCEL_RULE.midHours : null;
      return { back: back, why: hours === null || live ? fill(L.cx_note_kept, { percent: 100 - p }) : fill(L.cx_note_late, { hours: hours, percent: 100 - p }) };
    }
    // A cancelled trip: why, and where the refund stands as the database knows it, as in the app
    // (src/lib/refund-notes.ts): "refunded" only once Stripe made the refund, never for a trip that
    // was not paid, a refund still being made or retried, or a payment the bank disputed.
    function cancelled(o) {
      var fee = o.cancel_fee_cents, why;
      switch (o.cancel_reason) {
        case 'no_transporter': why = L.n_why_none; break;
        case 'not_paid': why = L.n_why_unpaid; break;
        case 'complaint_refund': why = L.n_why_checked; break;
        case 'fraud_warning': why = L.n_why_fraud; break;
        case 'disputed': why = L.n_why_disputed; break;
        // Set by DomiVan's staff (20261026140000_staff_cancel): a no-show keeps the fare, the others refund all of it.
        case 'client_no_show': why = L.n_why_no_show; break;
        case 'carrier_no_show': why = L.n_why_carrier_no_show; break;
        case 'staff_cancelled': why = L.n_why_staff; break;
        case 'client_cancelled':
          why = fee == null ? L.n_why_you : !fee ? L.n_why_in_time
            : fee < o.fare_cents ? fill(L.n_why_fee, { fee: money(fee, L.lang) }) : L.n_cx_none;
          break;
        default: why = L.n_why_other;
      }
      return [why, refundNote(o)].filter(Boolean).join(' ');
    }
    function refundNote(o) {
      var got = +o.refunded_cents || 0;
      switch (o.refund_state) {
        case 'pending': return L.n_ref_pending;
        case 'retrying': return L.n_ref_retrying;
        case 'failed': return L.n_ref_failed;
        case 'refunded': return got > 0 ? fill(got >= o.fare_cents ? L.n_ref_full : L.n_ref_part, { amount: money(got, L.lang) }) : '';
        default: return '';
      }
    }

    function redraw(focus) {
      drawTrip();
      var f = focus && $(focus, tripPane);
      if (!f) return;
      into(f.closest('.t-sec, .t-cancel') || f);
      f.focus({ preventScroll: true });
    }
    // Brings a part of the trip (the cancel question, the report form, a message) fully into view.
    function into(x) {
      x = typeof x === 'string' ? $(x, tripPane) : x;
      if (!x) return;
      var p = tripPane.getBoundingClientRect(), r = x.getBoundingClientRect(), y = tripPane.scrollTop;
      if (r.top - 16 < p.top || r.height + 32 > p.height) y += r.top - 16 - p.top;
      else if (r.bottom + 16 > p.bottom) y += r.bottom + 16 - p.bottom;
      else return;
      tripPane.scrollTo({ top: y, behavior: calm() ? 'auto' : 'smooth' });
    }
    tripPane.addEventListener('input', function (e) { if (e.target.tagName === 'TEXTAREA') repText = e.target.value; });
    tripPane.addEventListener('click', function (e) {
      var b = e.target.closest('button');
      if (!b || busy || !dt && !b.classList.contains('t-retry')) return;
      var c = b.classList;
      if (c.contains('t-retry')) loadTrip();
      else if (c.contains('t-ask')) { note = null; if (dt.np && dt.np.can_report) { came = true; redraw('.t-came'); } else { ask = true; redraw('.t-keep'); } }
      else if (c.contains('t-came')) { came = false; ask = true; note = null; redraw('.t-keep'); }
      else if (c.contains('t-nc')) { ncAsk = true; note = null; redraw('.t-nc-back'); }
      else if (c.contains('t-nc-back')) { ncAsk = false; note = null; redraw('.t-nc'); }
      else if (c.contains('t-nc-send')) reportNoPickup(b);
      else if (c.contains('t-keep')) { ask = false; note = null; redraw('.t-ask'); }
      else if (c.contains('t-yes')) cancelTrip(b);
      else if (c.contains('t-s-keep')) answerSearch(b, 'keep');
      else if (c.contains('t-s-ask')) { sAsk = true; note = null; redraw('.t-s-no'); }
      else if (c.contains('t-s-no')) { sAsk = false; note = null; redraw('.t-s-ask'); }
      else if (c.contains('t-s-yes')) answerSearch(b, 'refund');
      else if (c.contains('t-report')) { rep = true; note = null; redraw('textarea'); }
      else if (c.contains('t-send')) sendReport(b);
      else if (c.contains('t-file')) openFile(b.dataset.path);
    });
    // Sends the refund the visitor was shown: if it changed meanwhile (a transporter accepted, or
    // the refund stepped down), nothing is cancelled and the trip shows the new one.
    function cancelTrip(b) {
      var tid = id, refund = dt.cx ? dt.cx.refund_cents : dt.o.fare_cents;
      busy = true;
      note = null;
      busyBtn(b, true, L.cancelling);
      token().then(function (t) { return callFn('cancel-order', { orderId: tid, refundCents: refund }, t); }).then(function () { ask = false; }, function (e) {
        if (out(e)) return;
        if (e.status === 409) ask = false;
        note = { where: 'cancel', text: e.status !== 409 ? errText(e) : e.code === 'refund_changed' ? L.err_cx_changed
          : e.code === 'not_cancellable' ? L.err_cx_started : L.err_cancel };
      }).then(function () { return tid === id ? loadTrip() : null; }).then(function () {
        busy = false; // the button says Cancelling… until the trip shows how it is now
        listAt = 0;   // the list reads it again too
        if (tid === id && dt) { drawTrip(); into(note ? '.msg:not(:empty)' : '.t-note'); }
      });
    }
    // "My transporter didn't come" (report_carrier_missing): the payout is held and DomiVan's staff check it.
    function reportNoPickup(b) {
      var tid = id;
      busy = true;
      note = null;
      busyBtn(b, true, L.sending);
      token().then(function (t) { return rest('rpc/report_carrier_missing', t, { p_order: tid }); }).then(function () {
        came = ncAsk = false;
      }, function (e) {
        if (out(e)) return;
        came = ncAsk = false;
        note = { where: 'cancel', text: /not_reportable/.test(e.message) ? L.err_nc : errText(e) };
      }).then(function () { return tid === id ? loadTrip() : null; }).then(function () {
        busy = false;
        listAt = 0; // the list reads it again too
        if (tid === id && dt) { drawTrip(); into(note ? '.msg:not(:empty)' : '.t-done'); }
      });
    }
    // The answer to the search question: 'keep', or 'refund' (cancelled as DomiVan finding nobody,
    // so everything paid goes back). A transporter who accepted first keeps the trip.
    function answerSearch(b, choice) {
      var tid = id;
      busy = true;
      note = null;
      busyBtn(b, true, choice === 'refund' ? L.cancelling : L.sending);
      token().then(function (t) { return rest('rpc/answer_trip_search', t, { p_order: tid, p_answer: choice }); }).then(function (r) {
        sAsk = false;
        if (r === 'taken') note = { where: 'srch', text: L.sr_taken };
      }, function (e) {
        if (out(e)) return;
        sAsk = false;
        note = { where: 'srch', text: /search_closed/.test(e.message) ? L.sr_closed : errText(e) };
      }).then(function () { return tid === id ? loadTrip() : null; }).then(function () {
        busy = false;
        listAt = 0; // the list reads it again too
        if (tid === id && dt) { drawTrip(); into(note ? '.msg:not(:empty)' : '.t-note'); }
      });
    }
    function sendReport(b) {
      var text = repText.trim(), tid = id;
      if (!text) { note = { where: 'rep', text: L.err_report_empty }; return redraw('textarea'); }
      busy = true;
      note = null;
      busyBtn(b, true, L.sending);
      token().then(function (t) { return rest('rpc/report_trip_problem', t, { p_order: tid, p_body: text }); }).then(function () {
        rep = false;
        repText = '';
      }, function (e) {
        if (out(e)) return;
        note = { where: 'rep', text: /report_window_closed/.test(e.message) ? L.err_report_closed : /empty_report/.test(e.message) ? L.err_report_empty : errText(e) };
      }).then(function () { return !note && tid === id ? loadTrip() : null; }).then(function () {
        busy = false;
        if (tid === id && dt) { drawTrip(); into(note ? '.msg:not(:empty)' : '.t-done'); } // keeps the text when it didn't go
      });
    }
    // An invoice opens in a new tab (openInvoice); if it can't, the trip says so.
    function openFile(path) {
      note = null;
      openInvoice(path, function () {
        note = { where: 'inv', text: L.err_generic };
        if (dt) { drawTrip(); into('.msg:not(:empty)'); }
      });
    }

    return {
      list: list, open: open, stop: stop,
      // Who is signed in. Another account (or none): what was loaded for the last one goes.
      user: function (u) {
        u = UUID.test(u || '') ? u : null;
        if (u === uid) return;
        uid = u;
        rows = dt = id = null;
        byId = {};
        ask = rep = busy = false;
        repText = '';
        note = null;
        listN++; tripN++;
        listAt = tripAt = 0;
        stop();
        listPane.innerHTML = tripPane.innerHTML = '';
      }
    };
  }

  // ---------------------------------------------------------------- the phone number's code by SMS
  //
  // Batch 22 (migration 20261103140000_phone_verify, plans\phone-verification.md §3): the account's
  // number is confirmed with a code by SMS (the function phone-code) in the account card's phone step
  // (#login/phone). It comes right after signing in while the number isn't confirmed, with Later while
  // Admin › Switches › Phone numbers is off (phones_required()); Profile and Personal details open it
  // too. While the switch is on, Pay opens it first and goes on to Pay once the number is confirmed
  // (create-order and the database refuse a trip without one: phone_unconfirmed).

  // Whether the number is confirmed, as the database's phone_ok() decides it: phone_confirmed is the
  // number's digits with a plus, for the app the account belongs to (phone_app, the role's words); a
  // review account always counts. A copy of phoneConfirmed() in src/lib/phone-confirm.ts.
  function phoneConfirmed(p) {
    if (!p) return false;
    if (p.is_reviewer) return true;
    var digits = String(p.phone || '').replace(/\D/g, '');
    return !!p.phone_confirmed && p.phone_confirmed === (digits ? '+' + digits : null)
      && p.phone_app === (p.role == null ? p.phone_app : p.role);
  }
  // Admin › Switches › Phone numbers: whether a confirmed number is needed now. A failed read counts as off.
  function phonesRequired(t) {
    return rest('rpc/phones_required', t, {}).then(function (v) { return v === true; }, function () { return false; });
  }
  // What the page knows of the signed-in account's number: { uid, ok, required, role, reviewer, closed,
  // at }, from the profile (Profile's own read, or phoneStatus). phoneAsk: why the phone step is open,
  // until it closes: { from: 'signin' | 'pay' | 'details' | 'profile', then: what comes once confirmed,
  // change: a new number for a confirmed one, phone: the number to start with }.
  var phoneOf = null, phoneReq = null, phoneAsk = null;
  function notePhone(u, row, required) {
    if (!row) return null;
    phoneOf = { uid: u, ok: phoneConfirmed(row), required: !!required, role: row.role || null, reviewer: !!row.is_reviewer,
      closed: !!row.delete_on, at: Date.now() };
    if (acct) acct.phoneSeen();
    return phoneOf;
  }
  function phoneHere() { var s = getSession(), u = s && uidOf(s); return u && phoneOf && phoneOf.uid === u ? phoneOf : null; }
  // The number's state now: a read at most 30 seconds old (unless force), or null when it can't be read.
  function phoneStatus(force) {
    var s = getSession(), u = s && uidOf(s), had = phoneHere();
    if (!u) return Promise.resolve(null);
    if (had && !force && Date.now() - had.at < 30000) return Promise.resolve(had);
    if (phoneReq && phoneReq.uid === u) return phoneReq.p;
    var p = refresh().then(function (s2) {
      if (!s2 || uidOf(s2) !== u) return null;
      return Promise.all([
        rest('profiles?select=phone,role,phone_confirmed,phone_app,is_reviewer,delete_on&id=eq.' + u, s2.access_token),
        phonesRequired(s2.access_token)
      ]).then(function (r) { return uidOf(getSession()) === u ? notePhone(u, r[0] && r[0][0], r[1]) : null; });
    });
    phoneReq = { uid: u, p: p };
    var done = function () { if (phoneReq && phoneReq.p === p) phoneReq = null; };
    p.then(done, done);
    return p;
  }
  // create-order or the database refused for want of a confirmed number: the switch is on.
  function phoneRefused(u) {
    if (phoneOf && phoneOf.uid === u) { phoneOf.ok = false; phoneOf.required = true; phoneOf.at = 0; }
    else phoneOf = { uid: u, ok: false, required: true, role: null, reviewer: false, closed: false, at: 0 };
    if (acct) acct.phoneSeen();
  }
  // Opens the phone step (o: see phoneAsk). The welcome after signing in stays on it.
  function askPhone(o) {
    phoneAsk = o;
    cancelAutoClose();
    openLogin({ view: '#login/phone' });
  }
  // phone-code's refusals ({ code, params }, supabase/functions/_shared/errors.ts) in the apps' words
  // (src/lib/error-codes.ts); rate_limited (older servers) is the booking card's (T.refusals), the rest errText's.
  var PV_ERR = {
    phone_invalid: 'pv_e_invalid', sms_country_closed: 'pv_e_closed', phone_wait: 'pv_e_wait', phone_too_many: 'pv_e_many',
    phone_day_limit: 'pv_e_day', phone_other_number: 'pv_e_other', phone_number_limit: 'pv_e_number', phone_hour_limit: 'pv_e_hour',
    phone_taken: 'pv_e_taken', sms_busy: 'pv_e_down', sms_unavailable: 'pv_e_down', sms_failed: 'pv_e_failed',
    code_wrong: 'pv_e_wrong', code_expired: 'pv_e_expired', phone_unconfirmed: 'pv_need'
  };
  // Refusals that hold codes back for hours (phone_send_refusal(), migration 20261125100000_phone_refusal_wait):
  // the support line shows too, as in the apps (src/components/phone-confirm.tsx).
  var PV_LIMITS = ['phone_too_many', 'phone_day_limit', 'phone_other_number', 'phone_number_limit', 'phone_hour_limit'];
  function phoneErr(e) {
    var ph = phoneHere();
    // Phone numbers off: Later is offered, and the words for codes that cannot be sent say the number can wait.
    var k = e && (e.code === 'sms_unavailable' || e.code === 'sms_busy') && ph && !ph.required ? 'pv_e_down_later' : e && PV_ERR[e.code];
    var p = {}, n, text;
    for (n in (e && e.params) || {}) p[n] = e.params[n];
    // {when}: from when a code may go again, on the visitor's own clock, as the apps show it.
    if (typeof p.when === 'string' && !isNaN(Date.parse(p.when))) p.when = dateText(new Date(p.when), T.lang);
    text = k && T[k] ? fill(T[k], p) : null;
    return text && !/\{\w+\}/.test(text) ? text : refusalText(e) || errText(e);
  }

  // ---------------------------------------------------------------- account card

  var CHEV ='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14.5 5.5 8 12l6.5 6.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  var CROSS = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>';
  // Google's multicolour G and the Apple logo, as their sign-in guidelines ask.
  var GOOGLE = '<svg viewBox="0 0 48 48" aria-hidden="true">'
    + '<path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/>'
    + '<path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/>'
    + '<path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/>'
    + '<path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/>'
    + '</svg>';
  var APPLE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M16.4 12.6c0-2.6 2.1-3.8 2.2-3.9-1.2-1.8-3.1-2-3.7-2-1.6-.2-3.1.9-3.9.9-.8 0-2-.9-3.4-.9-1.7 0-3.3 1-4.2 2.6-1.8 3.1-.5 7.7 1.3 10.2.9 1.2 1.9 2.6 3.2 2.6 1.3-.1 1.8-.8 3.3-.8s2 .8 3.4.8c1.4 0 2.3-1.3 3.1-2.5 1-1.4 1.4-2.8 1.4-2.9-.1 0-2.7-1-2.7-4.1ZM13.9 5c.7-.8 1.2-2 1-3.2-1 0-2.3.7-3 1.5-.7.8-1.2 1.9-1.1 3.1 1.2.1 2.3-.6 3.1-1.4Z"/></svg>';
  var MAIL = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5.5" width="18" height="13" rx="3" fill="none" stroke="currentColor" stroke-width="1.9"/><path d="m4.5 8 7.5 5.5L19.5 8" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  // The Profile panel's icons, drawn like the app's (Ionicons outlines).
  function ico(d) { return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + d + '" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>'; }
  var PI = {
    receipt: ico('M6 3.5h12v17l-2-1.4-2 1.4-2-1.4-2 1.4-2-1.4-2 1.4zM9 8h6M9 11.5h6M9 15h3.5'),
    help: ico('M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v8a2.5 2.5 0 0 1-2.5 2.5H10l-4.5 3.5V17A2.5 2.5 0 0 1 4 14.5zM10 9a2 2 0 1 1 2.6 1.9c-.4.2-.6.5-.6.9v.4M12 14.3h.01'),
    user: ico('M12 4.2a3.8 3.8 0 1 1 0 7.6 3.8 3.8 0 0 1 0-7.6zM4.5 20c1.2-3.6 4-5.4 7.5-5.4s6.3 1.8 7.5 5.4'),
    globe: ico('M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18zM3 12h18M12 3c2.6 2.6 3.9 5.6 3.9 9s-1.3 6.4-3.9 9c-2.6-2.6-3.9-5.6-3.9-9S9.4 5.6 12 3z'),
    out: ico('M14 4.5H7.5A2.5 2.5 0 0 0 5 7v10a2.5 2.5 0 0 0 2.5 2.5H14M11 12h9.5M17 8.5l3.5 3.5-3.5 3.5'),
    trash: ico('M4.5 6.5h15M9.5 6.5v-2h5v2M6.5 6.5l1 13.5h9l1-13.5M10 10.5v6M14 10.5v6'),
    phone: ico('M6.6 3.5h2.6l1.6 4.2-2 1.4a11 11 0 0 0 6.1 6.1l1.4-2 4.2 1.6v2.6a2 2 0 0 1-2.2 2A16.5 16.5 0 0 1 4.6 5.7a2 2 0 0 1 2-2.2z'),
    go: ico('M9.5 5.5 16 12l-6.5 6.5')
  };
  var cards = 0;

  function field(name, label, type, ac, ph, max) {
    return '<label><small>' + esc(label) + '</small><input name="' + name + '" type="' + type + '" autocomplete="' + ac + '"'
      + (max ? ' maxlength="' + max + '"' : '')
      + (type === 'email' ? ' inputmode="email" autocapitalize="off" spellcheck="false"' : ' autocapitalize="words"')
      + ' placeholder="' + esc(ph) + '"></label>';
  }
  function authPane(tab) {
    return '<div class="pane" data-pane="' + tab + '">'
      + '<div class="sso">'
      + '<button type="button" class="sso-btn google" data-provider="google">' + GOOGLE + '<span>' + esc(T.google) + '</span></button>'
      + '<button type="button" class="sso-btn apple" data-provider="apple">' + APPLE + '<span>' + esc(T.apple) + '</span></button>'
      + '</div>'
      + '<div class="or" role="separator"><span>' + esc(T.or) + '</span></div>'
      + '<form class="em" novalidate>'
      + (tab === 'create' ? field('full_name', T.f_name, 'text', 'name', T.ph_name, TEXT_MAX.full_name) : '')
      + field('email', T.f_email, 'email', 'email', T.ph_email)
      + '<div class="cap" hidden></div><div class="msg" role="alert"></div>'
      + '<button class="btn big go" type="submit">' + esc(T.send) + '</button>'
      + '<p class="hint">' + esc(T.hint) + '</p>'
      + '</form></div>';
  }
  // A row of the Profile panel's menus, as in the app: icon, label, value, chevron.
  function menuItem(href, icon, label, value, cls) {
    return '<a class="mi' + (cls ? ' ' + cls : '') + '" href="' + href + '"><span class="mi-ic">' + icon + '</span><span class="mi-t">' + esc(label) + '</span>'
      + '<span class="mi-v">' + (value || '') + '</span><span class="mi-go">' + PI.go + '</span></a>';
  }
  function profileHtml() {
    var cur = $('.top .lang .menu a[aria-current]'), lang = cur ? ($('.flag', cur) ? $('.flag', cur).outerHTML : '') + '<span>' + esc($('span', cur).textContent) + '</span>' : '';
    var tile = function (href, icon, label) { return '<a class="pf-tile" href="' + href + '">' + icon + '<span>' + esc(label) + '</span></a>'; };
    return '<div class="pf-head"><div class="me-ava"><span class="ava big" aria-hidden="true"></span><i class="ok" aria-hidden="true"></i></div>'
      + '<div class="pf-who"><p class="me-hi">' + esc(T.welcome) + '</p><b class="me-name"></b><span class="me-mail"></span></div></div>'
      + '<div class="pf-more">'
      // Asked to be deleted (delete-account): the day, and Keep my account (drawMe, keepAccount).
      + '<div class="pf-closed" hidden><h3></h3><p class="pn-note">' + esc(T.pn_closed_p) + '</p><div class="msg" role="alert"></div>'
      + '<button type="button" class="btn pf-keep">' + esc(T.pn_keep) + '</button></div>'
      + '<div class="pf-tiles">' + tile('#trips', IC.cal, T.my_trips) + tile('#login/invoices', PI.receipt, T.pn_invoices) + tile('#login/help', PI.help, T.pn_help) + '</div>'
      + '<h3 class="pf-sec">' + esc(T.pn_account) + '</h3><div class="mlist">'
      + menuItem('#login/details', PI.user, T.pn_details, '<span class="pf-phone"></span>')
      // While the number isn't confirmed (batch 22): the phone step (drawMe).
      + menuItem('#login/phone', PI.phone, T.pv_h, '', 'pf-pv')
      + menuItem('#login/invite', GIFT, T.pn_invite, '<span class="pf-until"></span>', 'pf-inv') + '</div>'
      + '<h3 class="pf-sec">' + esc(T.pn_site) + '</h3><div class="mlist">'
      + menuItem('#login/language', PI.globe, T.pn_language, lang)
      + menuItem('#login/terms', IC.doc, T.pn_terms) + menuItem('#login/privacy', IC.lock, T.pn_privacy) + '</div>'
      + '<div class="mlist"><button type="button" class="mi red out"><span class="mi-ic">' + PI.out + '</span><span class="mi-t">' + esc(T.logout) + '</span></button>'
      + '<a class="mi red" href="#login/delete"><span class="mi-ic">' + PI.trash + '</span><span class="mi-t">' + esc(T.pn_delete) + '</span></a></div>'
      + '</div>';
  }

  // The panel's views by address, each a pane of the account card. #login is Log in / Create
  // account, or Profile once signed in; Profile's steps are #login/<step>. A legal page or Help
  // stands on its own (#terms) or under Profile or Join Transporters (#login/terms, #join/terms),
  // so the back arrow returns there. auth: signed out, Log in shows first.
  var DOCS = ['terms', 'transporter-terms', 'privacy', 'delete-account'];
  // A link to a legal page can name the section it opens at (data-at, an id on that page: the
  // card's "Cancellation rules" opens the terms at 6, #cancel). Any other link forgets it.
  var docAt = null;
  d.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[href^="#"]');
    if (a) docAt = a.getAttribute('data-at') || null;
  }, true);
  var PSTEPS = { details: 1, phone: 1, invoices: 1, invite: 1, delete: 1, language: 0, help: 0 }; // 1: needs an account
  var AUTH = { login: 1, create: 1, code: 1 };
  function viewOf(h) {
    h = String(h || '');
    var p = h.slice(1).split('/'), a = p[0], b = p[1], x = b == null ? a : b;
    if (h.charAt(0) !== '#' || p.length > 2) return null;
    if (a === 'trips') return b == null ? { pane: 'trips', auth: 1 } : UUID.test(b) ? { pane: 'trip', id: b, auth: 1 } : null;
    if (b != null && a !== 'login' && a !== 'join') return null;
    if (b == null && a === 'login') return { pane: 'me', auth: 1 };
    if (b == null && a === 'join') return { pane: 'join', auth: 0 };
    if (DOCS.indexOf(x) >= 0) return { pane: 'doc', doc: x, auth: 0 };
    if (x === 'help') return { pane: 'help', auth: 0 };
    if (x === 'report') return { pane: 'report', auth: 0 };
    if (x === 'feedback') return { pane: 'feedback', auth: 0 };
    if (a === 'login' && PSTEPS[x] != null) return { pane: x, auth: PSTEPS[x] };
    return null;
  }
  function depth(h) { return h ? h.split('/').length : 0; }
  function parentOf(h) { var i = h.lastIndexOf('/'); return i > 0 ? h.slice(0, i) : ''; }
  function under(h, top) { return h === top || h.indexOf(top + '/') === 0; }
  var DOC_T = { terms: 'pn_doc_terms', 'transporter-terms': 'pn_doc_tterms', privacy: 'pn_doc_privacy', 'delete-account': 'pn_doc_delete' };

  // A site page for a panel (Join Transporters, a legal page, the home page's questions), in this
  // language. The router's cache shares them.
  function sitePart(name) { return load(T.home + name).then(parse).then(function (x) { return x.page; }); }

  function Account() {
    var n = ++cards, el = d.createElement('section');
    el.className = 'card acct';
    el.tabIndex = -1;
    el.dataset.tab = 'login';
    el.setAttribute('aria-labelledby', 'acct-h' + n);
    el.innerHTML = '<div class="card-head">'
      + '<button type="button" class="back-btn" aria-label="' + esc(T.back) + '" title="' + esc(T.back) + '">' + CHEV + '</button>'
      + '<span class="logo"><svg><use href="#mark"/></svg></span><h2 id="acct-h' + n + '">' + esc(T.acct_h) + '</h2>'
      + '<button type="button" class="x-btn" aria-label="' + esc(T.pn_close) + '" title="' + esc(T.pn_close) + '">' + CROSS + '</button></div>'
      + '<div class="acct-body">'
      + '<div class="kinds tabs" role="radiogroup" aria-label="' + esc(T.acct_h) + '">'
      + '<label><input type="radio" name="acct-tab' + n + '" value="login" checked><span>' + esc(T.tab_login) + '</span></label>'
      + '<label><input type="radio" name="acct-tab' + n + '" value="create"><span>' + esc(T.tab_create) + '</span></label>'
      + '</div>'
      + '<div class="panes">' + authPane('login') + authPane('create')
      + '<div class="pane" data-pane="code"><form class="cd" novalidate>'
      + '<div class="code-head"><span class="mail">' + MAIL + '</span><div><h3>' + esc(T.code_h) + '</h3><p class="sent"></p></div></div>'
      + '<label><small>' + esc(T.f_code) + '</small><input name="code" class="code-in" inputmode="numeric" autocomplete="one-time-code" maxlength="8" placeholder="••••••"></label>'
      + '<div class="cap" hidden></div><div class="msg" role="alert"></div>'
      + '<button class="btn big go" type="submit">' + esc(T.verify) + '</button>'
      + '<div class="code-links"><button type="button" class="link chg">' + esc(T.change_email) + '</button><button type="button" class="link rs"></button></div>'
      + '</form></div>'
      + '<div class="pane tv" data-pane="me">' + profileHtml() + '</div>'
      + ['details', 'phone', 'invoices', 'invite', 'delete', 'language', 'help', 'report', 'feedback', 'doc', 'join', 'trips', 'trip'].map(function (p) {
        return '<div class="pane tv" data-pane="' + p + '"></div>';
      }).join('')
      + '</div></div>'
      + '<p class="acct-legal">' + T.legal + '</p>';

    var P = {}, panes = $('.panes', el), cur = null, tab = 'login', h2 = $('h2', el);
    var email = '', fullName = '', codeTab = 'login', timer = 0, until = 0;
    $$('.pane', el).forEach(function (p) { P[p.dataset.pane] = p; setOn(p, false); });
    var codeIn = $('[name=code]', P.code);
    h2.tabIndex = -1;
    // The view shown: Profile (#login), one of its steps, My trips (#trips), one trip
    // (#trips/<id>), Join Transporters or a legal page. Deeper views come in from the right,
    // shallower ones from the left.
    var view = '#login', shown = '', trips = Trips(P.trips, P.trip);

    function show(name, dir, instant) {
      var to = P[name];
      if (to === cur) return;
      captchaStop(); // a security check left standing on the pane that goes
      el.classList.toggle('is-me', !AUTH[name]);
      var solo = el.parentNode && el.parentNode.classList.contains('solo'); // the card is as tall as its step
      swap(panes, cur, to, dir, instant || !el.isConnected || el.classList.contains('off'), null, solo ? panes.offsetHeight : null);
      cur = to;
      if (name !== 'code') stopTimer();
      if (name !== 'phone') stopPhoneTimer();
      if (name !== 'trip') trips.stop();
    }
    function msg(pane, text, name, action) {
      var m = $('.msg', pane);
      m.className = 'msg' + (action === 'ok' ? ' ok' : '');
      m.textContent = text || '';
      if (action && action.label) {
        var b = d.createElement('button');
        b.type = 'button'; b.className = 'link'; b.textContent = action.label; b.onclick = action.fn;
        m.appendChild(d.createTextNode(' '));
        m.appendChild(b);
      }
      $$('[aria-invalid]', pane).forEach(function (i) { i.removeAttribute('aria-invalid'); });
      var input = name && $('[name="' + name + '"]', pane);
      if (input) { input.setAttribute('aria-invalid', 'true'); input.focus({ preventScroll: true }); }
    }
    function busy(btn, on, label) {
      var target = $('span', btn) || btn;
      if (on) {
        if (btn._label == null) btn._label = target.textContent;
        btn.disabled = true; btn.classList.add('busy');
        if (label) target.textContent = label;
      } else if (btn._label != null) {
        btn.disabled = false; btn.classList.remove('busy');
        target.textContent = btn._label; btn._label = null;
      }
    }

    function setTab(t, instant) {
      var dir = cur === P.code ? -1 : t === 'create' ? 1 : -1;
      tab = t; el.dataset.tab = t;
      $$('.tabs input', el).forEach(function (r) { r.checked = r.value === t; });
      msg(P[t], '');
      show(t, dir, instant);
    }
    $('.tabs', el).addEventListener('change', function (e) { if (e.target.name) setTab(e.target.value); });
    // One email for both tabs.
    el.addEventListener('input', function (e) {
      if (e.target.name === 'email') $$('.em [name=email]', el).forEach(function (i) { if (i !== e.target) i.value = e.target.value; });
    });

    function otp(em, t, nm, pane) {
      var body = { email: em, create_user: t === 'create' };
      if (t === 'create') body.data = { full_name: nm };
      // Log in with an address that has no account reads exactly like one with a code on its
      // way (code_sent_login: "If ... has a DomiVan account"), so the page tells nobody which
      // addresses have an account (review 7, PRV-4).
      return withCaptcha($('.cap', pane), function (token) {
        if (token) body.gotrue_meta_security = { captcha_token: token };
        return api('/auth/v1/otp', body);
      }).catch(function (e) { if (t === 'login' && noUser(e)) return null; throw e; });
    }
    // Log in with an email that has no account yet.
    function noUser(e) {
      return e && e.status >= 400 && e.status < 500 && e.status !== 429
        && (/otp_disabled|user_not_found|signup_disabled/.test(e.code) || /signups? not allowed|not found/i.test(e.message));
    }
    function sendCode(f) {
      var pane = f.closest('.pane'), t = pane.dataset.pane, btn = $('.go', f);
      var em = $('[name=email]', f).value.trim();
      var nm = t === 'create' ? $('[name=full_name]', f).value.trim().replace(/\s+/g, ' ') : '';
      if (t === 'create' && nm.length < 2) return msg(pane, T.err_name, 'full_name');
      if (!EMAIL_RE.test(em)) return msg(pane, T.err_email, 'email');
      if (btn.disabled) return;
      msg(pane, '');
      busy(btn, true, T.sending);
      otp(em, t, nm, pane).then(function () {
        email = em; fullName = nm; codeTab = t;
        // A narrow phone breaks a long address before the @, not inside the domain.
        $('.sent', P.code).innerHTML = esc(t === 'login' ? T.code_sent_login : T.code_sent).replace('{email}', '<b>' + esc(em).replace('@', '<wbr>@') + '</b>');
        codeIn.value = ''; codeIn._len = 0;
        msg(P.code, '');
        show('code', 1);
        startTimer();
        setTimeout(function () { if (cur === P.code) codeIn.focus({ preventScroll: true }); }, 480);
      }, function (e) {
        if (badEmail(e)) return msg(pane, T.err_email, 'email');
        // Back from Change email to the same address too soon: the code we sent still works.
        if (rateLimited(e) && em === email && t === codeTab) {
          show('code', 1);
          startTimer(waitFor(e));
          return msg(P.code, T.err_wait);
        }
        msg(pane, errText(e));
      }).catch(noop).then(function () { busy(btn, false); });
    }
    $$('form.em', el).forEach(function (f) { f.addEventListener('submit', function (e) { e.preventDefault(); sendCode(f); }); });

    function verify() {
      var btn = $('.go', P.code), c = codeIn.value.replace(/\D/g, '');
      if (c.length < 6) return msg(P.code, T.err_code, 'code');
      if (btn.disabled) return;
      msg(P.code, '');
      busy(btn, true, T.verifying);
      api('/auth/v1/verify', { type: 'email', email: email, token: c }).then(function (s) {
        el.classList.add('fresh');
        setSession(s);
        signedIn();
      }, function (e) {
        msg(P.code, e.status && e.status < 500 && e.status !== 429 ? T.err_bad_code : errText(e), 'code');
      }).catch(noop).then(function () { busy(btn, false); });
    }
    $('form.cd', el).addEventListener('submit', function (e) { e.preventDefault(); verify(); });
    codeIn.addEventListener('input', function () {
      var before = codeIn._len || 0, v = codeIn.value.replace(/\D/g, '').slice(0, 8);
      if (v !== codeIn.value) codeIn.value = v;
      codeIn._len = v.length;
      if (v.length >= 6 && v.length - before >= 4) verify(); // pasted, or filled in from the email
    });
    $('.chg', P.code).addEventListener('click', function () {
      setTab(codeTab);
      setTimeout(function () { $('[name=email]', P[codeTab]).focus({ preventScroll: true }); }, 480);
    });
    $('.rs', P.code).addEventListener('click', function () {
      var b = this;
      if (b.disabled) return;
      b.disabled = true;
      otp(email, codeTab, fullName, P.code).then(function () { msg(P.code, T.resent, null, 'ok'); startTimer(); }, function (e) {
        if (rateLimited(e)) { startTimer(waitFor(e)); return msg(P.code, T.err_wait); } // count down to when Supabase allows it
        msg(P.code, errText(e)); b.disabled = false;
      });
    });
    function startTimer(s) { stopTimer(); until = Date.now() + (s || 30) * 1000; tick(); timer = setInterval(tick, 1000); }
    function stopTimer() { clearInterval(timer); timer = 0; }
    function tick() {
      var b = $('.rs', P.code), left = Math.ceil((until - Date.now()) / 1000);
      b.disabled = left > 0;
      b.textContent = left > 0 ? fill(T.resend_in, { s: left }) : T.resend;
      if (left <= 0) stopTimer();
    }

    function oauth(b) {
      var p = b.dataset.provider, name = p === 'apple' ? 'Apple' : 'Google', pane = b.closest('.pane');
      msg(pane, '');
      if (settings && settings.external && settings.external[p] === false) return msg(pane, fill(T.err_oauth_off, { provider: name }));
      busy(b, true, fill(T.redirecting, { provider: name }));
      pkce().then(function (k) {
        store.set(PKCE, JSON.stringify({ v: k.verifier, p: p, tab: tab, t: Date.now() }));
        var back = location.origin + location.pathname + '?auth=callback';
        location.assign(SB + '/auth/v1/authorize?provider=' + p + '&redirect_to=' + encodeURIComponent(back)
          + '&code_challenge=' + k.challenge + '&code_challenge_method=s256');
      }).catch(function () { busy(b, false); msg(pane, fill(T.err_oauth, { provider: name })); });
    }
    $$('.sso-btn', el).forEach(function (b) { b.addEventListener('click', function () { oauth(b); }); });

    // Tapping My trips or anything else in the card stops the automatic slide back, so the card
    // stays: its back arrow shows again (it is hidden during the welcome on a phone).
    el.addEventListener('click', function (e) {
      if (!(e.target.closest && e.target.closest('a, button'))) return;
      cancelAutoClose();
      if (loginOpen && !gated()) el.classList.remove('gate');
    }, true);
    $('.out', P.me).addEventListener('click', function () { el.classList.remove('fresh'); logout(); });
    $('.pf-keep', P.me).addEventListener('click', keepAccount);
    $('.pf-pv', P.me).hidden = true; // until the profile says the number isn't confirmed
    $('.back-btn', el).addEventListener('click', accountBack);
    $('.x-btn', el).addEventListener('click', function () { closeLogin({ ui: true }); });

    // ---- Profile and its steps. me: the profile row (name, phone and whether it is confirmed, invoice
    // details) and until when an invite code can still be added (referral_window(), null once it can't).
    var me = null, meFor = null, meAt = 0, inviteUntil = null;
    function uid() { var s = getSession(); return s ? uidOf(s) : null; }
    function oops(pane, again) {
      pane.innerHTML = '<div class="tempty"><p>' + esc(T.err_generic) + '</p><button type="button" class="btn ghost pn-retry">' + esc(T.retry) + '</button></div>';
      $('.pn-retry', pane).onclick = again;
    }
    function loadMe(force) {
      var u = uid();
      if (!u || (!force && meFor === u && Date.now() - meAt < 30000)) return drawMe();
      meAt = Date.now();
      token().then(function (t) {
        return Promise.all([
          rest('profiles?select=full_name,phone,role,phone_confirmed,phone_app,is_reviewer,billing_name,billing_vat_number,billing_address,delete_on&id=eq.' + u, t),
          rest('rpc/referral_window', t, {}).catch(nothing),
          phonesRequired(t)
        ]);
      }).then(function (r) {
        if (uid() !== u) return;
        me = (r[0] && r[0][0]) || {}; meFor = u;
        inviteUntil = r[1] && Date.parse(r[1]) > Date.now() ? new Date(r[1]) : null;
        notePhone(u, me, r[2]);
        drawMe();
        if (cur === P.details) details(); // a step that was waiting for it
        if (cur === P.invite) invite();
        if (cur === P.phone) phonePane();
      }, function (e) {
        meAt = 0;
        if (!out(e) && cur === P.details && meFor !== u) oops(P.details, details);
        if (!out(e) && cur === P.phone && !(meFor === u && phoneHere())) oops(P.phone, phonePane);
      });
    }
    function drawMe() {
      var s = getSession(), u = (s && s.user) || {}, nm = (meFor === uid() && me && me.full_name) || nameOf(s);
      $('.ava', P.me).textContent = (nm || u.email || '?').charAt(0).toUpperCase();
      $('.me-name', P.me).textContent = nm || u.email || T.my_account;
      $('.me-mail', P.me).textContent = nm ? u.email || '' : '';
      $('.pf-phone', P.me).textContent = (meFor === uid() && me && me.phone) || '';
      var ph = phoneHere();
      $('.pf-pv', P.me).hidden = !ph || ph.ok || ph.closed;
      var inv = $('.pf-inv', P.me);
      inv.hidden = !(meFor === uid() && inviteUntil);
      $('.pf-until', P.me).textContent = inviteUntil ? fill(T.pn_invite_by, { date: clockText(inviteUntil, null, SOON, T.lang) }) : '';
      var off = meFor === uid() && me && me.delete_on, box = $('.pf-closed', P.me);
      box.hidden = !off;
      $('h3', box).textContent = off ? fill(T.pn_closed, { date: dayText(me.delete_on) }) : '';
    }
    // A day the database keeps as YYYY-MM-DD (profiles.delete_on, delete-account's deleteOn), as a date here.
    function dayText(day) {
      var p = String(day).split('-');
      return clockText(new Date(+p[0], p[1] - 1, +p[2]), null, DAY, T.lang);
    }
    // Keep my account: opens the closed account again as it was (keep_my_account()).
    function keepAccount() {
      var btn = this;
      if (btn.disabled) return;
      msg(P.me, '');
      busy(btn, true);
      token().then(function (t) { return rest('rpc/keep_my_account', t, {}); }).then(function () {
        me.delete_on = null;
        drawMe();
        loadMe(true);
      }, function (e) { if (!out(e)) msg(P.me, errText(e)); }).catch(noop).then(function () { busy(btn, false); });
    }

    function detailsHtml() {
      var f = function (k, label, type, ac, ph, max) {
        return '<label><small>' + esc(label) + '</small><input name="' + k + '" type="' + (type || 'text') + '"' + (ac ? ' autocomplete="' + ac + '"' : '')
          + (max ? ' maxlength="' + max + '"' : '')
          + (ph ? ' placeholder="' + esc(ph) + '"' : '') + (k === 'email' ? ' disabled' : '') + '></label>';
      };
      // The number: typed here, or (confirmed, or while the switch is on) shown with Change number (detailsPhone).
      return '<form class="pn-form" novalidate>' + f('full_name', T.pn_name, 'text', 'name', null, TEXT_MAX.full_name)
        + '<div><label for="pf-phone"><small>' + esc(T.pn_phone) + '</small></label>'
        + '<div class="pf-ph-edit">' + phoneHtml('pf-phone', { cc: null, number: '' }, T.lang) + '</div>'
        + '<div class="pf-ph-fixed" hidden><input class="pf-ph-shown" type="tel" disabled aria-label="' + esc(T.pn_phone) + '"></div></div>'
        + '<p class="pn-note pf-ph-note"><b class="pf-ph-ok"></b> <button type="button" class="link pf-ph-go"></button></p>'
        + f('email', T.f_email, 'email', 'email')
        + '<h3 class="pf-sec">' + esc(T.pn_bill_h) + '</h3><p class="pn-note">' + esc(T.pn_bill_p) + '</p>'
        + f('billing_name', T.pn_bill_name, 'text', 'organization', null, TEXT_MAX.billing_name)
        + f('billing_vat_number', T.pn_bill_vat, 'text', 'off', null, TEXT_MAX.billing_vat_number)
        + f('billing_address', T.pn_bill_addr, 'text', 'street-address', T.pn_bill_addr_ph, TEXT_MAX.billing_address)
        + '<div class="msg" role="alert"></div><button class="btn big go" type="submit">' + esc(T.pn_save) + '</button></form>';
    }
    function details() {
      var u = uid();
      if (!$('form', P.details)) {
        P.details.innerHTML = detailsHtml();
        $('form', P.details).addEventListener('submit', function (e) { e.preventDefault(); saveDetails(this); });
        $('.pf-ph-go', P.details).addEventListener('click', function () { changePhone($('form', P.details)); });
      }
      var f = $('form', P.details), wait = $('.tload', P.details);
      if (meFor !== u) { // its fields come with the profile
        f.hidden = true;
        if (!wait) P.details.insertAdjacentHTML('afterbegin', spinner());
        return loadMe(true);
      }
      if (wait) P.details.removeChild(wait);
      f.hidden = false;
      detailsPhone(f);
      if (f._for === u && f._at > meAt) return;
      f._for = u; f._at = Date.now();
      ['full_name', 'billing_name', 'billing_vat_number', 'billing_address'].forEach(function (k) { f.elements[k].value = me[k] || ''; });
      setPhone(f, phoneParts(me.phone, phoneGuess(T.lang))); // a number saved without its code gets one here
      f.elements.email.value = (getSession().user || {}).email || '';
      msg(f, '');
    }
    // The number (batch 22): typed here as before while it isn't confirmed and the switch is off.
    // Confirmed, or while the switch is on, it shows as it is, and Change number (or Confirm your
    // phone number) opens the phone step: only a code by SMS changes it then (phone_guard_profile).
    // A review account types it here always (no code for those).
    function phoneFixed() { var ph = phoneHere(); return !!ph && !ph.reviewer && (ph.required || ph.ok); }
    function detailsPhone(f) {
      var ph = phoneHere(), fixed = phoneFixed(), go = $('.pf-ph-go', f);
      $('.pf-ph-edit', f).hidden = fixed;
      $('.pf-ph-fixed', f).hidden = !fixed;
      $('.pf-ph-shown', f).value = (meFor === uid() && me && me.phone) || '';
      $('.pf-ph-ok', f).textContent = ph && ph.ok && !ph.reviewer ? T.pv_done : '';
      go.hidden = !ph || ph.reviewer || ph.closed;
      go.textContent = ph && ph.ok ? T.pv_change : T.pv_h;
      $('.pf-ph-note', f).hidden = go.hidden && !$('.pf-ph-ok', f).textContent;
    }
    function changePhone(f) {
      var ph = phoneHere();
      if (!ph) return;
      // A number typed here and not saved yet is the one the code goes to.
      askPhone({ from: 'details', change: ph.ok, phone: phoneFixed() ? undefined : phoneValue(readPhone(f)) || undefined });
    }
    function saveDetails(f) {
      var btn = $('.go', f), v = function (k) { return f.elements[k].value.trim().replace(/\s+/g, ' '); };
      var fixed = phoneFixed(), phone = readPhone(f), typed = !fixed && /\d/.test(phone.number);
      var row = { full_name: v('full_name'), phone: typed ? phoneValue(phone) : '', billing_name: v('billing_name') || null,
        billing_vat_number: v('billing_vat_number').toUpperCase() || null, billing_address: v('billing_address') || null };
      if (fixed) delete row.phone; // the database keeps it, confirmed or not
      if (row.full_name.length < 2) return msg(f, T.err_name, 'full_name');
      if (typed && !row.phone) return msg(f, phoneProblem(phone, T.lang), 'phone');
      if (btn.disabled) return;
      var u = uid();
      msg(f, '');
      busy(btn, true);
      token().then(function (t) { return rest('profiles?id=eq.' + u, t, row, 'PATCH'); }).then(function () {
        if (uid() !== u) return;
        me = Object.assign({}, me, row); meFor = u;
        var ph = phoneHere();
        if (ph) notePhone(u, me, ph.required); // a changed number isn't the confirmed one any more
        store.set(NAME, JSON.stringify({ id: u, n: row.full_name })); // the header's first name
        authChanged(true);
        drawMe();
        msg(f, T.pn_saved, null, 'ok');
      }, function (e) {
        if (out(e)) return;
        // The switch went on meanwhile: the number changes only with a code now.
        if (/phone_unconfirmed/.test(e.message)) { phoneRefused(u); return msg(f, T.pv_first); }
        msg(f, errText(e));
      }).catch(noop).then(function () { busy(btn, false); });
    }

    // ---- The phone step (#login/phone, batch 22): the number, the code by SMS (phone-code), then
    // Confirmed, as the apps' phone field (src/components/phone-confirm.tsx). ps.stage: 'number',
    // 'code' or 'done'; ps.phone: the number the code went to; ps.changing: a new number for a
    // confirmed one, asked from Personal details.
    var ps = { uid: null, stage: 'number', phone: null, changing: false }, psTimer = 0, psUntil = 0;
    function phoneForms() {
      if ($('.ps-num', P.phone)) return;
      var id = 'ps-phone' + n, head = function (p) {
        return '<div class="code-head"><span class="mail">' + PI.phone + '</span><div><h3>' + esc(T.pv_h) + '</h3>' + p + '</div></div>';
      };
      P.phone.innerHTML = '<div class="ps-num"><form class="cd" novalidate>' + head('<p class="ps-why"></p>')
        + '<div><label for="' + id + '"><small>' + esc(T.pn_phone) + '</small></label>' + phoneHtml(id, { cc: null, number: '' }, T.lang) + '</div>'
        + '<div class="msg" role="alert"></div>'
        + '<button class="btn big go" type="submit">' + esc(T.pv_send) + '</button>'
        + '<p class="pn-note ps-help" hidden>' + esc(T.pv_help) + ' <a href="mailto:support@domivan.com">support@domivan.com</a></p>'
        + '<p class="pn-note">' + esc(T.pv_by) + ' <a href="#login/privacy">' + esc(T.pn_privacy) + '</a></p></form></div>'
        + '<div class="ps-code" hidden><form class="cd" novalidate>' + head('<p class="sent"></p>')
        + '<label><small>' + esc(T.pv_code) + '</small><input name="code" class="code-in" inputmode="numeric" autocomplete="one-time-code" maxlength="8" placeholder="••••••"></label>'
        + '<div class="msg" role="alert"></div>'
        + '<button class="btn big go" type="submit">' + esc(T.pv_confirm) + '</button>'
        + '<div class="code-links"><button type="button" class="link ps-chg">' + esc(T.pv_change) + '</button><button type="button" class="link ps-rs"></button></div>'
        + '<p class="pn-note">' + esc(T.pv_help) + ' <a href="mailto:support@domivan.com">support@domivan.com</a></p></form></div>'
        + '<div class="ps-done" hidden><div class="tempty"><span class="tempty-ic" aria-hidden="true">' + IC.ok + '</span><h3>' + esc(T.pv_done) + '</h3>'
        + '<p class="ps-is"></p><button type="button" class="link ps-chg">' + esc(T.pv_change) + '</button></div></div>'
        + '<div class="ps-later" hidden><button type="button" class="btn ghost">' + esc(T.pv_later) + '</button></div>';
      var nf = $('.ps-num form', P.phone), cf = $('.ps-code form', P.phone), codeIn = $('[name=code]', cf);
      nf.addEventListener('submit', function (e) { e.preventDefault(); sendPhone(); });
      cf.addEventListener('submit', function (e) { e.preventDefault(); checkPhone(); });
      codeIn.addEventListener('input', function () {
        var before = codeIn._len || 0, v = codeIn.value.replace(/\D/g, '').slice(0, 6);
        if (v !== codeIn.value) codeIn.value = v;
        codeIn._len = v.length;
        if (v.length === 6 && v.length - before >= 4) checkPhone(); // pasted, or filled in from the SMS
      });
      $$('.ps-chg', P.phone).forEach(function (b) { b.addEventListener('click', changeNumber); });
      $('.ps-rs', cf).addEventListener('click', resendPhone);
      $('.ps-later button', P.phone).addEventListener('click', phoneLater);
    }
    // Shows the step as it stands; phoneAsk's change and phone are taken in once.
    function phonePane() {
      var u = uid(), ph = phoneHere(), ask = phoneAsk || {};
      if (!u) return;
      phoneForms();
      var wait = $('.tload', P.phone);
      if (ps.uid !== u) { stopPhoneTimer(); ps = { uid: u, stage: 'number', phone: null, changing: false }; $('.ps-num form', P.phone)._for = null; }
      var nf = $('.ps-num form', P.phone), cf = $('.ps-code form', P.phone);
      var stages = { number: $('.ps-num', P.phone), code: $('.ps-code', P.phone), done: $('.ps-done', P.phone) };
      if (meFor !== u || !ph) { // the number and whether it is confirmed come with the profile
        Object.keys(stages).forEach(function (k) { stages[k].hidden = true; });
        $('.ps-later', P.phone).hidden = true;
        if (!wait) P.phone.insertAdjacentHTML('afterbegin', spinner());
        return loadMe(true);
      }
      if (wait) P.phone.removeChild(wait);
      if (ask.change || ask.phone) {
        ps.stage = 'number';
        ps.changing = ps.changing || !!ask.change;
        // A new number: the same country, typed afresh; or the one typed in Personal details.
        setPhone(nf, ask.phone ? phoneParts(ask.phone, phoneGuess(T.lang)) : { cc: phoneParts(me.phone, phoneGuess(T.lang)).cc, number: '' });
        nf._for = u;
        msg(nf, '');
        phoneAsk.change = false; phoneAsk.phone = undefined;
      } else if (ph.ok && !ps.changing && ps.stage !== 'code') ps.stage = 'done';
      else if (!ph.ok && ps.stage === 'done') ps.stage = 'number';
      if (nf._for !== u) { // the saved number to start with (one saved without its code gets one here)
        nf._for = u;
        setPhone(nf, phoneParts(me.phone, phoneGuess(T.lang)));
        msg(nf, '');
      }
      Object.keys(stages).forEach(function (k) { stages[k].hidden = k !== ps.stage; });
      $('.ps-why', nf).textContent = (ph.required || ask.from === 'pay') && phoneApp() === 'client' ? T.pv_need : T.pv_text;
      $('.sent', cf).innerHTML = esc(T.pv_sent).replace('{phone}', '<b>' + esc(ps.phone || '').replace(/ /g, '&nbsp;') + '</b>');
      $('.ps-is', P.phone).textContent = me.phone || '';
      // Later while the switch is off, for a number not confirmed yet (the apps' rule).
      $('.ps-later', P.phone).hidden = ps.stage === 'done' || ph.ok || ph.required;
      if (ps.stage === 'code') { phoneTick(); if (!psTimer && psUntil > Date.now()) psTimer = setInterval(phoneTick, 1000); }
    }
    // The app the number is confirmed for: domivan.com's accounts are the DomiVan app's, a
    // transporter's the Driver app's (phone_code_send() refuses another app: not_allowed).
    function phoneApp() { return (meFor === uid() && me && me.role) === 'carrier' ? 'carrier' : 'client'; }
    function askCode(phone) {
      return token().then(function (t) { return callFn('phone-code', { action: 'send', phone: phone, app: phoneApp(), lang: T.lang }, t); });
    }
    function sendPhone() {
      var nf = $('.ps-num form', P.phone), btn = $('.go', nf), parts = readPhone(nf), phone = phoneValue(parts);
      if (!phone) return msg(nf, phoneProblem(parts, T.lang), 'phone');
      if (btn.disabled) return;
      var u = uid();
      msg(nf, '');
      $('.ps-help', nf).hidden = true;
      busy(btn, true, T.sending);
      askCode(phone).then(function (r) {
        if (uid() !== u) return;
        if (r && r.phone) return phoneDone(r.phone); // confirmed already, or a review account (saved as it is)
        if (!r || !r.sent) throw new Error('No code sent');
        codeStage(phone, r.wait);
      }, function (e) {
        if (uid() !== u || out(e)) return;
        // Back from Change number to the same number too soon: the code we sent still works.
        if (e.code === 'phone_wait' && phone === ps.phone) { codeStage(phone, 60); return msg($('.ps-code form', P.phone), T.pv_e_wait); }
        msg(nf, phoneErr(e), e.code === 'phone_invalid' || e.code === 'sms_country_closed' ? 'phone' : null);
        // Codes cannot be sent right now: the support line shows on this stage too.
        $('.ps-help', nf).hidden = !(e.code === 'sms_unavailable' || e.code === 'sms_busy' || PV_LIMITS.indexOf(e.code) >= 0);
      }).catch(function () { if (uid() === u) msg(nf, T.err_generic); }).then(function () { busy(btn, false); });
    }
    function codeStage(phone, wait) {
      var cf = $('.ps-code form', P.phone), codeIn = $('[name=code]', cf);
      if (phone !== ps.phone || ps.stage !== 'code') { codeIn.value = ''; codeIn._len = 0; msg(cf, ''); }
      ps.phone = phone; ps.stage = 'code';
      phoneTimer(wait);
      phonePane();
      setTimeout(function () { if (cur === P.phone && ps.stage === 'code') codeIn.focus({ preventScroll: true }); }, 60);
    }
    function checkPhone() {
      var cf = $('.ps-code form', P.phone), btn = $('.go', cf), c = $('[name=code]', cf).value.replace(/\D/g, '');
      if (c.length !== 6) return msg(cf, T.pv_e_code, 'code');
      if (btn.disabled) return;
      var u = uid();
      msg(cf, '');
      busy(btn, true, T.verifying);
      token().then(function (t) { return callFn('phone-code', { action: 'check', code: c }, t); }).then(function (r) {
        if (uid() !== u) return;
        if (!r || !r.phone) throw new Error('No number in the reply');
        phoneDone(r.phone);
      }, function (e) {
        if (uid() !== u || out(e)) return;
        msg(cf, phoneErr(e), e.code === 'code_wrong' ? 'code' : null);
      }).catch(function () { if (uid() === u) msg(cf, T.err_generic); }).then(function () { busy(btn, false); });
    }
    // Confirmed: the profile as phone_code_check() left it, then on to what asked for it (Pay goes
    // on), back to Personal details, or Book your trip again after signing in.
    function phoneDone(phone) {
      var u = uid(), ask = phoneAsk, ph = phoneHere(), digits = String(phone).replace(/\D/g, '');
      phoneAsk = null;
      stopPhoneTimer();
      me = Object.assign({}, me, { phone: phone, phone_confirmed: '+' + digits, phone_app: phoneApp() }); meFor = u;
      ps.stage = 'done'; ps.changing = false; ps.phone = null;
      notePhone(u, me, ph && ph.required);
      phonePane();
      setTimeout(function () {
        if (!ask || uid() !== u || cur !== P.phone || !loginOpen) return;
        if (ask.then) { closeLogin({ ui: true, focus: false }); ask.then(); }
        else if (ask.from === 'details') goAccount('#login/details');
        else if (ask.from === 'signin') { if (deckOf(page)) closeLogin({ ui: true, focus: false }); else goAccount('#login'); }
      }, 1200);
    }
    function changeNumber() {
      var nf = $('.ps-num form', P.phone);
      if (ps.stage === 'done' || ps.changing) setPhone(nf, { cc: readPhone(nf).cc, number: '' });
      ps.changing = ps.changing || ps.stage === 'done';
      ps.stage = 'number';
      stopPhoneTimer();
      msg(nf, '');
      phonePane();
      setTimeout(function () { if (cur === P.phone && ps.stage === 'number') nf.elements.phone.focus({ preventScroll: true }); }, 60);
    }
    function resendPhone() {
      var b = this, cf = $('.ps-code form', P.phone), u = uid();
      if (b.disabled || !ps.phone) return;
      b.disabled = true;
      askCode(ps.phone).then(function (r) {
        if (uid() !== u) return;
        if (r && r.phone) return phoneDone(r.phone);
        msg(cf, T.resent, null, 'ok');
        phoneTimer(r && r.wait);
      }, function (e) {
        if (uid() !== u || out(e)) return;
        if (e.code === 'phone_wait') phoneTimer(60); else b.disabled = false; // count down to when it may be asked
        msg(cf, phoneErr(e));
      });
    }
    function phoneTimer(s) { stopPhoneTimer(); psUntil = Date.now() + (s || 60) * 1000; phoneTick(); psTimer = setInterval(phoneTick, 1000); }
    function stopPhoneTimer() { clearInterval(psTimer); psTimer = 0; }
    function phoneTick() {
      var b = $('.ps-rs', P.phone), left = Math.ceil((psUntil - Date.now()) / 1000);
      if (!b) return stopPhoneTimer();
      b.disabled = left > 0;
      b.textContent = left > 0 ? fill(T.pv_again_in, { seconds: left }) : T.pv_again;
      if (left <= 0) stopPhoneTimer();
    }
    // Later (while the switch is off): Book your trip again after signing in, else where it came from.
    function phoneLater() {
      var ask = phoneAsk || {};
      phoneAsk = null;
      if (ask.from === 'signin' && deckOf(page)) closeLogin({ ui: true, focus: false });
      else goAccount(ask.from === 'details' ? '#login/details' : '#login');
    }

    // Every invoice and credit note of this account, newest first (row security picks them).
    var invRows = null, invFor = null, invAt = 0;
    function invoices() {
      var u = uid();
      if (invFor === u && invRows) drawInvoices(); else P.invoices.innerHTML = spinner();
      if (invFor === u && Date.now() - invAt < 5000) return;
      invAt = Date.now();
      token().then(function (t) {
        return rest('invoices?select=id,kind,number,total_cents,file_path,created_at&kind=in.(trip,credit_note)&file_path=not.is.null&order=created_at.desc&limit=100', t);
      }).then(function (r) {
        if (uid() !== u) return;
        invRows = r || []; invFor = u;
        drawInvoices();
      }, function (e) { invAt = 0; if (!out(e) && !(invFor === u && invRows)) oops(P.invoices, invoices); });
    }
    function drawInvoices() {
      if (!invRows.length) {
        P.invoices.innerHTML = '<div class="tempty"><span class="tempty-ic" aria-hidden="true">' + PI.receipt + '</span><p>' + esc(T.pn_inv_none) + '</p></div>';
        return;
      }
      P.invoices.innerHTML = invRows.map(function (v) {
        return '<button type="button" class="t-file" data-path="' + esc(v.file_path) + '">' + IC.doc
          + '<span>' + esc(fill(v.kind === 'credit_note' ? T.invoice_credit : T.invoice_trip, { n: v.number }))
          + '<small>' + esc(clockText(new Date(v.created_at), null, DAY, T.lang)) + '</small></span><b>' + esc(money(v.total_cents, T.lang)) + '</b></button>';
      }).join('') + '<div class="msg" role="alert"></div>';
    }
    P.invoices.addEventListener('click', function (e) {
      var b = e.target.closest('.t-file');
      if (b) openInvoice(b.dataset.path, function () { msg(P.invoices, T.err_generic); });
    });

    // Invite code: in the first 7 days after signing up, before the first booking (as in the app).
    function invite() {
      if (!$('form', P.invite)) {
        P.invite.innerHTML = '<form class="pn-form" novalidate><p class="pn-note"></p>'
          + '<label><small>' + esc(T.inv_h) + '</small><input name="code" class="pn-code" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="12" placeholder="ABC123"></label>'
          + '<div class="msg" role="alert"></div><button class="btn big go" type="submit">' + esc(T.pn_code_add) + '</button></form>';
        $('form', P.invite).addEventListener('submit', function (e) { e.preventDefault(); addCode(this); });
      }
      var f = $('form', P.invite);
      $('.pn-note', f).textContent = inviteUntil ? fill(T.pn_code_until, { date: clockText(inviteUntil, null, SOON, T.lang) }) : '';
      if (meFor !== uid()) loadMe(true);
    }
    function addCode(f) {
      var btn = $('.go', f), code = f.elements.code.value.replace(/\s+/g, '').toUpperCase();
      if (!REF_CODE.test(code)) return msg(f, T.pn_code_short, 'code');
      if (btn.disabled) return;
      msg(f, '');
      busy(btn, true);
      token().then(function (t) { return rest('rpc/apply_referral_code', t, { p_code: code }); }).then(function (res) {
        if (res !== 'ok') return msg(f, refWhy(res), 'code');
        store.del(REF);
        inviteUntil = null;
        drawMe();
        msg(f, T.inv_ok, null, 'ok');
      }, function (e) { if (!out(e)) msg(f, errText(e)); }).catch(noop).then(function () { busy(btn, false); });
    }

    // Delete account: the app's question, then delete-account (it waits while a trip, payout,
    // refund or invoice is still to come, and says which). The account is closed then and every
    // session ended, so this browser forgets it, with what was typed here (forgetHere, as Log out),
    // and Log in says the day it goes for good (signing in before then shows Keep my account).
    function deletePane() {
      if ($('.pn-del', P.delete)) return msg(P.delete, '');
      P.delete.innerHTML = '<div class="pn-del"><span class="tempty-ic" aria-hidden="true">' + PI.trash + '</span>'
        + '<h3>' + esc(T.pn_delete_q) + '</h3><p>' + esc(T.pn_delete_p) + '</p></div>'
        + '<div class="msg" role="alert"></div>'
        + '<div class="t-two"><a class="btn ghost" href="#login">' + esc(T.pn_cancel) + '</a>'
        + '<button type="button" class="btn danger pn-del-yes">' + esc(T.pn_delete_yes) + '</button></div>';
      $('.pn-del-yes', P.delete).addEventListener('click', function () {
        var btn = this;
        if (btn.disabled) return;
        msg(P.delete, '');
        busy(btn, true, T.pn_deleting);
        token().then(function (t) { return callFn('delete-account', {}, t); }).then(function (r) {
          clearSession();
          forgetHere();
          // Closed: deleted for good on that day, unless they sign in and keep it.
          if (r && r.deleteOn) msg(P[tab], fill(T.pn_deleted_p, { date: dayText(r.deleteOn) }), null, 'ok');
        }, function (e) { if (!out(e)) msg(P.delete, refusalText(e) || errText(e)); }).catch(noop).then(function () { busy(btn, false); });
      });
    }

    // Language: the header's language links, each opening this page in that language on Profile.
    function language() {
      P.language.innerHTML = '<div class="mlist pn-langs">' + $$('.top .lang .menu a').map(function (a) {
        var on = a.hasAttribute('aria-current');
        return '<a class="mi' + (on ? ' on' : '') + '" href="' + esc(a.getAttribute('href')) + '#login" hreflang="' + esc(a.getAttribute('hreflang') || '') + '"'
          + (on ? ' aria-current="true"' : '') + '><span class="mi-ic flagbox">' + ($('.flag', a) ? $('.flag', a).outerHTML : '') + '</span>'
          + '<span class="mi-t">' + esc($('span', a).textContent) + '</span><span class="mi-v">' + (on ? IC.ok : '') + '</span></a>';
      }).join('') + '</div>';
    }

    // Help: the home page's questions and answers, then where to write.
    function help() {
      if (P.help._lang === T.lang) return;
      P.help._lang = T.lang;
      P.help.innerHTML = spinner();
      var fromPage = function (pg) { return $$('#faq details', pg); };
      var have = page && $('#faq', page) ? Promise.resolve(fromPage(page).map(function (x) { return x.cloneNode(true); }))
        : sitePart('').then(fromPage);
      have.then(function (qs) {
        if (!qs.length) throw new Error('No questions');
        P.help.innerHTML = '<div class="pn-faq"></div><p class="pn-note">' + esc(T.pn_help_more).replace('{email}',
          '<a href="mailto:support@domivan.com">support@domivan.com</a>').replace('{report}', '<a href="#report">' + esc(T.pn_report) + '</a>')
          .replace('{legal}', '<a href="mailto:legal@domivan.com">legal@domivan.com</a>') + '</p>';
        qs.forEach(function (q) { q.open = false; $('.pn-faq', P.help).appendChild(q); });
      }).catch(function () { P.help._lang = null; oops(P.help, help); });
    }

    // Report content (#report): the DSA notice form (Art. 16(2)), open to everyone, signed in or not.
    // It posts to the content-report function: { where, reason, details, law, name, email, good_faith,
    // lang }, answered by { ok: true } or a refusal { error, code, params }. A sent report shows a thank
    // you until the visitor reports something else.
    function reportPane() {
      if (P.report._lang === T.lang) return;
      P.report._lang = T.lang;
      var field = function (k, label, max, type, ac) {
        return '<label><small>' + esc(label) + '</small><input name="' + k + '" type="' + (type || 'text') + '" maxlength="' + max + '"'
          + (ac ? ' autocomplete="' + ac + '"' : '') + '></label>';
      };
      var pick = function (v, label, on) {
        return '<label class="consent"><input type="radio" name="reason" value="' + v + '"' + (on ? ' checked' : '') + '><span>'
          + esc(label) + '</span></label>';
      };
      P.report.innerHTML = '<form class="pn-form rep" novalidate><p class="pn-note">' + esc(T.pn_rep_p) + '</p>'
        + '<fieldset class="rep-why"><legend><small>' + esc(T.pn_rep_reason) + '</small></legend>'
        + pick('illegal', T.pn_rep_illegal, true) + pick('terms', T.pn_rep_terms) + '</fieldset>'
        + '<label><small>' + esc(T.pn_rep_where) + '</small><textarea name="where" rows="2" maxlength="1000" placeholder="'
        + esc(T.pn_rep_where_ph) + '"></textarea></label>'
        + '<label><small>' + esc(T.pn_rep_details) + '</small><textarea name="details" rows="4" maxlength="3000"></textarea></label>'
        + '<div class="rep-law">' + field('law', T.pn_rep_law, 300) + '</div>'
        + field('name', T.pn_rep_name, 200, 'text', 'name') + field('email', T.pn_rep_email, 254, 'email', 'email')
        + '<label class="consent"><input type="checkbox" name="good_faith"><span>' + esc(T.pn_rep_faith) + '</span></label>'
        + '<div class="msg" role="alert"></div><button class="btn big go" type="submit">' + esc(T.pn_rep_send) + '</button>'
        + '<p class="pn-note">' + esc(T.pn_rep_112) + '</p></form>'
        + '<div class="rep-done" hidden><p class="pn-note">' + esc(T.pn_rep_done) + '</p>'
        + '<button type="button" class="btn ghost rep-again">' + esc(T.pn_rep_again) + '</button></div>';
      var form = $('form', P.report);
      // The law concerned is asked only for illegal content.
      form.addEventListener('change', function () { $('.rep-law', form).hidden = form.elements.reason.value !== 'illegal'; });
      form.addEventListener('submit', function (e) { e.preventDefault(); sendContentReport(form); });
      $('.rep-again', P.report).addEventListener('click', function () {
        form.reset();
        $('.rep-law', form).hidden = false;
        msg(form, '');
        $('.rep-done', P.report).hidden = true;
        form.hidden = false;
      });
    }
    // The fields the function would refuse are checked here first, in the visitor's language.
    var REP_FIELD = { report_where_missing: 'where', report_details_missing: 'details', report_good_faith_missing: 'good_faith',
      report_email_invalid: 'email' };
    var REP_ERR = { where: 'pn_rep_err_where', details: 'pn_rep_err_details', good_faith: 'pn_rep_err_faith', email: 'pn_rep_err_email' };
    function sendContentReport(form) {
      var btn = $('.go', form), v = function (k) { return form.elements[k].value.trim(); }, illegal = form.elements.reason.value !== 'terms';
      var body = { where: v('where'), reason: illegal ? 'illegal' : 'terms', details: v('details'), law: (illegal && v('law')) || null,
        name: v('name') || null, email: v('email') || null, good_faith: form.elements.good_faith.checked, lang: T.lang };
      var bad = !body.where ? 'where' : !body.details ? 'details'
        : body.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email) ? 'email' : !body.good_faith ? 'good_faith' : null;
      if (bad) return msg(form, T[REP_ERR[bad]], bad);
      if (btn.disabled) return;
      msg(form, '');
      busy(btn, true, T.pn_rep_sending);
      callFn('content-report', body, KEY).then(function () {
        form.hidden = true;
        $('.rep-done', P.report).hidden = false;
      }, function (e) {
        var f = REP_FIELD[e.code];
        msg(form, f ? T[REP_ERR[f]] : e.code === 'report_too_long' ? fill(T.pn_rep_err_long, { max: (e.params && e.params.max) || '' })
          : !e.status ? T.err_network : rateLimited(e) ? T.err_rate : T.pn_rep_err, f);
      }).then(function () { busy(btn, false); });
    }

    // Feedback (#feedback): a suggestion, a problem, praise or anything else, from anyone, signed in
    // or not. It posts to the feedback function: { kind, message, name, email, lang }, answered by
    // { ok: true } or a refusal { error, code, params }. A suggestion is the first choice. A thank-you
    // shows until the visitor sends more.
    function feedbackPane() {
      if (P.feedback._lang === T.lang) return;
      P.feedback._lang = T.lang;
      var pick = function (v) {
        return '<label class="consent"><input type="radio" name="kind" value="' + v + '"' + (v === 'suggestion' ? ' checked' : '') + '><span>'
          + esc(T['pn_fb_' + v]) + '</span></label>';
      };
      P.feedback.innerHTML = '<form class="pn-form rep fb" novalidate><p class="pn-note">' + esc(T.pn_fb_p) + '</p>'
        + '<fieldset class="rep-why"><legend><small>' + esc(T.pn_fb_kind) + '</small></legend>'
        + ['suggestion', 'problem', 'praise', 'other'].map(pick).join('') + '</fieldset>'
        + '<label><small>' + esc(T.pn_fb_message) + '</small><textarea name="message" rows="5" maxlength="2000" placeholder="'
        + esc(T.pn_fb_message_ph) + '"></textarea></label>'
        + '<label><small>' + esc(T.pn_rep_name) + '</small><input name="name" type="text" maxlength="200" autocomplete="name"></label>'
        + '<label><small>' + esc(T.pn_fb_email) + '</small><input name="email" type="email" maxlength="254" autocomplete="email"></label>'
        + '<div class="msg" role="alert"></div><button class="btn big go" type="submit">' + esc(T.pn_fb_send) + '</button></form>'
        + '<div class="rep-done" hidden><p class="pn-note">' + esc(T.pn_fb_done) + '</p>'
        + '<button type="button" class="btn ghost fb-again">' + esc(T.pn_fb_again) + '</button></div>';
      var form = $('form', P.feedback);
      form.addEventListener('submit', function (e) { e.preventDefault(); sendFeedback(form); });
      $('.fb-again', P.feedback).addEventListener('click', function () {
        form.reset();
        msg(form, '');
        $('.rep-done', P.feedback).hidden = true;
        form.hidden = false;
      });
    }
    // What the function would refuse is checked here first, in the visitor's language.
    var FB_FIELD = { feedback_message_missing: 'message', feedback_email_invalid: 'email' };
    var FB_ERR = { kind: 'pn_fb_kind', message: 'pn_fb_err_message', email: 'pn_fb_err_email' };
    var FB_EMAIL = /^[^\s@?&=%,\/#:;<>()[\]\\"`\x7f]+@[^\s@?&=%,\/#:;<>()[\]\\"`\x7f]+\.[^\s@?&=%,\/#:;<>()[\]\\"`\x7f]+$/;
    function sendFeedback(form) {
      var btn = $('.go', form), v = function (k) { return form.elements[k].value.trim(); };
      var body = { kind: form.elements.kind.value || null, message: v('message'), name: v('name') || null, email: v('email') || null,
        lang: T.lang };
      // A plain address only, as the function and the database take it (no ? & = % , / # : ; brackets or quotes).
      var bad = !body.kind ? 'kind' : !body.message ? 'message'
        : body.email && !FB_EMAIL.test(body.email) ? 'email' : null;
      if (bad) return msg(form, T[FB_ERR[bad]], bad);
      if (btn.disabled) return;
      msg(form, '');
      busy(btn, true, T.pn_rep_sending);
      callFn('feedback', body, KEY).then(function () {
        form.hidden = true;
        $('.rep-done', P.feedback).hidden = false;
      }, function (e) {
        var f = FB_FIELD[e.code];
        msg(form, f ? T[FB_ERR[f]] : e.code === 'feedback_too_long' ? fill(T.pn_fb_err_long, { max: (e.params && e.params.max) || '' })
          : !e.status ? T.err_network : rateLimited(e) ? T.err_rate : T.pn_fb_err, f);
      }).then(function () { busy(btn, false); });
    }

    // A legal page, or Join Transporters: its own page's content, fetched once per language.
    function doc(name) {
      var key = T.home + name;
      if (P.doc._key === key) { docTitle(); requestAnimationFrame(docJump); return; }
      P.doc._key = key;
      P.doc.innerHTML = spinner();
      P.doc.scrollTop = 0;
      sitePart(name).then(function (pg) {
        var a = $('article.legal', pg);
        if (!a) throw new Error('Not a legal page');
        if (P.doc._key !== key) return;
        P.doc.innerHTML = '';
        P.doc.appendChild(a);
        docTitle();
        requestAnimationFrame(docJump);
      }).catch(function () { P.doc._key = null; oops(P.doc, function () { doc(name); }); });
    }
    // To the section a link named (docAt), once the page is in the pane; the pane scrolls.
    function docJump() {
      var t = docAt && $('[id="' + docAt + '"]', P.doc);
      if (!t) return;
      docAt = null;
      if (P.doc.scrollHeight > P.doc.clientHeight) P.doc.scrollTop += t.getBoundingClientRect().top - P.doc.getBoundingClientRect().top - 8;
      else t.scrollIntoView({ block: 'start' }); // a phone's sheet: the card's body scrolls instead
    }
    function docTitle() {
      var h = $('article.legal h1', P.doc), v = viewOf(view);
      if (h && v && v.pane === 'doc') h2.textContent = h.textContent;
    }
    // Join Transporters: the QR codes and store buttons of its own page, fetched once per language.
    function join() {
      var key = T.home + 'join';
      if (P.join._key === key) return;
      P.join._key = key;
      P.join.innerHTML = spinner();
      sitePart('join').then(function (pg) {
        var box = $('.join-inner', pg);
        if (!box || !$('.join-get', box) || P.join._key !== key) throw new Error('Not the Join page');
        P.join.innerHTML = '';
        P.join.appendChild(box);
      }).catch(function () { P.join._key = null; oops(P.join, join); });
    }

    function showView(instant) {
      var v = viewOf(view), signed = !!getSession(), was = shown, name = v.pane;
      if (v.auth && !signed) return;
      if (name === 'me') loadMe();
      else if (name === 'details') details();
      else if (name === 'phone') phonePane();
      else if (name === 'invoices') invoices();
      else if (name === 'invite') invite();
      else if (name === 'delete') deletePane();
      else if (name === 'language') language();
      else if (name === 'help') help();
      else if (name === 'report') reportPane();
      else if (name === 'feedback') feedbackPane();
      else if (name === 'doc') doc(v.doc);
      else if (name === 'join') join();
      else if (name === 'trips') trips.list();
      else if (name === 'trip') trips.open(v.id);
      if (name !== 'phone' && name !== 'doc') { phoneAsk = null; ps.changing = false; } // the privacy page comes back to it
      h2.textContent = name === 'me' ? T.pn_profile : name === 'trips' ? T.my_trips : name === 'trip' ? T.trip_h : name === 'join' ? T.pn_join
        : name === 'doc' ? T[DOC_T[v.doc]] : T['pn_' + name];
      if (name === 'doc') docTitle();
      var dir = !was ? 1 : depth(view) !== depth(was) ? (depth(view) > depth(was) ? 1 : -1) : TAB_ORDER(view) < TAB_ORDER(was) ? -1 : 1;
      if (view !== was) countPage(name === 'doc' ? v.doc : name === 'join' ? 'join' : null);
      shown = view;
      show(name, dir, instant);
    }
    function upArrow() {
      var v = viewOf(view);
      el.classList.toggle('has-up', !!parentOf(view) && !(v.auth && !getSession()));
    }

    function sync(instant) {
      var s = getSession(), v = viewOf(view);
      if (s) trips.user(uidOf(s));
      else {
        el.classList.remove('fresh');
        trips.user(null);
        me = meFor = inviteUntil = null; invRows = invFor = null;
        phoneAsk = null; stopPhoneTimer(); ps.uid = null;
        var df = $('form', P.details);
        if (df) { df.reset(); df._for = null; }
      }
      if (s) drawMe();
      if (s || !v.auth) showView(instant);
      else { shown = ''; h2.textContent = T.acct_h; if (!cur || !AUTH[cur.dataset.pane]) show(tab, -1, instant); }
      upArrow();
    }

    // Back from Google or Apple.
    function callback(cb) {
      var t = cb.tab === 'create' ? 'create' : 'login', b = $('.sso-btn.' + cb.p, P[t]);
      setTab(t, true);
      var fail = function () { busy(b, false); msg(P[t], fill(T.err_oauth, { provider: cb.name })); };
      if (!cb.pending) return fail();
      busy(b, true, T.signing_in);
      cb.pending.then(function (s) {
        busy(b, false);
        el.classList.add('fresh');
        setSession(s);
        signedIn();
      }).catch(fail);
    }

    // Started on: another tab or step than Log in, or a field in use (the keyboard is up).
    function used() {
      var f = d.activeElement;
      return cur !== P.login || (!!f && f !== el && el.contains(f) && /^(INPUT|TEXTAREA)$/.test(f.tagName) && f.type !== 'radio');
    }

    return {
      el: el, lang: T.lang, sync: sync, callback: callback, used: used,
      reset: function () { $$('.sso-btn', el).forEach(function (b) { busy(b, false); }); },
      // What the page knows of the number changed (notePhone): Profile's item and Personal details.
      phoneSeen: function () {
        if (!getSession()) return;
        drawMe();
        var df = $('form', P.details);
        if (df && meFor === uid()) detailsPhone(df);
      },
      // Shows the view for a panel address (see viewOf). Signed out, Log in shows first where the
      // view needs an account, and the view comes once signed in. The heading takes the focus when
      // the card slides to another view.
      route: function (h, instant) {
        var was = cur;
        view = h;
        sync(instant);
        if (cur !== was && was && !AUTH[was.dataset.pane] && !instant && el.isConnected && !el.classList.contains('off')) h2.focus({ preventScroll: true });
      }
    };
  }

  var acct = null;
  function account() {
    if (!acct || acct.lang !== T.lang) { acct = Account(); loadSettings(); }
    return acct;
  }
  // Dates without a time: when an invoice was made, and until when an invite code can still be
  // added (within the next 7 days, so no year).
  var DAY = { day: 'numeric', month: 'short', year: 'numeric' }, SOON = { day: 'numeric', month: 'short' };
  // Which of the app's tabs a view belongs to: My trips, then Profile, then the rest.
  function TAB_ORDER(h) { return h.indexOf('#trips') === 0 ? 1 : h.indexOf('#login') === 0 ? 2 : 3; }

  // An invoice (a PDF in the private invoices bucket) opens in a new tab through a link that
  // works for five minutes. The tab opens at the tap, so the browser doesn't block it.
  function openInvoice(path, failed) {
    var w = window.open('', '_blank');
    if (w) w.opener = null;
    refresh().then(function (s) {
      if (!s) throw new Error('Signed out');
      return fetch(SB + '/storage/v1/object/sign/invoices/' + path.split('/').map(encodeURIComponent).join('/'), {
        method: 'POST', body: JSON.stringify({ expiresIn: 300 }),
        headers: { apikey: KEY, Authorization: 'Bearer ' + s.access_token, 'Content-Type': 'application/json' }
      });
    }).then(function (r) { return r.ok ? r.json() : Promise.reject(new Error('HTTP ' + r.status)); }).then(function (j) {
      if (!j || !j.signedURL) throw new Error('No link');
      var url = SB + '/storage/v1' + j.signedURL;
      if (w) w.location.href = url; else location.assign(url);
    }).catch(function () {
      if (w) w.close();
      failed();
    });
  }

  // ---------------------------------------------------------------- the panel
  //
  // Its addresses are the views above. They form a stack, and so do their history entries: a
  // deeper view pushes the views between, its parent is the entry before it (au), and another
  // view of the same level (a tab, a sibling step) takes the entry's place, so Back and the back
  // arrow always go up one view. Entries pushed for the panel also carry ac: how many entries
  // back it was closed, when that is known, so closing it takes them all away.
  //
  // The panel is the account card in a frame over the page (.sheet): on computers on the right,
  // on phones the whole screen under the header. On a phone before signing in, Log in stands in
  // the home page's spot instead (like the app's first screen) until another view is opened.

  var loginOpen = false, sheet = null, scrim = null, tabbar = null;
  function acctHash(h) {
    h = h == null ? location.hash : h;
    return viewOf(h) ? h : '';
  }
  function here(h) { return location.pathname + location.search + (h || ''); }
  function deckOf(p) { return p && $('.deck', p); }
  function loginButton(on) { var b = $('.top .login'); if (b) b.classList.toggle('on', on); syncTabs(); }
  function closeLangMenus() { $$('details.lang[open]').forEach(function (x) { x.open = false; }); }
  function focusCard() { if (acct) acct.el.focus({ preventScroll: true }); }
  function inSheet() { return !!(acct && sheet && acct.el.parentNode === sheet); }
  // Where the card is: the home page's spot, or the card itself in the panel.
  function spot() { var p = acct.el.parentNode; return p && p.classList.contains('deck') ? p : acct.el; }

  function sheetBox() {
    if (!sheet) {
      scrim = d.createElement('div');
      scrim.className = 'scrim';
      scrim.hidden = true;
      scrim.addEventListener('click', function () { closeLogin({ ui: true }); });
      sheet = d.createElement('div');
      sheet.className = 'sheet';
      sheet.hidden = true;
      d.body.appendChild(scrim);
      d.body.appendChild(sheet);
    }
    return sheet;
  }
  // Once the panel is in, a phone shows the night map behind it instead of the page (like the
  // app's screens); the page comes back as the panel starts to leave (panel-over, landing.css).
  function openSheet(instant) {
    var sh = sheetBox();
    if (sh._end) sh._end();
    if (!sh.hidden) return root.classList.add('panel-over');
    sh.hidden = scrim.hidden = false;
    if (instant || !moves()) return root.classList.add('panel-over');
    var c = calm(), o = { duration: c ? 200 : 440, easing: EASE };
    sh.animate(c ? [{ opacity: 0 }, { opacity: 1 }] : [{ transform: 'translateX(105%)' }, { transform: 'none' }], o)
      .onfinish = function () { if (!sh.hidden && !sh._end) root.classList.add('panel-over'); };
    scrim.animate([{ opacity: 0 }, { opacity: 1 }], o);
  }
  function closeSheet(instant) {
    var sh = sheet;
    if (!sh || (sh.hidden && !sh._end)) return;
    root.classList.remove('panel-over');
    var a = null, b = null;
    var end = function () {
      if (sh._end !== end) return;
      sh._end = null;
      if (a) a.cancel();
      if (b) b.cancel();
      sh.hidden = scrim.hidden = true;
      $$('.acct-copy', sh).forEach(function (x) { sh.removeChild(x); });
    };
    sh._end = end;
    if (instant || !moves()) return end();
    var c = calm(), o = { duration: c ? 200 : 380, easing: EASE, fill: 'forwards' };
    a = sh.animate(c ? [{ opacity: 1 }, { opacity: 0 }] : [{ transform: 'none' }, { transform: 'translateX(105%)' }], o);
    b = scrim.animate([{ opacity: 1 }, { opacity: 0 }], o);
    a.onfinish = end;
  }
  // The card goes into the panel. Coming from the home page's spot (a phone before signing in),
  // it leaves a still copy there, so nothing under the panel moves.
  function mountInSheet(instant) {
    var a = account(), sh = sheetBox(), from = a.el.parentNode;
    if (from !== sh) {
      // A copy left by the last panel (still sliding away), or the card of the language before.
      $$('.acct', sh).forEach(function (x) { sh.removeChild(x); });
      if (from && from.classList.contains('deck')) leaveCopy(a.el);
      else if (from) from.removeChild(a.el);
      setOn(a.el, true);
      a.el.classList.remove('gate');
      sh.appendChild(a.el);
    }
    a.route(acctHash() || '#login', true);
    openSheet(instant);
    syncTabs();
  }

  function mountInDeck(deck, instant) {
    var a = account(), copy = $('.acct-copy', deck);
    if (deck._end) deck._end();
    var from = a.el.parentNode;
    if (from && from !== deck) { if (from === sheet) leaveCopy(a.el); else from.removeChild(a.el); } // the panel slides away with a copy
    if (copy) { // back from the panel: in place of its still copy
      setOn(a.el, true);
      deck.replaceChild(a.el, copy);
    } else if (from !== deck) {
      setOn(a.el, false);
      deck.appendChild(a.el);
    }
    a.route(acctHash() || '#login', true);
    a.el.classList.toggle('gate', gated());
    if (deck._front === a.el) return;
    swap(deck, $('.book', deck), a.el, 1, instant, function () {
      if (deck._front === a.el && gated()) setSolo(deck, true, instant);
    });
  }
  // A still copy of the card where it was (the home page's spot while the card is in the panel,
  // or the panel while it slides away after the card went back to the spot).
  function leaveCopy(el) {
    if (!el.isConnected) return;
    var c = el.cloneNode(true);
    $$('[id], [name]', c).forEach(function (x) { x.removeAttribute('id'); x.removeAttribute('name'); });
    c.classList.add('acct-copy');
    c.setAttribute('inert', '');
    c.setAttribute('aria-hidden', 'true');
    el.parentNode.replaceChild(c, el);
  }
  // Signed in while the card was in the panel: the home page's spot gets Book your trip back.
  function restoreBook(deck) {
    var copy = $('.acct-copy', deck), book = $('.book', deck);
    if (deck._end) deck._end();
    if (copy) deck.removeChild(copy);
    deck.classList.remove('solo');
    setOn(book, true);
    deck._front = book;
    relayoutMap();
  }
  // Book your trip comes back into the home page's spot. Once the account card has slid away it
  // leaves the spot, so the booking card keeps its own height. On phones, after signing in on
  // the card that stood alone there, Book your trip comes next (from the right) and the spot
  // grows to it.
  function toBook(deck, instant) {
    var a = acct;
    if (deck._end) deck._end();
    var solo = deck.classList.contains('solo');
    a.el.classList.remove('gate');
    swap(deck, a.el, $('.book', deck), solo ? 1 : -1, instant, function () {
      deck.classList.remove('solo');
      if (!loginOpen && a.el.parentNode === deck) deck.removeChild(a.el);
    }, solo ? deck.offsetHeight : null);
  }
  // Phones before signing in: the account card alone in the spot, at its own height.
  function setSolo(deck, on, instant) {
    if (deck.classList.contains('solo') === on) return;
    var h0 = deck.offsetHeight;
    deck.classList.toggle('solo', on);
    if (!instant) fit(deck, h0);
    relayoutMap();
  }
  // Signed out on a phone: the home page shows Log in / Create account first, like the app.
  function gated() { return PHONE.matches && !getSession(); }
  // Puts the right card in the home page's spot: the account card while a phone visitor hasn't
  // signed in (or is being welcomed there), else Book your trip. Run when the page is shown,
  // when the session changes and when the window crosses the phone width. While the card is in
  // the panel the spot waits (closeLogin puts it right).
  function syncDeck(instant) {
    var deck = deckOf(page);
    syncTabs();
    if (!deck || inSheet()) return;
    var g = gated();
    if (g && !(acct && deck._front === acct.el)) mountInDeck(deck, instant);
    var a = acct;
    if (!a || deck._front !== a.el) return;
    var fresh = a.el.classList.contains('fresh') && !!getSession(), solo = deck.classList.contains('solo'), h = acctHash();
    if (!g && !loginOpen) {
      if (fresh) loginOpen = true; // just signed in on it: the welcome shows, then signedIn() moves on to Book your trip
      else if (getSession() || !a.used()) { loginButton(false); return toBook(deck, instant); }
      else { // the layout widened (a phone turned sideways) mid sign-in: it moves into the panel
        loginOpen = true;
        history.replaceState(history.state, '', here('#login'));
        mountInSheet(true);
        return restoreBook(deck);
      }
    }
    // No back arrow during the welcome either: it moves on by itself. Signed in on the way to My
    // trips, the card takes the spot's full height at once (the list scrolls inside it).
    var alone = g || (fresh && solo && (!h || h === '#login'));
    a.el.classList.toggle('gate', alone);
    if (!deck._end) setSolo(deck, alone, instant);
    loginButton(true);
  }
  // The home page's booking card comes back when the page is shown again.
  function resetDeck(p) {
    var deck = deckOf(p);
    if (!deck) return;
    if (deck._end) deck._end();
    $$('.acct', deck).forEach(function (x) { x.classList.remove('gate'); deck.removeChild(x); });
    deck.classList.remove('solo');
    setOn($('.book', deck), true);
    deck._front = null;
  }
  // Scrolls the home page's card spot into view (phones show it below the headline).
  // instant: when the page opens on the card (a #login link, back from Google or Apple).
  function reveal(el, instant) {
    var r = el.getBoundingClientRect(), top = headerH(), y = window.scrollY + r.top - top - 12;
    if (r.top < top || r.top > window.innerHeight * 0.45) {
      if (instant) jump(y);
      else window.scrollTo({ top: y, behavior: calm() ? 'auto' : 'smooth' });
    }
  }

  // The panel on a view (Profile, or Log in, unless o.view says otherwise). On a phone before
  // signing in, a view that needs an account shows Log in in the home page's spot.
  function openLogin(o) {
    o = o || {};
    var deck = deckOf(page), h = o.view || '#login', v = viewOf(h);
    if (loginOpen) return o.fromUrl ? routeView(h) : goAccount(h);
    var inDeck = !!deck && gated() && v.auth && !inSheet();
    if (inDeck && !o.fromUrl && h === '#login') { // phones: the card is already there, Log in first
      syncDeck(true);
      reveal(deck, o.instant);
      return focusCard();
    }
    if (!o.fromUrl && acctHash() !== h) {
      if (o.replace) history.replaceState(Object.assign({}, history.state, { au: null, ac: null }), '', here(h));
      else pushViews('', h);
    }
    loginOpen = true;
    loginButton(true);
    closeLangMenus();
    if (inDeck) {
      mountInDeck(deck, o.instant);
      reveal(deck, o.instant);
    } else mountInSheet(o.instant);
    focusCard();
  }
  // Pushes the history entries for the views from `from` (a view above h, or none) down to h.
  // The booking card stays on its step in all of them.
  function pushViews(from, h) {
    var st = history.state || {}, ac = from ? st.ac : 0, segs = h.split('/');
    history.replaceState(Object.assign({}, st, { y: window.scrollY }), '');
    for (var i = depth(from); i < segs.length; i++) {
      if (ac != null) ac++;
      history.pushState({ dv: stamp(), y: 0, bk: st.bk, au: i > 0, ac: ac }, '', here(segs.slice(0, i + 1).join('/')));
    }
  }
  // Shows a view in the panel; a view opened from the card in the home page's spot moves it
  // into the panel (a phone before signing in keeps Log in there).
  function routeView(h) {
    var deck = deckOf(page);
    if (!inSheet() && !(deck && acct && acct.el.parentNode === deck && gated() && viewOf(h).auth)) return mountInSheet();
    acct.route(h);
    syncTabs();
  }
  // Another view (a link to #login, #trips, a trip, a Profile step, a legal page...). Opens the
  // panel if it is closed.
  function goAccount(h) {
    if (!loginOpen) return openLogin({ view: h });
    var now = acctHash(), st = history.state || {};
    if (h !== now && routing) {
      if (!now || under(h, now)) pushViews(now, h);
      else if (parentOf(now) === h && st.au) return history.back(); // popstate shows it
      else history.replaceState(Object.assign({}, st, { au: parentOf(h) && parentOf(h) === parentOf(now) ? st.au : null }), '', here(h));
    }
    routeView(h);
    if (!inSheet()) reveal(spot());
  }
  // The back arrow: up one view (a trip to My trips, a Profile step to Profile); from a view at
  // the top, or from Log in, the panel closes.
  function accountBack() {
    var now = acctHash(), up = parentOf(now), st = history.state || {};
    if (!up || (viewOf(now).auth && !getSession())) return closeLogin({ ui: true });
    if (routing && st.au) return history.back(); // popstate shows the view above
    goAccount(up);
  }
  // The header button (Log In / Create Account, or the first name once signed in) opens Profile.
  // From any other view it goes to Profile, and when the panel already shows that, it closes
  // it. A double click opens it once; a card scrolled out of sight is brought back instead.
  var tapAt = 0;
  function accountButton() {
    var quick = Date.now() - tapAt < 600;
    tapAt = Date.now();
    if (!loginOpen) return openLogin();
    if (quick) return;
    if (acctHash() && acctHash() !== '#login') return goAccount('#login');
    if (!inSheet()) {
      var r = acct.el.getBoundingClientRect();
      if (r.bottom < headerH() + 80 || r.top > window.innerHeight - 80) { reveal(spot()); return focusCard(); }
    }
    closeLogin({ ui: true });
  }

  function closeLogin(o) {
    o = o || {};
    if (!loginOpen) return;
    cancelAutoClose();
    phoneAsk = null;
    // Escape, the back arrow or the header button: keyboard focus goes back to the header button.
    if (o.ui && o.focus !== false) { var b = $('.top .login'); if (b) b.focus({ preventScroll: true }); }
    if (o.ui && acctHash()) {
      var st = history.state || {};
      if (routing && st.ac > 0) { history.go(-st.ac); return; } // popstate closes it, so Back doesn't reopen it
      history.replaceState(Object.assign({}, st, { au: null, ac: null }), '', here());
    }
    loginOpen = false;
    loginButton(false);
    var a = acct, deck = deckOf(page);
    if (a && inSheet()) {
      closeSheet(o.instant);
      if (deck && gated()) mountInDeck(deck, true); // a phone before signing in: Log in in the spot again
      else if (deck && $('.acct-copy', deck)) restoreBook(deck);
    } else if (a && deck && a.el.parentNode === deck) {
      if (gated()) syncDeck(o.instant); else toBook(deck, o.instant); // phones stay on the card until signed in
    }
    if (a) setTimeout(function () { if (!loginOpen) a.el.classList.remove('fresh'); }, 600);
    var bk = curBook();
    if (bk) bk.loginClosed();
  }

  // The URL changed (Back, Forward, a typed #hash): the panel follows it.
  function syncLogin() {
    var h = acctHash();
    if (h && !loginOpen) openLogin({ fromUrl: true, view: h });
    else if (!h && loginOpen) closeLogin();
    else if (h) routeView(h);
  }

  // Signed in from the account card: on the home page, slide back to Book your trip after a
  // moment (not on the way to another view). Tapping anything in the card, or leaving the page,
  // cancels that. A number not confirmed yet (batch 22) opens the phone step instead, with Later
  // while the switch is off (as the apps ask once per start).
  var autoClose = 0, signSeq = 0;
  function cancelAutoClose() { clearTimeout(autoClose); autoClose = 0; signSeq++; }
  function signedIn() {
    var s = getSession(), u = s && uidOf(s);
    if (s) fetchName(s);
    cancelAutoClose();
    if (!u) return;
    var seq = signSeq, checked = phoneStatus(true).catch(nothing);
    checked.then(function (ph) {
      if (seq !== signSeq || !ph || ph.ok || ph.closed || phoneAsk || uidOf(getSession() || {}) !== u) return;
      if (loginOpen && (acctHash() || '#login') !== '#login') return; // on the way to another view
      askPhone({ from: 'signin' });
    });
    if (loginOpen && deckOf(page) && (acctHash() || '#login') === '#login') {
      autoClose = setTimeout(function () {
        autoClose = 0;
        checked.then(function (ph) { // the phone step stays, when it came; a closed account's Keep my account too
          if (ph && ph.closed) return;
          if (seq === signSeq && loginOpen && getSession() && deckOf(page)) closeLogin({ ui: true, focus: false });
        });
      }, 1600);
    }
  }

  // ---------------------------------------------------------------- the app's menu
  //
  // New trip, My trips and Profile, as in the client app (a floating bar, the open one in gold).
  // New trip is Book your trip on the home page; the others open the panel. Phones show it once
  // signed in, like the app (before, Log in is the first screen).
  var TABS = [
    ['new', '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M12 8v8M8 12h8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
      '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="currentColor"/><path d="M12 7.5v9M7.5 12h9" stroke="#0A1122" stroke-width="2.2" stroke-linecap="round"/></svg>'],
    ['trips', '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5" rx="3" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M3.5 9.5h17M8 3v3.5M16 3v3.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M8 13h.01M12 13h.01M16 13h.01M8 16.5h.01M12 16.5h.01" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>',
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 5h11a3 3 0 0 1 3 3v1.5h-17V8a3 3 0 0 1 3-3zM3.5 11h17v6.5a3 3 0 0 1-3 3h-11a3 3 0 0 1-3-3z" fill="currentColor"/><path d="M8 3v3.5M16 3v3.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M8 14h.01M12 14h.01M16 14h.01M8 17.3h.01M12 17.3h.01" stroke="#0A1122" stroke-width="2.4" stroke-linecap="round"/></svg>'],
    ['me', '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9.2" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="12" cy="10" r="3.2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M6.3 18.6c1.3-2.2 3.3-3.3 5.7-3.3s4.4 1.1 5.7 3.3" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>',
      '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="currentColor"/><circle cx="12" cy="10" r="3.4" fill="#0A1122"/><path d="M6 18.8c1.4-2.4 3.5-3.6 6-3.6s4.6 1.2 6 3.6" fill="#0A1122"/></svg>']
  ];
  function syncTabs() {
    if (!tabbar) return;
    if (tabbar._lang !== T.lang) {
      tabbar._lang = T.lang;
      tabbar.setAttribute('aria-label', T.pn_profile);
      var href = { new: T.home, trips: '#trips', me: '#login' }, label = { new: T.pn_new, trips: T.pn_trips, me: T.pn_profile };
      tabbar.innerHTML = TABS.map(function (t) {
        return '<a href="' + esc(href[t[0]]) + '" data-tab="' + t[0] + '"><span class="chip"><i class="o">' + t[1] + '</i><i class="f">' + t[2] + '</i></span>'
          + '<span>' + esc(label[t[0]]) + '</span></a>';
      }).join('');
    }
    var h = loginOpen && inSheet() ? acctHash() || '#login' : '', on = !h ? 'new' : h.indexOf('#trips') === 0 ? 'trips' : h.indexOf('#login') === 0 ? 'me' : '';
    $$('a', tabbar).forEach(function (a) {
      var x = a.dataset.tab === on;
      a.classList.toggle('on', x);
      if (x) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    tabbar.hidden = gated();
    root.classList.toggle('has-tabs', !tabbar.hidden);
  }
  // New trip: Book your trip on the home page (the panel closes); from another page, home.
  function newTrip() {
    var deck = deckOf(page);
    if (!deck) {
      if (routing) navigate(T.home, { push: true, dir: -1 }); else location.assign(T.home);
      return;
    }
    if (loginOpen && inSheet()) closeLogin({ ui: true, focus: false });
    reveal(deck);
  }
  // A link to Join Transporters or a legal page opens its panel; under Profile or Join
  // Transporters a legal page is one of their steps, so the back arrow returns there.
  function panelOf(u) {
    var m = /^\/(?:(ro|pl|bg|hu|lt|lv|es|fr|de|nl|pt)\/)?(join|terms|privacy|transporter-terms|delete-account)(?:\.html)?$/.exec(u.pathname);
    if (!m || (m[1] ? '/' + m[1] + '/' : '/') !== T.home) return '';
    if (m[2] === 'join') return '#join';
    var top = loginOpen && inSheet() ? (acctHash() || '').split('/')[0] : '';
    return (top === '#login' || top === '#join' ? top + '/' : '#') + m[2];
  }

  // ---------------------------------------------------------------- router

  // Home, /join and the legal pages, in every language (/ro/, /ro/join, /ro/terms, ...).
  var SITE = /^\/(?:(?:ro|pl|bg|hu|lt|lv|es|fr|de|nl|pt)\/)?(?:index\.html|(?:join|terms|privacy|transporter-terms|delete-account)(?:\.html)?)?$/;
  var routing = !!(window.fetch && window.DOMParser && history.pushState && window.URLSearchParams);
  var htmlCache = {}, screens = {}, ys = {}, meta = null, curKey = '', hIdx = 0, navSeq = 0;

  function anchor(p, hash) { try { return p.querySelector(hash); } catch (e) { return null; } }
  function yOf(el) {
    while (el.parentElement && !el.getClientRects().length) el = el.parentElement; // #book while the account card stands in for it
    return Math.max(0, el.getBoundingClientRect().top + window.scrollY - headerH() - 8);
  }

  // A link to one of the site's own pages, or null.
  function sitePage(a) {
    if (!a || !a.href || a.hasAttribute('download') || (a.target && a.target !== '_self')) return null;
    var u;
    try { u = new URL(a.href, location.href); } catch (e) { return null; }
    return u.origin === location.origin && SITE.test(u.pathname) ? u : null;
  }
  function stamp() { hIdx = Math.max(hIdx + 1, Date.now()); return hIdx; }
  // A link to the page we are on. Visitors from ads and social links arrive with ?fbclid=,
  // ?gclid= or ?utm_..., while the header links have no query: same page all the same.
  function samePage(u) { return u.pathname === location.pathname && (!u.search || u.search === location.search); }

  function load(key) {
    if (!htmlCache[key]) {
      htmlCache[key] = fetch(key, { credentials: 'same-origin' }).then(function (r) {
        if (!r.ok || !/text\/html/.test(r.headers.get('content-type') || '')) throw new Error('HTTP ' + r.status);
        return r.text().then(function (text) { return { text: text, url: r.url }; });
      });
      htmlCache[key].catch(function () { delete htmlCache[key]; });
    }
    return htmlCache[key];
  }
  function metaOf(doc) {
    var bar = doc.querySelector('.top .bar'), desc = doc.querySelector('meta[name=description]');
    var can = doc.querySelector('link[rel=canonical]');
    return {
      lang: doc.documentElement.lang, title: doc.title, desc: desc ? desc.content : '',
      canon: can ? can.getAttribute('href') : '', bar: bar.innerHTML, menu: $('.lang .menu', bar).innerHTML,
      cur: $$('nav > a', bar).map(function (a) { return a.hasAttribute('aria-current'); }), t: readT(doc)
    };
  }
  function parse(res) {
    var doc = new DOMParser().parseFromString(res.text, 'text/html'), main = doc.getElementById('page');
    if (!main || !doc.querySelector('.top .bar .lang .menu')) throw new Error('Not a site page');
    var u = new URL(res.url, location.href);
    return { key: u.pathname + u.search, meta: metaOf(doc), page: d.adoptNode(main) };
  }

  // Title, language, description and the header's language links for the next page.
  function applyChrome(m) {
    d.title = m.title;
    root.lang = m.lang;
    var desc = $('meta[name=description]'), can = $('link[rel=canonical]'), bar = $('.top .bar');
    if (desc) desc.content = m.desc;
    if (can && m.canon) can.setAttribute('href', m.canon);
    if (m.lang !== meta.lang) {
      bar.innerHTML = m.bar; // another language: new labels, same place
      T = m.t;
      authChanged(true);
    } else {
      $('.lang .menu', bar).innerHTML = m.menu;
      $$('nav > a', bar).forEach(function (a, i) {
        if (m.cur[i]) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
      });
    }
    closeLangMenus();
    meta = m;
  }

  // Keeps the page we are leaving (and where it was scrolled to) for Back and Forward.
  function leave() {
    ys[hIdx] = window.scrollY;
    screens[hIdx] = { key: curKey, meta: meta, page: page };
    var keys = Object.keys(screens).map(Number).sort(function (x, y) { return y - x; });
    keys.slice(12).forEach(function (k) { delete screens[k]; });
  }

  function navigate(href, o) {
    var u = new URL(href, location.href), key = u.pathname + u.search, seq = ++navSeq;
    if (o.push) { leave(); history.replaceState(Object.assign({}, history.state, { y: ys[hIdx] }), ''); }
    var kept = o.pop && screens[hIdx];
    var ready = kept && kept.key === key ? Promise.resolve(kept) : load(key).then(parse);
    ready.then(function (next) {
      if (seq !== navSeq) return;
      if (o.push) history.pushState({ dv: stamp(), y: 0 }, '', next.key + u.hash);
      if (o.replace) history.replaceState(Object.assign({}, history.state, { y: 0 }), '', next.key + u.hash);
      arrive(next, o.dir, u.hash, o.y || 0);
    }).catch(function () {
      if (seq !== navSeq) return;
      if (o.push) location.assign(href); else if (o.replace) location.replace(href); else location.reload();
    });
  }

  // Screen readers hear the new page's title. Keyboard focus moves to the new page's heading
  // when it was on the page that left (a footer or legal link) or nowhere.
  var live = null;
  function announce(text) {
    if (!live) {
      live = d.createElement('div');
      live.className = 'sr-only';
      live.setAttribute('aria-live', 'polite');
      d.body.appendChild(live);
    }
    live.textContent = '';
    setTimeout(function () { live.textContent = text; }, 80);
  }
  function focusPage(p, old) {
    var a = d.activeElement;
    if (a && a !== d.body && a.isConnected && !(old && old.contains(a))) return;
    var h = $('h1', p) || p;
    if (!h.hasAttribute('tabindex')) h.setAttribute('tabindex', '-1');
    h.focus({ preventScroll: true });
  }

  function arrive(next, dir, hash, y) {
    var from = screen, prev = page, open = acctHash(hash);
    loginOpen = false;
    closeSheet(true); // a panel over the page that leaves goes with it
    loginButton(false);
    applyChrome(next.meta);
    page = next.page;
    curKey = next.key;
    if (!open && hash && !y) y = function () { var el = anchor(page, hash); return el ? yOf(el) : 0; };
    syncDeck(true);
    slideScreen(from, page, dir, y, function () { if (prev !== page) resetDeck(prev); });
    initPage(page, true);
    countPage(pageName(page, next.key));
    renderInvite();
    if (open) openLogin({ fromUrl: true, instant: true, view: open }); // Back or Forward onto an open panel, or a language picked in Profile
    else focusPage(page, from);
    announce(d.title);
    askLive();
  }

  function onClick(e) {
    $$('details.lang[open]').forEach(function (x) { if (!x.contains(e.target)) x.open = false; });
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    var a = e.target.closest && e.target.closest('a');
    if (!a) return;
    if (a.getAttribute('href') === '#no-stats') { e.preventDefault(); statsStop(a); return; }
    var app = a.hasAttribute('data-driver-app') && driverStore();
    if (app) { // phones: the browser follows the link to the store (and it is /join again right after)
      cancelAutoClose();
      var href = a.getAttribute('href');
      if (/apple\.com/.test(app)) copyRef(); // an invite code goes along (toStore)
      a.setAttribute('href', toStore(app));
      setTimeout(function () { a.setAttribute('href', href); });
      return;
    }
    // On an iPhone or iPad an App Store button opens the store in its owner's own country (noCountry).
    // From an ad: the DomiVan Driver store buttons (home, /get) and the Join page's buttons to /get
    // carry its tags. The address goes back right after, like the Transporters buttons'.
    var was = a.getAttribute('href'), r = AD && keptRef();
    var to = was && appleDevice() ? noCountry(was) : was;
    var tagged = adHref(to, AD, DRIVER_APP, r ? r.code : '', APPLE_PT) || to;
    if (tagged && tagged !== was) {
      cancelAutoClose();
      a.setAttribute('href', tagged);
      setTimeout(function () { a.setAttribute('href', was); });
      return;
    }
    if (a.hasAttribute('data-login')) { e.preventDefault(); accountButton(); return; }
    if (a.dataset.tab === 'new') { e.preventDefault(); newTrip(); return; }
    var u = sitePage(a);
    if (!u) { cancelAutoClose(); return; } // leaving for /book or another site: nothing may pull us back
    var pv = !samePage(u) && routing && panelOf(u);
    if (pv) { e.preventDefault(); goAccount(pv); return; } // Join Transporters or a legal page: its panel
    if (samePage(u)) { // this page
      if (acctHash(u.hash)) { e.preventDefault(); goAccount(acctHash(u.hash)); return; } // a view of the account card
      if (!u.hash) {
        e.preventDefault();
        if (loginOpen) closeLogin({ ui: true, focus: false });
        else window.scrollTo({ top: 0, behavior: calm() ? 'auto' : 'smooth' });
        return;
      }
      // An #anchor on this page: scroll to it (no page change), keeping our state in history.
      var target = anchor(page, u.hash);
      if (!target || screen !== page || !routing) return;
      e.preventDefault();
      if (loginOpen) closeLogin();
      var y = yOf(target);
      history.replaceState(Object.assign({}, history.state, { y: window.scrollY }), '');
      history.pushState({ dv: stamp(), y: y, bk: (history.state || {}).bk }, '', u.hash);
      window.scrollTo({ top: y, behavior: calm() ? 'auto' : 'smooth' });
      return;
    }
    if (!routing) { cancelAutoClose(); return; }
    e.preventDefault();
    navigate(u.href, { push: true, dir: 1 });
  }

  function onPop(e) {
    var st = e.state || {}, to = st.dv;
    if (location.pathname + location.search === curKey) { // only the #hash changed, or a booking step
      var was = loginOpen, bk = curBook();
      if (to != null) hIdx = to;
      syncLogin();
      if (bk && bk.pop((history.state || {}).bk || 'where')) return;
      if (!was && !loginOpen && st.y != null) window.scrollTo({ top: st.y, behavior: calm() ? 'auto' : 'smooth' });
      return;
    }
    var dir = to != null && to < hIdx ? -1 : 1;
    leave();
    if (to != null) hIdx = to;
    navigate(location.href, { pop: true, dir: dir, y: ys[hIdx] != null ? ys[hIdx] : st.y || 0 });
  }

  // The DomiVan Driver app's page in the store this phone uses, or '' (computers, tablets in the
  // two-column layout, other phones and phones whose store has no app yet keep Join Transporters).
  function driverStore() { return HANDHELD.matches ? storeFor() : ''; }
  // The app's page in the store of this device: iPhones and iPads (an iPad asking for the desktop
  // site says Macintosh, but has a touch screen), Android phones and tablets; '' for anything else,
  // and while that store has no app yet.
  function storeFor() {
    if (appleDevice()) return DRIVER_APP.ios;
    if (/Android/.test(navigator.userAgent || '')) return DRIVER_APP.android;
    return '';
  }
  function appleDevice() {
    var ua = navigator.userAgent || '';
    return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  }
  // An App Store link without the country and the language the page's buttons name (APPLE_COUNTRIES in
  // scripts/build-site.py): a computer needs the country, an iPhone or iPad opens its own store.
  function noCountry(href) { return href.replace(/^(https:\/\/apps\.apple\.com)\/[a-z]{2}(\/app\/\w+)(\?l=[\w-]+)?$/, '$1$2'); }

  // The ad's tags in a page address ('?utm_source=meta&utm_campaign=ro-drivers&utm_content=v1'): each
  // of the three only when it is 1 to 40 letters, digits, - or _; anything else is dropped. null when
  // none is left. scripts/app-tests/ad-tags.test.mjs runs adTags, storeLink, adHref and noCountry.
  function adTags(search) {
    if (typeof URLSearchParams !== 'function') return null;
    var q = new URLSearchParams(search || ''), tags = null;
    ['utm_source', 'utm_campaign', 'utm_content'].forEach(function (k) {
      var v = q.get(k);
      if (v && /^[A-Za-z0-9_-]{1,40}$/.test(v)) (tags = tags || {})[k] = v;
    });
    return tags;
  }
  // A DomiVan Driver store link with the ad's tags and an invite code. Google Play: one referrer=
  // value, 'utm_source=..&utm_campaign=..&utm_content=..&vit=CODE' (Play Console counts the utm_
  // fields; the app reads vit=, src/lib/referral.ts). The App Store: Apple's campaign fields
  // pt=<provider token>&ct=<campaign>&mt=8; ct is utm_campaign, with -utm_content while it fits in
  // Apple's 40 characters. No tags and no code: the link as it is.
  function storeLink(url, tags, code, pt) {
    var sep = url.indexOf('?') < 0 ? '?' : '&';
    tags = tags || {};
    if (/^https:\/\/play\.google\.com\//.test(url)) {
      var ref = ['utm_source', 'utm_campaign', 'utm_content'].filter(function (k) { return tags[k]; })
        .map(function (k) { return k + '=' + tags[k]; });
      if (code) ref.push('vit=' + code);
      return ref.length ? url + sep + 'referrer=' + encodeURIComponent(ref.join('&')) : url;
    }
    var ct = tags.utm_campaign || '';
    if (ct && tags.utm_content && ct.length + 1 + tags.utm_content.length <= 40) ct += '-' + tags.utm_content;
    if (pt && ct && /^https:\/\/apps\.apple\.com\//.test(url)) return url + sep + 'pt=' + encodeURIComponent(pt) + '&ct=' + encodeURIComponent(ct) + '&mt=8';
    return url;
  }
  // Where a tapped link goes when the page came from an ad, or '' to leave it as it is: a DomiVan
  // Driver store page gets the tags and the kept code (storeLink), /get gets the tags in its address
  // for its own way on to the store. apps: DRIVER_APP.
  function adHref(href, tags, apps, code, pt) {
    if (!tags || !href) return '';
    if (noCountry(href) === apps.ios || href === apps.android) return storeLink(href, tags, code, pt);
    if (!GET_PATH.test(href)) return '';
    return href + '?' + ['utm_source', 'utm_campaign', 'utm_content'].filter(function (k) { return tags[k]; })
      .map(function (k) { return k + '=' + tags[k]; }).join('&');
  }

  // Fetches a page as soon as a pointer or finger lands on its link.
  function warm(e) {
    var a = e.target.closest && e.target.closest('a'), u = a && sitePage(a);
    if (u && !samePage(u)) load(u.pathname + u.search);
  }

  // ---------------------------------------------------------------- language card

  // Every visit: before anything else a visitor who is not signed in picks a language, like the
  // apps at each start (src/components/language-sheet.tsx). A card in the middle of the page,
  // under it a white veil that softens the page; the twelve languages in their own words (the
  // header's language menu: same order, flags and links), the kept choice first and highlighted
  // (else the browser's own), and the question in that language (T.gate_q). Nothing behind it
  // can be clicked, scrolled or reached with the keyboard, and Escape doesn't close it. The pick
  // is kept where the apps keep theirs on the web (domivan.language, which /book reads too: one
  // choice for the whole site) and marked for this visit (domivan.language-asked in
  // sessionStorage, which /book reads too), then the site goes to this page in that language,
  // with its #panel. A visit is a tab that came from outside the site (typed in, a link from
  // elsewhere, an invite link); its reloads, and tabs opened from the site's own pages, are the
  // same visit. The language menu and Profile › Language keep the choice up to date. The page
  // stays plain HTML under the card, for search engines and visitors without JavaScript. Not
  // asked, this page's language kept: a page the apps opened (?app=1, already in the app's
  // language), a visitor signed in (paying needs it too) or back from a Google or Apple sign-in
  // or a payment (they have been here before), and a browser that keeps nothing (the card would
  // come back on every page). A visitor with a choice who isn't asked (signed in, or later in the
  // visit) and comes to an English page from outside the site (typed domivan.com, an unprefixed
  // link) gets that page in their language; a /xx/ address stays as it is.
  var LANG_KEY = 'domivan.language';
  var LANG_ASKED = 'domivan.language-asked';
  var LANG_CODES = ['en', 'ro', 'pl', 'bg', 'hu', 'lt', 'lv', 'es', 'fr', 'de', 'nl', 'pt'];
  var LANG_PATH = new RegExp('^/(' + LANG_CODES.slice(1).join('|') + ')/');
  var gate = null;
  function keptLang() { var v = store.get(LANG_KEY); return LANG_CODES.indexOf(v) >= 0 ? v : null; }
  function keepLang(code) { if (LANG_CODES.indexOf(code) >= 0) store.set(LANG_KEY, code); }
  function askedThisVisit() { try { return sessionStorage.getItem(LANG_ASKED) === '1'; } catch (e) { return false; } }
  function markAsked() { try { sessionStorage.setItem(LANG_ASKED, '1'); } catch (e) {} }
  // Whether this browser keeps what the site stores, for good and for the visit (some private
  // modes refuse it).
  function storageKeeps() {
    try {
      localStorage.setItem('domivan-check', '1');
      sessionStorage.setItem('domivan-check', '1');
      var ok = localStorage.getItem('domivan-check') === '1' && sessionStorage.getItem('domivan-check') === '1';
      localStorage.removeItem('domivan-check');
      sessionStorage.removeItem('domivan-check');
      return ok;
    } catch (e) { return false; }
  }
  // A page the apps opened (openLegal, src/lib/legal-url.ts fromApp) says so with ?app=1. Read and
  // taken off the address before the page starts, like ?r=.
  function takeApp() {
    if (!window.URLSearchParams) return false;
    var q = new URLSearchParams(location.search);
    if (!q.has('app')) return false;
    q.delete('app');
    var rest = q.toString();
    history.replaceState(history.state, '', location.pathname + (rest ? '?' + rest : '') + location.hash);
    return true;
  }
  function fromSite() {
    try { return !!d.referrer && new URL(d.referrer).origin === location.origin; } catch (e) { return false; }
  }
  // The first of the browser's languages (de, de-AT) the site has, or null.
  function browserLang() {
    var langs = navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language || ''];
    for (var i = 0; i < langs.length; i++) {
      var c = String(langs[i] || '').split(/[-_]/)[0].toLowerCase();
      if (LANG_CODES.indexOf(c) >= 0) return c;
    }
    return null;
  }

  // o: { app, back (a sign-in or payment coming back), signedIn, invite (an invite link, which
  // comes through 404.html: a new visit, though the address it came from is the site's) }.
  function langGate(o) {
    var here = root.lang, kept = keptLang(), hrefs = {}, outside = o.invite || !fromSite();
    var links = $$('.top .lang .menu a[hreflang]').filter(function (a) { return LANG_CODES.indexOf(a.getAttribute('hreflang')) >= 0; });
    links.forEach(function (a) { hrefs[a.getAttribute('hreflang')] = a.href; });
    if (o.app || o.back || (o.signedIn && !kept)) { if (!kept) keepLang(here); return; }
    if (kept && (o.signedIn || askedThisVisit() || !outside)) {
      if (kept !== here && hrefs[kept] && !LANG_PATH.test(location.pathname) && outside) goLang(kept, hrefs);
      return;
    }
    if (links.length < 2 || !storageKeeps()) return;
    var first = kept || browserLang(), q = T.gate_q || {}, ask = q[first] ? first : q[here] ? here : 'en';
    links.sort(function (a, b) { return (b.getAttribute('hreflang') === first) - (a.getAttribute('hreflang') === first); });

    var el = d.createElement('div');
    el.className = 'lgate';
    el.innerHTML = '<div class="lgate-card" role="dialog" aria-modal="true" aria-labelledby="lgate-h">'
      + '<span class="logo"><svg aria-hidden="true"><use href="#mark"/></svg></span>'
      + '<h2 id="lgate-h" lang="' + esc(ask) + '">' + esc(q[ask] || '') + '</h2>'
      + '<div class="lgate-list">' + links.map(function (a) {
        var c = a.getAttribute('hreflang'), flag = $('.flag', a);
        return '<button type="button" data-lang="' + esc(c) + '" lang="' + esc(c) + '"' + (c === first ? ' class="on"' : '') + '>'
          + (flag ? flag.outerHTML : '') + '<span>' + esc($('span', a).textContent) + '</span></button>';
      }).join('') + '</div></div>';

    // Everything else on the page is out of reach while the card is up, also what opens later
    // (the browser's Back can still change the #panel under it).
    var shut = [];
    var shutOut = function (x) {
      if (x === el || x.nodeType !== 1 || x.tagName === 'SCRIPT' || x.hasAttribute('inert')) return;
      x.setAttribute('inert', '');
      shut.push(x);
    };
    $$('body > *').forEach(shutOut);
    root.classList.add('lgated');
    d.body.appendChild(el);
    var watch = window.MutationObserver && new MutationObserver(function (list) {
      list.forEach(function (m) { Array.prototype.forEach.call(m.addedNodes, shutOut); });
      if (gate && !el.contains(d.activeElement)) $('button', el).focus({ preventScroll: true });
    });
    if (watch) watch.observe(d.body, { childList: true });
    gate = { el: el, shut: shut, watch: watch };
    var buttons = $$('button', el);
    buttons[0].focus({ preventScroll: true });

    el.addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('button[data-lang]');
      if (b) pickLang(b.getAttribute('data-lang'), hrefs);
    });
    // Arrows move between the languages (up and down by a row), Tab goes round inside the card.
    el.addEventListener('keydown', function (e) {
      var i = buttons.indexOf(d.activeElement), cols = 1;
      if (buttons[1] && buttons[1].offsetTop === buttons[0].offsetTop) cols = 2;
      var to = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols }[e.key];
      if (to && i >= 0) {
        e.preventDefault();
        buttons[Math.min(buttons.length - 1, Math.max(0, i + to))].focus();
      } else if (e.key === 'Tab') {
        e.preventDefault();
        buttons[(i + (e.shiftKey ? -1 : 1) + buttons.length) % buttons.length].focus();
      }
    });
  }
  // While the card is up: Escape does nothing (not even close a panel under it), and focus that
  // lands outside it goes back in.
  function gateKeys(e) {
    if (!gate || e.key !== 'Escape') return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }
  function gateFocus(e) {
    if (gate && !gate.el.contains(e.target)) $('button', gate.el).focus({ preventScroll: true });
  }

  function pickLang(code, hrefs) {
    if (!gate) return;
    keepLang(code);
    markAsked();
    var el = gate.el;
    if (gate.watch) gate.watch.disconnect();
    gate.shut.forEach(function (x) { x.removeAttribute('inert'); });
    root.classList.remove('lgated');
    gate = null;
    var gone = function () { if (el.parentNode) el.parentNode.removeChild(el); };
    var a = d.activeElement;
    if (a && el.contains(a)) a.blur(); // the page (or its panel) takes the focus next
    el.classList.add('out');
    if (moves() && !calm()) {
      el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 220, easing: 'ease-out', fill: 'forwards' }).onfinish = gone;
      setTimeout(gone, 400); // a tab in the background runs no animations
    } else gone();
    if (code === root.lang || !hrefs[code]) {
      if (loginOpen) focusCard(); else focusPage(page);
      return;
    }
    goLang(code, hrefs);
  }
  // This page in another language, with its #panel, in place of this one (no Back to it).
  function goLang(code, hrefs) {
    var href = hrefs[code].split(/[?#]/)[0] + location.search + location.hash;
    if (routing) navigate(href, { replace: true, dir: 1 });
    else location.replace(href);
  }

  // The header's language menu and Profile › Language: the visitor's new choice, for the site and /book.
  function langLinkClick(e) {
    var a = e.target.closest && e.target.closest('.lang .menu a[hreflang], .pn-langs a[hreflang]');
    if (a) keepLang(a.getAttribute('hreflang'));
  }

  // ---------------------------------------------------------------- start

  function start() {
    stage = $('#stage');
    page = $('#page');
    screen = page;
    if (!stage || !page) return;
    meta = metaOf(d);
    store.del(DRAFT); // an old Join form draft: personal details nobody will send any more
    var cb = takeCallback();
    oauthBack = !!cb;
    takeBooked();
    var invited = /[?&]r=/.test(location.search); // for the language card (below), before takeRef takes it off
    takeRef();
    var fromApp = takeApp(), back = !!(cb || stripeBack);
    statsApp = fromApp;
    curKey = location.pathname + location.search;
    var st = history.state || {};
    hIdx = st.dv != null ? st.dv : stamp();
    if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
    history.replaceState(Object.assign({}, st, { dv: hIdx }), '');

    initPage(page, false);
    countPage(pageName(page, location.pathname, invited), { invited: invited, back: back });
    askLive();
    d.addEventListener('visibilitychange', function () { if (d.visibilityState === 'visible') askLive(); });
    tabbar = d.createElement('nav');
    tabbar.className = 'tabbar';
    d.body.appendChild(tabbar);
    authChanged(true);
    syncDeck(true);
    refresh().then(function (s) { if (s) fetchName(s); startRef(); });

    if (cb) { openLogin({ replace: true, instant: true }); acct.callback(cb); }
    else if (acctHash()) openLogin({ fromUrl: true, instant: true, view: acctHash() });
    else if (st.y && !location.hash) jump(st.y);
    // The visit's language card, over whatever the address opened.
    langGate({ app: fromApp, back: back, signedIn: !!getSession(), invite: invited });
    window.addEventListener('keydown', gateKeys, true);
    d.addEventListener('focusin', gateFocus);
    d.addEventListener('click', langLinkClick, true);

    d.addEventListener('click', onClick);
    d.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape') return;
      var open = $('details.lang[open]');
      if (open) { open.open = false; return; }
      if (loginOpen) closeLogin({ ui: true });
    });
    if (routing) {
      window.addEventListener('popstate', onPop);
      var lite = navigator.connection && navigator.connection.saveData;
      if (!lite) {
        d.addEventListener('pointerover', warm, { passive: true });
        d.addEventListener('touchstart', warm, { passive: true });
        d.addEventListener('focusin', warm);
      }
    }
    window.addEventListener('hashchange', syncLogin);
    d.addEventListener('submit', function (e) { if (!e.defaultPrevented) cancelAutoClose(); });
    window.addEventListener('pagehide', function () {
      cancelAutoClose();
      try { history.replaceState(Object.assign({}, history.state, { y: window.scrollY }), ''); } catch (e) {}
    });
    window.addEventListener('pageshow', function (e) {
      if (!e.persisted) return;
      askLive();
      if (acct) acct.reset();
      var bk = curBook();
      if (bk) bk.revive();
    });
    window.addEventListener('storage', function (e) { if (e.key === STORE || e.key === NAME || e.key === null) authChanged(); });
    // Turning a tablet or resizing the window across the phone width: the right card again.
    var crossed = function () { syncDeck(true); };
    if (PHONE.addEventListener) PHONE.addEventListener('change', crossed); else if (PHONE.addListener) PHONE.addListener(crossed);

    // The map dims a little as the page scrolls, so text over it stays easy to read.
    var bd = $('.backdrop'), raf = 0;
    var dim = function () {
      raf = 0;
      if (bd) bd.style.setProperty('--scrim', Math.min(1, window.scrollY / (window.innerHeight * 0.9)).toFixed(3));
    };
    window.addEventListener('scroll', function () { if (!raf) raf = requestAnimationFrame(dim); }, { passive: true });
    dim();
  }

  start();
})();
