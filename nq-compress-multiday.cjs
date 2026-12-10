const fs=require('node:fs');
const path=require('node:path');
const {gzipSync}=require('node:zlib');

const assets=[
  ['nq-multiday-combinations-data.js','nqMultidayCombinations'],
  ['nq-multiday-brain-model-data.js','nqMultidayBrainModel'],
  ['nq-multiday-trade-paths.js','nqMultidayTradePaths'],
  ['nq-multiday-chart-bars.js','nqMultidayChartBars'],
];
for(const [file,key] of assets) {
  const source=fs.readFileSync(path.join(__dirname,file),'utf8').trimEnd();
  const prefix='window.'+key+' = ';
  if(!source.startsWith(prefix)||!source.endsWith(';'))throw Error('Invalid dashboard data: '+file);
  const payload=gzipSync(source.slice(prefix.length,-1)).toString('base64');
  fs.writeFileSync(path.join(__dirname,file.replace(/\.js$/,'.gz.js')),
    'window.nqPackedMultiday ??= {}; window.nqPackedMultiday.'+key+' = '+JSON.stringify(payload)+';\n');
}
