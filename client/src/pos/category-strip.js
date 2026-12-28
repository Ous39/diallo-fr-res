// Labels come from the checkout's fixed, translated category list.
export function categoryStrip(categories, products, selected, fr, disabled) {
  const available = new Set(products.map(p=>p.category));
  const options = [["all",fr?"Tous":"All"], ...Object.entries(categories).filter(([key])=>available.has(key))];
  const label = fr ? "Toutes les catégories" : "All categories";
  const lock = disabled ? "disabled" : "";
  return `<div class="df-categories">
    <div class="df-tabs" role="group" aria-label="${label}">
      ${options.map(([key,name])=>`<button type="button" data-category="${key}" aria-pressed="${selected===key}" class="${selected===key?'selected':''}" ${lock}>${name}</button>`).join("")}
    </div>
    <label class="df-category-picker" title="${label}">
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M4 6h16M4 12h8M4 18h6m5-4 3 3 3-3"/></svg>
      <select id="df-category" aria-label="${label}" ${lock}>
        ${options.map(([key,name])=>`<option value="${key}" ${key===selected?'selected':''}>${name}</option>`).join("")}
      </select>
    </label>
  </div>`;
}

export function showSelectedCategory(root) {
  const tabs=root.querySelector(".df-categories .df-tabs");
  const current=tabs?.querySelector(".selected");
  if (!tabs || !current) return;
  const box=tabs.getBoundingClientRect(), chip=current.getBoundingClientRect();
  if(chip.left<box.left || chip.right>box.right)
    tabs.scrollLeft+=chip.left-box.left-(box.width-chip.width)/2;
}
