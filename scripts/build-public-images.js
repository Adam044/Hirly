const sharp = require('sharp');
const path = require('path');
const assets = path.resolve(__dirname,'../public/assets');
async function build() {
  for (const name of ['about22','cta-pro-bg','cta-employer-bg']) {
    for (const width of [720,1600]) {
      const output = path.join(assets, name+'-'+width+'.webp');
      const result = await sharp(path.join(assets,name+'.jpg')).rotate()
        .resize({ width, withoutEnlargement:true }).webp({quality:80}).toFile(output);
      console.log(name,width,result.size);
    }
  }
}
build().catch(err => { console.error(err.message); process.exitCode=1; });
