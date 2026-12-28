// Category illustrations remain visible if a product has no usable photo.
const symbols={
  electrical:"M9 3v5m6-5v5M6 8h12v4a6 6 0 0 1-12 0zM12 18v4",
  cables:"M12 12a2 2 0 1 0-2 2 4 4 0 1 0 4-4 6 6 0 1 0-6 6 8 8 0 1 0 8-8 10 10 0 0 0-13 9M3 17v4h5",
  lighting:"M9 17c0-3-4-4-4-8a7 7 0 1 1 14 0c0 4-4 5-4 8zM10 20h4M11 22h2",
  plumbing:"M6 3v8a7 7 0 0 0 7 7h8m-9-15v8a1 1 0 0 0 1 1h8M4 3h10m7 7v10",
  sanitary:"M3 11h18v2a6 6 0 0 1-6 6H9a6 6 0 0 1-6-6zM5 11V6a3 3 0 0 1 6 0M7 19v2m10-2v2",
  tools:"M14 4a5 5 0 0 0-3 7l-8 8 2 2 8-8a5 5 0 0 0 7-6l-4 3-2-2 3-5z",
  paint:"M4 3h13v7H4zM17 6h4v7h-9v3m-2 0h4v6h-4z",
  construction:"M2 5h20v14H2zM2 12h20M9 5v7m6 0v7",
  steel:"M5 3h14v4h-5v10h5v4H5v-4h5V7H5z",
  cement:"M6 3h12l-2 4q6 6 4 14H4Q2 13 8 7zM8 7h8m-7 7h6",
  other:"M3 7l9-5 9 5v10l-9 5-9-5zM3 7l9 5 9-5m-9 5v10M7.5 4.5l9 5"
};
export function productPhoto(p,escape){
  let url="";
  if(p.imageUrl){
    try{
      const u=new URL(p.imageUrl,location.href);
      if(["http:","https:"].includes(u.protocol))url=u.href;
    }catch{/* use category icon */}
  }
  const path=Object.hasOwn(symbols,p.category)?symbols[p.category]:symbols.other;
  return `<div class="df-photo" data-kind="${escape(p.category)}"><svg aria-hidden="true" viewBox="0 0 24 24" width="42" height="42" stroke="currentColor" stroke-width="1.35" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>${url?`<img src="${escape(url)}" alt="" loading="lazy" referrerpolicy="no-referrer">`:""}</div>`;
}
