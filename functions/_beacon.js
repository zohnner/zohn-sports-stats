// The page-view beacon for edge-rendered pages that run outside the SPA
// (/follow, /videos): the same VisitBeacon payload js/navigation.js sends,
// so these pages count in /api/stats with their channel and context (D-237).
// beaconTags(view) loads js/visitBeacon.js, defines window.ssBeacon(view) for
// later events, and logs `view` once the page has loaded.
export function beaconTags(view) {
    const v = JSON.stringify(String(view).slice(0, 64)).replace(/</g, '\\u003c');
    return `<script defer src="/js/visitBeacon.js"></script>
<script>
window.ssBeacon = function (view) {
  try {
    if (!navigator.sendBeacon || typeof VisitBeacon === 'undefined') return;
    var local = null, session = null;
    try { local = window.localStorage; } catch (_) {}
    try { session = window.sessionStorage; } catch (_) {}
    var standalone = (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
    var body = VisitBeacon.payload(view, { local: local, session: session, referrer: document.referrer, host: location.hostname, pathname: location.pathname, search: location.search, ua: navigator.userAgent, standalone: standalone });
    navigator.sendBeacon('/api/track', new Blob([JSON.stringify(body)], { type: 'application/json' }));
  } catch (_) {}
};
document.addEventListener('DOMContentLoaded', function () { window.ssBeacon(${v}); });
</script>`;
}
