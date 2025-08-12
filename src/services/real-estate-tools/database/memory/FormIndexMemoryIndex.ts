import { FormIndex } from '../../types';

/**
 * Lightweight in-memory index for FormIndex records enabling <5ms lookup paths.
 * Activated via REAL_ESTATE_TOOLS_MEMORY_INDEX=1.
 */
export class FormIndexMemoryIndex {
  private byNumber = new Map<string, FormIndex>();
  private all: FormIndex[] = [];
  private keywordInverted = new Map<string, Set<string>>(); // keyword -> set(formNumber)
  private purposeInverted = new Map<string, Set<string>>(); // token -> set(formNumber)
  private usageInverted = new Map<string, Set<string>>();
  private builtAt = 0;
  private tokensCache = new Map<string, string>(); // formNumber -> pre-tokenized blob

  build(forms: FormIndex[]): void {
    this.byNumber.clear();
    this.keywordInverted.clear();
    this.purposeInverted.clear();
    this.usageInverted.clear();
    this.tokensCache.clear();
    this.all = forms;

    const add = (map: Map<string, Set<string>>, raw: string, formNumber: string) => {
      if (!raw) return;
      const token = raw.toLowerCase();
      if (!map.has(token)) map.set(token, new Set());
      map.get(token)!.add(formNumber);
    };

    for (const f of forms) {
      const fn = f.formNumber.toUpperCase();
      this.byNumber.set(fn, f);
      for (const kw of f.keywords || []) add(this.keywordInverted, kw, fn);
      for (const kw of f.usedFor || []) add(this.usageInverted, kw, fn);
      const purposeTokens = `${f.purpose} ${f.title}`.split(/[^a-zA-Z0-9]+/g).filter(Boolean);
      for (const tok of purposeTokens) add(this.purposeInverted, tok, fn);
      this.tokensCache.set(fn, this.composeSearchBlob(f));
    }
    this.builtAt = Date.now();
  }

  getMeta() {
    return { size: this.all.length, builtAt: this.builtAt };
  }

  getByNumber(formNumber: string): FormIndex | null {
    return this.byNumber.get(formNumber.toUpperCase()) || null;
  }

  partialNumber(partial: string): FormIndex[] {
    const up = partial.toUpperCase();
    const out: FormIndex[] = [];
    for (const [k, v] of this.byNumber.entries()) if (k.includes(up)) out.push(v);
    return out;
  }

  searchByKeywords(keywords: string[]): FormIndex[] {
    if (!keywords.length) return [];
    const sets: Set<string>[] = [];
    for (const kw of keywords) {
      const s = this.keywordInverted.get(kw.toLowerCase());
      if (s) sets.push(s);
    }
    if (!sets.length) return [];
    // Intersection then fallback to union if empty
    sets.sort((a, b) => a.size - b.size);
    let result = new Set<string>(sets[0]);
    for (let i = 1; i < sets.length; i++) {
      const next = new Set<string>();
      for (const v of result) if (sets[i].has(v)) next.add(v);
      result = next;
      if (!result.size) break;
    }
    if (result.size === 0) {
      result = new Set<string>();
      for (const s of sets) for (const v of s) result.add(v);
    }
    return Array.from(result).map(fn => this.byNumber.get(fn)!).filter(Boolean);
  }

  searchPurpose(tokens: string[]): FormIndex[] {
    if (!tokens.length) return [];
    const matched = new Set<string>();
    for (const t of tokens) {
      const s = this.purposeInverted.get(t.toLowerCase());
      if (s) for (const v of s) matched.add(v);
    }
    return Array.from(matched).map(fn => this.byNumber.get(fn)!).filter(Boolean);
  }

  searchUsage(usages: string[]): FormIndex[] {
    if (!usages.length) return [];
    const matched = new Set<string>();
    for (const u of usages) {
      const s = this.usageInverted.get(u.toLowerCase());
      if (s) for (const v of s) matched.add(v);
    }
    return Array.from(matched).map(fn => this.byNumber.get(fn)!).filter(Boolean);
  }

  fullTextFallback(term: string): FormIndex[] {
    const q = term.toLowerCase();
    const out: FormIndex[] = [];
    for (const [fn, blob] of this.tokensCache.entries()) {
      if (blob.includes(q)) {
        const f = this.byNumber.get(fn);
        if (f) out.push(f);
      }
    }
    return out;
  }

  allForms(): FormIndex[] { return this.all; }

  private composeSearchBlob(f: FormIndex): string {
    return [
      f.formNumber,
      f.title,
      f.purpose,
      (f.keywords || []).join(' '),
      (f.usedFor || []).join(' ')
    ].join(' ').toLowerCase();
  }
}

export const createFormIndexMemoryIndex = (forms: FormIndex[]) => {
  const idx = new FormIndexMemoryIndex();
  idx.build(forms);
  return idx;
};
