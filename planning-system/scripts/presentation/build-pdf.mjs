import fs from 'node:fs/promises';
import path from 'node:path';
import { overview, diagrams, demos, closing, text } from './build-slides.mjs';

const [evidencePath, directory, build] = process.argv.slice(2);
if (!evidencePath || !directory || !build) {
  throw new Error('Usage: node build-pdf.mjs <evidence.json> <screenshots> <build-directory>');
}
const report = JSON.parse(await fs.readFile(evidencePath, 'utf8'));
const evidence = { ...(report.presentation ?? report), commit: report.commit };
if (!/^[\da-f]{40}$/.test(evidence.commit)) throw new Error('Evidence must identify the tested code commit');
const cover = { background: '#101D33', elements: [] };
const presentation = { slides: [cover] };
text(cover, 'Planning System', 76, 190, 1130, 120, 72, '#FFFFFF', true);
text(cover, 'Результаты доработки и демонстрация\nсценариев планирования', 80, 325, 1080, 145, 37.3333, '#D2DBEA');
text(cover, 'MEPhI-C22-501    ' + evidence.date, 80, 585, 1050, 40, 21.3333, '#A6B8D3');

await overview({ presentation });
await diagrams({ presentation });
await demos({ presentation, input: { directory: path.resolve(directory) } });
await closing({ presentation, input: { ...evidence, directory: path.resolve(directory) } });
await fs.mkdir(build, { recursive: true });
await fs.writeFile(path.join(build, 'deck.json'), JSON.stringify({ ...presentation, evidence }, null, 2));
