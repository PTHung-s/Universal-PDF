export function pageHistory(pageCount: number) {
  const pages = [1];
  let cursor = 0;
  return {
    get page() { return pages[cursor]; },
    get canBack() { return cursor > 0; },
    get canForward() { return cursor < pages.length - 1; },
    visit(page: number) {
      if (!Number.isInteger(page) || page < 1 || page > pageCount || page === pages[cursor]) return false;
      pages.splice(cursor + 1, pages.length, page);
      if (pages.length > 100) pages.shift();
      cursor = pages.length - 1;
      return true;
    },
    move(step: -1 | 1) {
      if (pages[cursor + step] === undefined) return;
      cursor += step;
      // Advance before scrolling so the SDK's page-change event is a duplicate.
      return pages[cursor];
    },
  };
}
