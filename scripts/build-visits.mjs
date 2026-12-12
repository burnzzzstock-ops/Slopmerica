import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

const cities = [
  { name: 'Heron Reach', file: 'Heron Reach Day 220', label: 'Heron Boulevard', view: '786,45.36,140,1.57,0.20', hour: 18.76 },
  { name: 'Stillwater Quay', view: '-1450,-1330,310,-2.93,0.30', hour: 17.88 },
  { name: 'Heron Reach', view: '922,70,225,1.85,0.42', hour: 21.2 },
  { name: 'Cedar Run', view: '-1304.3842805160898,65.47682497166166,58,-0.8,0.47' },
  { name: 'Malibu Heights', label: 'the Slop Cannon', view: '286.36,115.46,53,-0.18,0.33', hour: 20.72, inspect: 144 },
];

const input = process.argv[2] ? resolve(process.argv[2]) : fileURLToPath(new URL('../dist-single/index.html', import.meta.url));
const target = join(dirname(input), 'Visit the cities.html');
if (input === target) throw new Error('Use the ordinary game HTML as input.');
const game = readFileSync(input, 'utf8');
const endHead = game.indexOf('</head>');
if (endHead < 0 || endHead !== game.lastIndexOf('</head>')) {
  throw new Error('Expected one closing head tag in the single-file game.');
}

const tags = cities.map(({ name, file = name, label = name, view, hour, inspect }) => {
  const source = new URL(`visits/${file}.json.gz`, import.meta.url);
  const save = gunzipSync(readFileSync(source)).toString('utf8');
  const city = JSON.parse(save);
  if (city.city !== name) throw new Error(`City name mismatch in ${source.pathname}`);
  if (hour !== undefined) city.hour = hour;
  if (inspect && !city.buildings.some(row => row[14] === inspect && row[1] === 'slopCannon')) {
    throw new Error(`Missing Slop Cannon in ${name}`);
  }
  const safe = JSON.stringify(city).replaceAll('<', '\\u003c');
  return `<script type="application/json" data-city-name="${label}" data-view="${view}"${inspect ? ` data-inspect="${inspect}"` : ''}>${safe}</script>`;
});

writeFileSync(target, game.slice(0, endHead) + tags.join('') + game.slice(endHead));
console.log(`Built ${target}`);
