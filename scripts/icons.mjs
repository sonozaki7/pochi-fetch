import {readFile, writeFile} from 'node:fs/promises';
const icons = 'arrow-up arrow-right arrow-left arrow-up-right image-plus link-2 sticky-note messages-square layout-grid settings-2 smartphone inbox plus chevron-down x trash-2 pencil line-chart chart-no-axes-combined check circle-check circle-help ellipsis refresh-cw rotate-ccw copy external-link workflow wand-sparkles sparkles cpu book-open file-text inbox lock-keyhole key-round send paw-print menu search download log-out share-2 heart message-circle heart-handshake crop file-up folder git-branch info bookmark flask-conical link unplug plug shield-check scan-line list-filter'.split(' ');
const parts = [];
for (const name of new Set(icons)) {
  const raw = await readFile('node_modules/lucide-static/icons/' + name + '.svg','utf8');
  parts.push('<symbol id="'+name+'" viewBox="0 0 24 24">' + raw.replace(/^[\s\S]*?<svg[^>]*>/,'').replace(/<\/svg>\s*$/,'')+'</symbol>');
}
await writeFile('ui/icons.svg','<!-- Lucide ISC, see licenses/lucide.txt -->\n<svg xmlns="http://www.w3.org/2000/svg">\n'+parts.join('\n')+'\n</svg>\n');
