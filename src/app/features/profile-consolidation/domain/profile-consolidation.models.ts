export type ProfileLinkKind = 'person' | 'vehicle' | 'weapon' | 'other';

export interface ProfileFieldViewModel {
  id: string;
  code: string;
  label: string;
  value: string;
  hasEvidenceId?: boolean;
  sourceValue?: string;
  selected: boolean;
  isIdentifier: boolean;
  isFile: boolean;
  recordIndex: number; // índice 0-based del registro de origen
}

export interface ProfileSourceViewModel {
  id: string;
  code: string;
  title: string;
  description: string;
  color: string;
  recordCount: number;
  rawEvidenceCount: number; // atributos + identificadores sin filtrar
  fields: ProfileFieldViewModel[];
}

export interface SelectedProfileFieldViewModel extends ProfileFieldViewModel {
  sourceId: string;
  sourceCode: string;
  sourceTitle: string;
  sourceColor: string;
}

export interface ProfileLinkFieldViewModel {
  originSourceIds?: string[];
  id: string;
  label: string;
  value: string;
}

export interface ProfileLinkSourceViewModel {
  profileSourceId?: string;
  id: string;
  label: string;
  color: string;
}

export interface ProfileLinkItemViewModel {
  id: string;
  backendLinkId?: string;
  fields: ProfileLinkFieldViewModel[];
  sources: ProfileLinkSourceViewModel[];
}

export interface ProfileLinkGroupViewModel {
  id: string;
  entityType: string;
  label: string;
  count: number;
  kind: ProfileLinkKind;
  items: ProfileLinkItemViewModel[];
}

export interface ProfilePhotoViewModel {
  id: string;
  src: string;
  alt: string;
  sources: ProfileLinkSourceViewModel[];
  sourceTitle: string;
}

export interface ProfileDetailViewModel {
  searchId: string;
  resultId: string;
  entityType: string;
  kind: string;
  status: string;
  hasConflicts: boolean;
  profileName: string;
  profileSubtitle: string;
  sources: ProfileSourceViewModel[];
  links: ProfileLinkGroupViewModel[];
  photos: ProfilePhotoViewModel[];
  relatedFileCount: number;
  additionalObjectCount: number;
}
