import { useEffect } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { t } from "@/lib/language";

type Props = {
  total: number;
  page: number;
  size: number;
  onPage: (page: number) => void;
  onSize: (size: number) => void;
  sizes?: number[];
};

export function RecordsPager({total, page, size, onPage, onSize, sizes = [10,25,50,100]}: Props) {
  const pages = Math.max(1, Math.ceil(total / size));
  const current = Math.min(page, pages);
  useEffect(() => {
    if (page > pages) onPage(pages);
  }, [page, pages, onPage]);
  if (!total) return null;
  return (
    <div className="module-pager">
      <span aria-live="polite">{(current - 1) * size + 1}–{Math.min(current * size, total)} / {total}</span>
      <select aria-label={t("Lignes par page :")} value={size}
        onChange={e => {onSize(Number(e.target.value)); onPage(1);}}>
        {sizes.map(n => <option key={n} value={n}>{n} / page</option>)}
      </select>
      <button type="button" aria-label={t("Précédent")} disabled={current <= 1} onClick={() => onPage(current - 1)}><ChevronLeft size={17}/></button>
      <button type="button" aria-label={t("Suivant")} disabled={current >= pages} onClick={() => onPage(current + 1)}><ChevronRight size={17}/></button>
    </div>
  );
}
