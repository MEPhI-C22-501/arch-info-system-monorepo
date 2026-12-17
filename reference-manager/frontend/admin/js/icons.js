(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else (root.RM = root.RM || {}).icons = factory();
})(globalThis, function () {
  'use strict';

  const paths = {
    home: 'M3 11.5 12 4l9 7.5M5.5 10v10h13V10M9 20v-6h6v6',
    employees: 'M15.5 8a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0ZM5 20v-1a7 7 0 0 1 14 0v1',
    org_units: 'M4 4h6v6H4zM14 14h6v6h-6zM4 14h6v6H4zM7 10v2h10v2M7 12v2',
    positions: 'M8 7V5a3 3 0 0 1 3-3h2a3 3 0 0 1 3 3v2M3 7h18v13H3zM3 12h18M10 12v2h4v-2',
    assignments: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01',
    salaries: 'M12 2v20M17 6.5c0-2-2.2-3-5-3s-5 1-5 3 2 3 5 3 5 1 5 3-2.2 3-5 3-5-1-5-3',
    absences: 'M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1ZM8 3v4m8-4v4M4 10h16M8 15h8',
    currencies: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM15 7.5c-.7-.5-1.7-.8-3-.8-2.2 0-4 1.1-4 2.8s1.8 2.5 4 2.5 4 .8 4 2.5-1.8 2.8-4 2.8c-1.3 0-2.3-.3-3-.8M12 4.5v15',
    countries: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM3 12h18M12 3c3 3.3 3 14.7 0 18M12 3c-3 3.3-3 14.7 0 18',
    project_roles: 'M15.5 8a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0ZM3 20v-1a5 5 0 0 1 5-5h4M17 14v6m-3-3h6',
    grades: 'm12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9Z',
    logout: 'M10 4H4v16h6m-1-8h12m-5-5 5 5-5 5',
    chevron: 'm14 6-6 6 6 6',
    plus: 'M12 5v14M5 12h14',
    download: 'M12 3v12m-5-5 5 5 5-5M4 20h16',
    search: 'M16 10a6 6 0 1 1-12 0 6 6 0 0 1 12 0Zm-2 5 6 6',
    filter: 'M3 6h18M6 12h12M10 18h4',
    history: 'M3 12a9 9 0 1 0 3-6.7L3 8m0-5v5h5m4-1v5l3 2',
    inbox: 'm3 14 4-9h10l4 9v5H3v-5Zm0 0h5l2 2h4l2-2h5',
    appearance: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 3v18',
    record: 'M6 3h9l4 4v14H6zM14 3v5h5M9 12h6m-6 4h6',
    alert: 'M12 3 2 21h20L12 3Zm0 6v5m0 3h.01',
  };

  function create(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    svg.setAttribute('width', '20');
    svg.setAttribute('height', '20');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.7');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', paths[name] || paths.record);
    svg.appendChild(path);
    return svg;
  }

  return { create };
});
