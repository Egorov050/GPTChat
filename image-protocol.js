'use strict';
const fs = require('node:fs/promises');
function imageProtocol({ findImage, store, nativeImage }) {
  const thumbnails = new Map();
  return async request => {
    try {
      const url = new URL(request.url), id = url.pathname.slice(1);
      if (url.hostname !== 'image' || !/^[a-f0-9-]{36}$/.test(id)) return new Response(null, {status:404});
      const file = findImage(id);
      if (!file || file.kind !== 'image' || !/^image\/(png|jpeg|webp|gif)$/.test(file.mime)) return new Response(null, {status:404});
      const thumb = url.searchParams.get('size') === 'thumb'; let bytes;
      if (thumb) {
        bytes = thumbnails.get(id);
        if (!bytes) {
          let image;
          try { image = await nativeImage.createThumbnailFromPath(store.filename(id), {width:192,height:144}); } catch {}
          if (!image || image.isEmpty()) {
            image = nativeImage.createFromBuffer(await fs.readFile(store.filename(id)));
            if (image.isEmpty()) return new Response(null,{status:415});
            const size = image.getSize(), scale = Math.min(1,192/size.width,144/size.height);
            image = image.resize({width:Math.max(1,Math.round(size.width*scale)),height:Math.max(1,Math.round(size.height*scale))});
          }
          bytes = image.toPNG(); thumbnails.set(id,bytes);
          if (thumbnails.size > 128) thumbnails.delete(thumbnails.keys().next().value);
        }
      } else bytes = await fs.readFile(store.filename(id));
      return new Response(bytes,{headers:{'Content-Type':thumb?'image/png':file.mime,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
    } catch { return new Response(null,{status:404}); }
  };
}
module.exports = {imageProtocol};
