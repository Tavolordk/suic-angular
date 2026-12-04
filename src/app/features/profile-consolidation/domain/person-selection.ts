import type { ProfileSourceViewModel, ProfileFieldViewModel } from './profile-consolidation.models';

export const personPriority = ['RNPSP', 'REPUVE', 'VRYR', 'RNAE', 'RNIP', 'LICENCIAS', 'RNMJ'];
const scalarCodes = new Set(('curp rfc cuip cib rfc_base nombre apellidopaterno apellidomaterno fechanacimiento sexo estadocivil nacionalidad gruposanguineo contact.telefono contact.correo alias edad nombreregistrado entidadconductor').split(' '));

export function personPath(code: string): string {
  return code.toLowerCase().replace(/^person\./, '').replace(/^identifiers\./, '').replace(/^nombres$/, 'nombre');
}
export function isRecordAttribute(path: string): boolean {
  return /^(license\.|locations\[|expedientes\[|mandamiento\.|employment\.|birthplace\.|fecharegistro$|fechaactualizacion$|entidadcodigo$|amodificado$)/.test(path);
}
export function personAutomatic(field: ProfileFieldViewModel): boolean {
  return /^(address\.|addresses\[|persons\[|vehicles\[|weapons\[|documentreferences\b)/.test(personPath(field.code)) || field.isFile;
}

interface Option { key: string; label: string; ids: string[]; sources: string[]; origins: string[] }
interface Group { optional: boolean; key: string; label: string; options: Option[] }
export function personGroups(sources: ProfileSourceViewModel[]): Group[] {
  const groups = new Map<string, Group>();
  function add(key: string, label: string, value: string, display: string, fields: ProfileFieldViewModel[], source: ProfileSourceViewModel) {
    const group = groups.get(key) ?? { key, label, optional: scalarCodes.has(key) || key === 'birthplace', options: [] as Option[] };
    groups.set(key, group);
    let option = group.options.find(item => item.key === value);
    if (!option) {
      option = { key: value, label: display, ids: [], sources: [], origins: [] };
      group.options.push(option);
    }
    if (!option.sources.includes(source.code)) {
      option.sources.push(source.code);
      option.ids.push(...fields.map(field => field.id));
      option.origins.push(source.title + (source.recordCount > 1 ? ' · Registro ' + (fields[0].recordIndex + 1) : ''));
    }
  }
  for (const source of sources) {
    const births = new Map<number, ProfileFieldViewModel[]>();
    for (const field of source.fields) {
      if (field.hasEvidenceId === false || personAutomatic(field)) continue;
      const path = personPath(field.code);
      const label = field.label.replace(/ · Registro \d+$/i, '');
      if (path.startsWith('birthplace.')) {
        const block = births.get(field.recordIndex) ?? [];
        block.push(field);
        births.set(field.recordIndex, block);
      } else {
        const key = scalarCodes.has(path) ? path : JSON.stringify([source.id, field.recordIndex, path]);
        add(key, label, field.sourceValue ?? field.value, field.value, [field], source);
      }
    }
    for (const fields of births.values()) {
      fields.sort((a, b) => a.code.localeCompare(b.code));
      const key = JSON.stringify(fields.map(f => [personPath(f.code), f.sourceValue ?? f.value]));
      const label = fields.map(f => f.label.replace(/ · Registro \d+$/i, '') + ' «' + f.value + '»').join(' · ');
      add('birthplace', 'Lugar de nacimiento', key, label, fields, source);
    }
  }
  // Un bloque parcial respalda al bloque completo cuando todos sus componentes coinciden.
  const birth = groups.get('birthplace');
  if (birth) {
    const blocks = birth.options.map(option => new Map<string,string>(JSON.parse(option.key)));
    const covers = (larger: Map<string,string>, smaller: Map<string,string>) =>
      [...smaller].every(([key,value]) => larger.get(key) === value);
    birth.options = birth.options.filter((_, i) => !blocks.some((b,j) => i !== j && b.size > blocks[i].size && covers(b,blocks[i])));
    for (const option of birth.options) {
      const block = new Map<string,string>(JSON.parse(option.key));
      for (const source of sources) {
        if (option.sources.includes(source.code)) continue;
        const matches = source.fields.filter(f => personPath(f.code).startsWith('birthplace.') && f.hasEvidenceId !== false);
        for (const index of new Set(matches.map(f => f.recordIndex))) {
          const record = matches.filter(f => f.recordIndex === index);
          if (record.every(f => block.get(personPath(f.code)) === (f.sourceValue ?? f.value))) {
            option.ids.push(...record.map(f => f.id));
            option.sources.push(source.code);
            option.origins.push(source.title + (source.recordCount > 1 ? ' · Registro ' + (index + 1) : ''));
            break;
          }
        }
      }
    }
  }
  return [...groups.values()];
}

export function proposePersonChoices(groups: Group[], priority: boolean): Map<string,string> {
  const choices = new Map<string,string>();
  for (const group of groups) {
    const first = priority && personPriority.find(source => group.options.some(o => o.sources.includes(source)));
    const candidates = first ? group.options.filter(o => o.sources.includes(first)) : group.options;
    if (candidates.length === 1) choices.set(group.key, candidates[0].key);
  }
  return choices;
}
