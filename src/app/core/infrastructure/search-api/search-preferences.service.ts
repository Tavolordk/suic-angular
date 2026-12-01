import { Injectable, signal } from '@angular/core';
import { SearchOptionsDto } from './search-api.models';

export type SearchOverride = 'default' | 'yes' | 'no';
interface Preferences {
  sources: string[];
  includeTrace: SearchOverride;
  includeContextualCandidates: SearchOverride;
}
const defaults: Preferences = { sources: [], includeTrace: 'default', includeContextualCandidates: 'default' };
const key = 'spm.search.preferences.v1';

function override(value: unknown): SearchOverride {
  return value === 'yes' || value === 'no' ? value : 'default';
}

function load(): Preferences {
  try {
    const data = JSON.parse(localStorage.getItem(key) || '{}');
    return {
      sources: Array.isArray(data.sources) ? data.sources.filter((s: unknown) => typeof s === 'string' && s.trim()) : [],
      includeTrace: override(data.includeTrace),
      includeContextualCandidates: override(data.includeContextualCandidates)
    };
  } catch { return defaults; }
}

@Injectable({ providedIn: 'root' })
export class SearchPreferencesService {
  readonly state = signal(load());
  readonly notice = signal('');
  readonly observed = signal<string[]>([]);

  observe(sources: string[]): void {
    const codes = sources.map(code => code.trim().toUpperCase()).filter(Boolean);
    this.observed.update(previous => [...new Set([...previous, ...codes])].sort());
  }

  save(sources: string, trace: string, candidates: string): void {
    const codes = sources.split(/[,;\n]/).map(code => code.trim().toUpperCase()).filter(Boolean);
    const value = { sources: [...new Set(codes)], includeTrace: override(trace),
      includeContextualCandidates: override(candidates) };
    this.state.set(value);
    try {
      localStorage.setItem(key, JSON.stringify(value));
      this.notice.set('Preferencias guardadas en este navegador.');
    } catch { this.notice.set('Preferencias aplicadas durante esta sesión.'); }
  }

  permits(sources: string[]): boolean {
    const allowed = this.state().sources;
    return !allowed.length || (sources.length > 0 && sources.every(code => allowed.includes(code.trim().toUpperCase())));
  }

  options(original: SearchOptionsDto): SearchOptionsDto {
    const prefs = this.state();
    return {
      includeTrace: prefs.includeTrace === 'default' ? original.includeTrace : prefs.includeTrace === 'yes',
      includeContextualCandidates: prefs.includeContextualCandidates === 'default'
        ? original.includeContextualCandidates : prefs.includeContextualCandidates === 'yes'
    };
  }
}
