// Resize once on the device. All downstream renderers receive the same PNG pixels.
export async function receiptLogo(file:File) {
  if (file.size > 5*1024*1024 || !["image/png","image/jpeg","image/webp"].includes(file.type)) throw Error();
  const src = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = src;
    await img.decode();
    if(!img.naturalWidth || !img.naturalHeight) throw Error();
    const canvas = document.createElement("canvas");
    for (const size of [480,320,240,160,120]) {
      const ratio = Math.min(1, size / Math.max(img.naturalWidth,img.naturalHeight));
      canvas.width = Math.max(1,Math.round(img.naturalWidth*ratio));
      canvas.height = Math.max(1,Math.round(img.naturalHeight*ratio));
      const ctx = canvas.getContext("2d");
      if(!ctx) throw Error();
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(img,0,0,canvas.width,canvas.height);
      const data = canvas.toDataURL("image/png");
      if(data.length <= 95000)return data;
    }
    throw Error();
  } finally { URL.revokeObjectURL(src); }
}
