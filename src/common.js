const isMobile = !!document.documentElement?.hasAttribute?.('data-mobile')
const onlineMode =
  !!document.documentElement?.hasAttribute?.('data-server') &&
  !(isMobile && new URLSearchParams(location.search).get('demo') === '1')
function demoReturn() {
  return isMobile || globalThis.location?.pathname === '/demo'
    ? '<a class="demo-return" href="' + (isMobile ? '?' : '/') + '">退出演示，返回我的账本</a>'
    : ''
}
const $ = (id) => document.getElementById(id),
  main = $('main'),
  layer = $('layer')
const shapes = {
  book: 'M5 4h14v16H5z M8 4v16M3 8h3m-3 4h3m-3 4h3m6-7h4',
  wallet: 'M20 9V6a2 2 0 00-2-2H5a2 2 0 000 4h15v12H5a2 2 0 01-2-2V6 M21 12h-5a2 2 0 000 4h5z',
  list: 'M5 3h14v18l-3-2-4 2-4-2-3 2z M9 8h6m-6 4h4',
  bars: 'M4 20V10h3v10zm6 0V4h4v16zm7 0v-7h3v7z',
  pie: 'M10 3a9 9 0 1011 11H10z M14 2v8h8a9 9 0 00-8-8z',
  members: 'M14 8a4 4 0 11-8 0 4 4 0 018 0z M3 20v-1a7 5 0 0114 0v1z M17 5a3 3 0 010 6m2 3q3 1 3 5',
  gear: 'M10 2h4l.7 2.5 2 .9 2.3-.9 2 3.5-1.9 1.9v3.9L21 16l-2 3.5-2.5-1-2 1L14 22h-4l-.7-2.5-2-.9-2.3.9L3 16l1.9-2v-4L3 8l2-3.5 2.4 1 2-1z M15.4 12a3.4 3.4 0 11-6.8 0 3.4 3.4 0 016.8 0z',
  plus: 'M12 4v16M4 12h16',
  back: 'M15 5l-7 7 7 7',
  right: 'M9 5l7 7-7 7',
  down: 'M6 9l6 6 6-6',
  close: 'M5 5l14 14M5 19L19 5',
  export: 'M12 3v12m-5-5 5 5 5-5M4 14v6h16v-6',
  search: 'M17 10a7 7 0 11-14 0 7 7 0 0114 0z M15 15l6 6',
  food: 'M4 3v5a4 4 0 008 0V3M8 3v18m11 0V3q-4 2-4 10h4',
  cup: 'M4 8h13v6a6 6 0 01-6 6h-1a6 6 0 01-6-6z M17 10h1a3 3 0 010 6h-1M8 3v2m5-2v2',
  bag: 'M5 8h14l2 13H3zM9 10V6a3 3 0 016 0v4',
  car: 'M4 10l2-6h12l2 6M4 10h16l1 2v6H3v-6zM5 18v3m14-3v3M6 14h2m8 0h2',
  house: 'M3 11l9-8 9 8m-16-1v11h5v-7h4v7h5V10',
  play: 'M3 5h18v14H3zM10 9l5 3-5 3z',
  heart: 'M12 21L3 12C-2 4 8 0 12 7c4-7 14-3 9 5z',
  apple: 'M12 8q-9-4-9 4c0 3 3 11 9 8 6 3 9-5 9-8q0-8-9-4zM12 8q0-6 5-6-1 5-5 6zM12 8L9 4',
  gift: 'M3 8h18v4H3z M5 12v9h14v-9 M12 8v13M12 8C0 8 8-4 12 8c12 0 4-12 0 0',
  cash: 'M3 6h18v13H3zM15 12.5a3 3 0 11-6 0 3 3 0 016 0zM6 12h.2m11.6 0h.2',
  swap: 'M3 7h17l-4-4m5 14H4l4 4',
  calendar: 'M4 5h16v16H4zM4 10h16M8 3v4m8-4v4m-7 7h1m4 0h1m-6 3h1',
  eye: 'M2 12Q12-3 22 12 12 27 2 12z M15 12a3 3 0 11-6 0 3 3 0 016 0z',
  hide: 'M3 3l18 18M5 8l-3 4q4 6 11 6m-3-12q7-2 12 6l-3 4',
  budget: 'M21 12a9 9 0 11-18 0 9 9 0 0118 0zM9 8l3 4 3-4m-6 5h6m-6 2h6m-3-3v5',
  del: 'M2 12l7-8h13v16H9zM12 9l6 6m-6 0 6-6',
  pencil: 'M5 15L17 3l4 4-12 12-6 2zM14 6l4 4',
  dot: 'M6 12h.1m5.9 0h.1m5.9 0h.1',
  tick: 'M4 12l5 5L20 6',
  utility: 'M14 2L4 14h7l-1 8 10-12h-7z',
  home: 'M3 11l9-8 9 8m-16-1v11h5v-7h4v7h5V10',
}
function icon(k, n = 21, w = 1.8) {
  return (
    '<svg aria-hidden="true" width="' +
    n +
    '" height="' +
    n +
    '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="' +
    w +
    '" stroke-linejoin="round" stroke-linecap="round"><path d="' +
    shapes[k] +
    '"/></svg>'
  )
}
const colors = [
  ['#ef8536', '#fff0db'],
  ['#5895df', '#e6f1ff'],
  ['#479f82', '#e1f5ec'],
  ['#b16e41', '#f8eade'],
  ['#9273dc', '#f0e9ff'],
  ['#e46c78', '#ffe9eb'],
  ['#d0a023', '#fff5c9'],
  ['#4b9fa8', '#ddf5f6'],
]
function badge(key, i, n = 20) {
  let [c, b] = colors[i % 8]
  return '<span class="icon" style="color:' + c + ';background:' + b + '">' + icon(key, n, 2) + '</span>'
}
function avatar(i, n = 38) {
  return `<svg viewBox="0 0 40 40" width="${n}" height="${n}" role="img" aria-label="${esc(people[i])}"><circle cx="20" cy="20" r="20" fill="${i ? '#ffdda4' : '#c7e1db'}"/><path fill="${i ? '#633d2b' : '#3a4140'}" d="${i ? 'M7 30Q3 5 19 5T33 31Z' : 'M10 24Q3 18 9 10Q16 2 24 7Q36 6 30 24Z'}"/><path d="M8 40Q10 29 20 29T32 40" fill="${i ? '#f28a58' : '#4c8c79'}"/><path d="M10 17Q15 17 19 10Q20 15 30 17V21a10 10 0 01-20 0Z" fill="#ffdbb8"/><path d="M16 20v1m8-1v1m-6 4q2 2 4 0" fill="none" stroke="#392218" stroke-width="1.6" stroke-linecap="round"/></svg>`
}
const two = (n) => ('0' + n).slice(-2),
  date = (d) => d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()),
  now = new Date(),
  today = date(now),
  shift = (d, n) => {
    let a = new Date(d + 'T12:00:00')
    a.setDate(a.getDate() + n)
    return date(a)
  },
  money = (n) => (n / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
  ym = (d) => d.slice(0, 7),
  monthText = (m) => m.slice(0, 4) + '年' + Number(m.slice(5)) + '月',
  md = (d) => Number(d.slice(5, 7)) + '月' + Number(d.slice(-2)) + '日',
  weekNames = '日一二三四五六',
  dow = (d) => new Date(d + 'T12:00:00').getDay(),
  esc = (s) =>
    String(s)
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
