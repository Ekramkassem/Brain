// Streams the three exports and reports their true coverage: first/last stamp and events per session date.
const fs = require('node:fs');
const readline = require('node:readline');

// Format: "YYYYMMDD HHMMSS NNNNNNN;price;...;vol"  (stamp = 23 chars)
const STAMP = /^(\d{8}) (\d{6}) (\d{7});/;

async function scan(file, label) {
  const perDate = new Map();
  const perHour = new Map();
  let first = null, last = null, total = 0, bad = 0;
  let prevStamp = '';
  let outOfOrder = 0;
  const rl = readline.createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line) continue;
    const m = STAMP.exec(line);
    if (!m) { bad++; continue; }
    const stamp = `${m[1]} ${m[2]} ${m[3]}`;
    if (!first) first = stamp;
    last = stamp;
    total++;
    if (stamp < prevStamp) outOfOrder++;
    prevStamp = stamp;
    const hour = +m[2].slice(0, 2);
    const midnight = Date.UTC(+m[1].slice(0, 4), +m[1].slice(4, 6) - 1, +m[1].slice(6, 8));
    // futures session: 23:xx belongs to the next calendar day
    const date = new Date(midnight + (hour === 23 ? 86400000 : 0)).toISOString().slice(0, 10);
    perDate.set(date, (perDate.get(date) || 0) + 1);
    if (!perHour.has(date)) perHour.set(date, new Map());
    perHour.get(date).set(hour, (perHour.get(date).get(hour) || 0) + 1);
  }
  const dates = [...perDate.keys()].sort();
  console.log(`\n=== ${label} ===`);
  console.log('first', first, '| last', last);
  console.log('valid lines', total, '| malformed', bad, '| out-of-order', outOfOrder, '| session dates', dates.length);
  for (const d of dates) {
    const hours = [...perHour.get(d).keys()].sort((a, b) => a - b);
    console.log('  ', d, perDate.get(d), '| hours', `${hours[0]}h..${hours[hours.length - 1]}h`);
  }
}

async function main() {
  await scan('C:\\Users\\YOSIF\\Downloads\\NQ 12-26.Bid.txt', 'Bid');
  await scan('C:\\Users\\YOSIF\\Downloads\\NQ 12-26.Ask.txt', 'Ask');
  await scan('C:\\Users\\YOSIF\\Downloads\\NQ 12-26.Last.txt', 'Last');
}
main().catch(e => { console.error(e); process.exitCode = 1; });
