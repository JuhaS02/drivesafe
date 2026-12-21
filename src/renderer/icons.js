'use strict';

/* Minimal weather icons (inline SVG strings, static content only). */
(function () {
  const sun = '<circle cx="12" cy="12" r="4.2" fill="#f5b301"/><g stroke="#f5b301" stroke-width="1.8" stroke-linecap="round"><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6"/></g>';
  const moon = '<path d="M15.5 3.5a8.5 8.5 0 1 0 5 13.8A7 7 0 0 1 15.5 3.5z" fill="#8a94a6"/>';
  const cloudPath = 'M7 18.5h10.2a4.1 4.1 0 0 0 .5-8.2 5.6 5.6 0 0 0-10.8 1.2A3.5 3.5 0 0 0 7 18.5z';
  const cloud = (fill) => `<path d="${cloudPath}" fill="${fill}"/>`;
  const drops = '<g stroke="#2f80ed" stroke-width="1.8" stroke-linecap="round"><path d="M9 20.5l-1 2M13 20.5l-1 2M17 20.5l-1 2"/></g>';
  const flakes = '<g fill="#5aa9e6"><circle cx="8.5" cy="21.5" r="1.2"/><circle cx="12.5" cy="22.3" r="1.2"/><circle cx="16.5" cy="21.5" r="1.2"/></g>';
  const wrap = (inner, dy = 0) => `<svg viewBox="0 0 24 24" aria-hidden="true"><g transform="translate(0 ${dy})">${inner}</g></svg>`;

  window.ICONS = {
    sun: wrap(sun),
    moon: wrap(moon),
    partly: wrap('<g transform="translate(-3 -3) scale(.8)">' + sun + '</g>' + cloud('#b8c2cf')),
    'partly-night': wrap('<g transform="translate(-2 -3) scale(.7)">' + moon + '</g>' + cloud('#b8c2cf')),
    cloud: wrap(cloud('#a3adba')),
    fog: wrap('<g stroke="#a3adba" stroke-width="2" stroke-linecap="round"><path d="M4 9h16M3 13h18M5 17h14"/></g>'),
    rain: wrap(cloud('#98a3b3') + drops, -2.5),
    sleet: wrap(cloud('#98a3b3') + '<g stroke="#2f80ed" stroke-width="1.8" stroke-linecap="round"><path d="M9 20.5l-1 2M17 20.5l-1 2"/></g><circle cx="12.5" cy="21.8" r="1.2" fill="#5aa9e6"/>', -2.5),
    snow: wrap(cloud('#98a3b3') + flakes, -2.5),
    storm: wrap(cloud('#7d8796') + '<path d="M12.5 17l-2.5 4h3l-1.5 3" fill="none" stroke="#f5b301" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>', -2.5),
    roadwork:
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5L22.5 20.5h-21z" fill="#f97316" stroke="#fff" stroke-width="1.5" stroke-linejoin="round"/><path d="M12 9v5.5" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/><circle cx="12" cy="17.4" r="1.3" fill="#fff"/></svg>',
    info:
      '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="#2563eb" stroke="#fff" stroke-width="1.5"/><path d="M12 10.5v6" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/><circle cx="12" cy="7.3" r="1.3" fill="#fff"/></svg>',
  };
})();
